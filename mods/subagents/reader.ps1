# Reads what the subagents panel shows out of Claude Code's files, on Windows. It only reads: it writes, sends, downloads
# and compiles nothing, and starts no program. The lines it prints are described in docs/reader.md, and reader-windows.js
# runs it. Prompts, answers, commands and working folders never leave it.
#
# For PowerShell 5.1. This file has only ASCII characters, as that version reads any other as the PC's own alphabet. It
# uses .NET directly instead of PowerShell's commands: loading those takes time, and fails if PowerShell 7 started this.
param(
  [string]$UserHome, # The folder that has .claude.
  [int]$Foreground,  # The terminal's foreground process, or 0.
  [int]$Terminal,    # The terminal's own process, or 0.
  [string]$Known,    # What the panel already knows: see Read-Known.
  [int]$Budget = 9000, # Milliseconds this run may take.
  [string]$Branch    # Only looks up the branch for this transcript, also in a folder that may not answer.
)
$ErrorActionPreference = 'Stop'
$clock = [Diagnostics.Stopwatch]::StartNew()
$out = [Collections.Generic.List[string]]::new()
$ordinal = [StringComparison]::Ordinal
$utf8 = [Text.UTF8Encoding]::new($false)
$latin = [Text.Encoding]::GetEncoding(28591) # One character per byte, which is quick. Lines that matter are read again as UTF-8.
$epoch = [DateTime]::new(1970, 1, 1, 0, 0, 0, [DateTimeKind]::Utc).Ticks

# Paths may be longer than 260 characters only in this form, which needs "\" and no "..".
function Get-LongPath([string]$path) {
  $path = $path.Replace('/', '\')
  if ($path.StartsWith('\\?\', $ordinal)) { return $path }
  if ($path.StartsWith('\\', $ordinal)) { return '\\?\UNC\' + $path.Substring(2) }
  '\\?\' + $path
}
# Doesn't get in the way of Claude Code, which may be writing, renaming or deleting the file.
function Open-Shared([string]$path) {
  [IO.FileStream]::new($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]'ReadWrite, Delete')
}
function Read-Text([string]$path) {
  $reader = [IO.StreamReader]::new((Open-Shared $path), $utf8)
  try { $reader.ReadToEnd() } finally { $reader.Dispose() }
}
function Test-Gone($failure) {
  $reason = $failure.Exception.GetBaseException()
  $reason -is [IO.FileNotFoundException] -or $reason -is [IO.DirectoryNotFoundException]
}
# A JSON object, or nothing if it isn't complete.
function ConvertFrom-Object([string]$text) {
  try { $value = $json.DeserializeObject($text) } catch { return }
  if ($value -is [Collections.IDictionary]) { $value }
}

# Text as the lines have it: with JSON's escapes, but a quote is U+0001 and a backslash U+0002.
$special = [regex]'[\x00-\x1F"\\]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]'
$escape = {
  param($match)
  switch -CaseSensitive ($match.Value) {
    '"' { return [string][char]1 }
    '\' { return [string][char]2 }
    "`n" { return '\n' }
    "`r" { return '\r' }
    "`t" { return '\t' }
  }
  '\u{0:x4}' -f [int]$match.Value[0]
}
function Format-Text($value) {
  if ($value -isnot [string] -or $value.Length -gt 10000) { return '' }
  if ($special.IsMatch($value)) { $special.Replace($value, [Text.RegularExpressions.MatchEvaluator]$escape) } else { $value }
}
# Fields that never need escapes.
function Format-Plain($value) {
  if ($value -isnot [string] -or $value.Length -gt 10000 -or $special.IsMatch($value)) { '' } else { $value }
}
function Format-Flag($value) { if ($value -is [bool]) { if ($value) { 'true' } else { 'false' } } else { '' } }
# A whole number, or nothing.
function Get-Count($value) {
  if (($value -is [int] -or $value -is [long]) -and $value -ge 0) { [long]$value }
}

# --- The session

# When a process started, in milliseconds since 1970, from what Windows' list of processes says.
function Get-Born($process) {
  if (-not $process -or -not $process[1]) { return }
  $text = $process[1] # 20260101100000.123456+060, where the end is the minutes from UTC.
  $local = [DateTime]::ParseExact($text.Substring(0, 21), 'yyyyMMddHHmmss.ffffff', [Globalization.CultureInfo]::InvariantCulture)
  ($local.Ticks - $epoch) / 10000 - 60000 * [int]$text.Substring(21)
}
# Whether a session file is from the process that has its number now. Windows gives the numbers of closed programs to new
# ones, and those started after the file was written. Two seconds, as both times are rounded.
function Test-Same($born, $start) { $null -ne $born -and $born -le $start + 2000 }

# One sessions file: its line, and the fields that decide. Nothing if it isn't there.
function Read-Session([int]$id) {
  try { $text = Read-Text "$root\sessions\$id.json" } catch { if (Test-Gone $_) { return }; $text = '' }
  $row = ConvertFrom-Object $text
  if (-not $row) { return @{ line = 'S' } }
  $start = Get-Count $row['startedAt']
  $session = Format-Plain $row['sessionId']; $entry = Format-Plain $row['entrypoint']
  @{ line = "S`t$session`t$start`t$entry`t$(Format-Plain $row['status'])"; id = $session; start = $start; entry = $entry }
}
# The sessions of the terminal. Nearly always it is the foreground process, which is quick to check.
function Find-Sessions {
  if ($Foreground -gt 0 -and ($found = Read-Session $Foreground)) {
    if (-not $found.entry) { return $found }
    if ($found.entry -ceq 'cli') {
      if ($null -eq $found.start) { return $found }
      try { $born = ([Diagnostics.Process]::GetProcessById($Foreground).StartTime.ToUniversalTime().Ticks - $epoch) / 10000 } catch { $born = $null }
      if (Test-Same $born $found.start) { return $found }
    }
  }
  if ($Terminal -le 0) { return }
  $ids = foreach ($file in [IO.Directory]::GetFiles("$root\sessions")) {
    $name = [IO.Path]::GetFileName($file)
    if ($name -cmatch '^[0-9]{1,9}\.json\z') { [int]$name.Substring(0, $name.Length - 5) }
  }
  if (-not $ids) { return }
  # Otherwise, such as with a shell inside another, go up from each Claude to the terminal.
  $processes = @{}
  foreach ($process in ([wmisearcher]'SELECT ProcessId, ParentProcessId, CreationDate FROM Win32_Process').Get()) {
    $processes[[int]$process['ProcessId']] = @([int]$process['ParentProcessId'], $process['CreationDate'])
    $process.Dispose()
  }
  foreach ($id in $ids) {
    $at = $id; $born = $first = Get-Born $processes[$id]
    for ($step = 0; $null -ne $born -and $at -ne $Terminal -and $step -lt 100; $step++) {
      $at = $processes[$at][0]
      $above = Get-Born $processes[$at]
      # A parent that started later only has the number of the real one, which has ended.
      $born = if ($null -ne $above -and $above -le $born) { $above } else { $null }
    }
    if ($null -eq $born -or $at -ne $Terminal) { continue }
    $found = Read-Session $id
    if ($found -and ($null -eq $found.start -or (Test-Same $first $found.start))) { $found }
  }
}

# --- The session's files

# What the panel knows, as items between "|". One that starts with "./" is the folder of those after it. Any other is
# <ID>*<stamp of its transcript>*<stamp of its meta.json>, where a stamp may be missing. Before it, "+" asks for its
# branch. After the stamps, "r" says that it was read a moment ago, and "f" that the agent had finished.
$knownTranscripts = [Collections.Generic.Dictionary[string, object]]::new()
$knownMetas = [Collections.Generic.Dictionary[string, object]]::new()
$asked = [Collections.Generic.HashSet[string]]::new()
function Read-Known {
  $folder = $prefix = ''
  foreach ($item in $Known.Split('|')) {
    if ($item.StartsWith('./', $ordinal)) {
      $folder = $item
      $prefix = if ($item.EndsWith('/subagents/', $ordinal)) { 'agent-' } else { '' }
      continue
    }
    $part = $item.Split('*')
    if ($part.Length -ne 3) { continue }
    $path = $folder + $prefix + $part[0].TrimStart('+')
    if ($part[0].StartsWith('+', $ordinal)) { $null = $asked.Add("$path.jsonl") }
    if ($part[1]) { $knownTranscripts["$path.jsonl"] = @($part[1].TrimEnd('r'), $part[1].EndsWith('r', $ordinal)) }
    if ($part[2]) { $knownMetas["$path.meta.json"] = @($part[2].TrimEnd('f'), $part[2].EndsWith('f', $ordinal)) }
  }
}

# Adds the F line of a file. Nothing if it isn't there.
# Each file is asked for itself, as Windows can be late to update what a folder's list says about one being written.
function Add-File([string]$path, [string]$full) {
  $info = [IO.FileInfo]::new($full)
  if (-not $info.Exists) { return }
  try {
    $size = $info.Length
    if ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) { # A link says its own size, which is 0.
      $stream = Open-Shared $full
      try { $size = $stream.Length } finally { $stream.Dispose() }
    }
  } catch { return }
  $ticks = [Math]::Max($info.LastWriteTimeUtc.Ticks, $epoch) - $epoch
  $seconds = ($ticks - $ticks % 10000000) / 10000000
  # The identity is the end of the creation time. PowerShell 5.1 can't ask for the file's own number.
  $stamp = "${size}:${seconds}:$($info.CreationTimeUtc.Ticks % 10000000000)"
  $out.Add("F $stamp $path")
  @{ path = $path; full = $full; size = $size; seconds = $seconds; stamp = $stamp }
}
# Adds the A line of a meta.json if it changed, and gives whether the agent finished.
function Add-Meta($file) {
  $before = $knownMetas[$file.path]
  if ($before -and $before[0] -ceq $file.stamp) { return $before[1] }
  try { $text = Read-Text $file.full } catch { return $false }
  $row = ConvertFrom-Object $text
  if (-not $row) { return $false }
  $out.Add((@('A', $file.path, (Format-Text $row['agentType']), (Format-Text $row['description']), (Format-Text $row['model']), (Format-Plain $row['parentAgentId']),
    (Format-Flag $row['finished']), (Format-Flag $row['stoppedByUser']), (Format-Text $row['worktreeBranch'])) -join "`t"))
  $row['finished'] -eq $true
}

# Adds the files of a session, and gives its transcripts with the newest copy of each, the main one first.
function Find-Transcripts([string]$session) {
  $newest = [Collections.Generic.Dictionary[string, object]]::new(); $metas = @{}
  $newest['main'] = $null # Keeps its place, the first.
  $keep = {
    param($id, $file)
    if ($file -and -not ($newest[$id] -and $newest[$id].seconds -gt $file.seconds)) { $newest[$id] = $file }
  }
  foreach ($folder in [IO.Directory]::GetDirectories("$root\projects")) {
    $project = './' + [IO.Path]::GetFileName($folder)
    & $keep 'main' (Add-File "$project/$session.jsonl" "$folder\$session.jsonl")
    $agents = "$folder\$session\subagents"
    if (-not [IO.Directory]::Exists($agents)) { continue }
    $paths = [IO.Directory]::GetFiles($agents, 'agent-*')
    [Array]::Sort($paths, [StringComparer]::Ordinal) # Not every disk gives them in order.
    $names = [Collections.Generic.HashSet[string]]::new()
    foreach ($full in $paths) { $null = $names.Add([IO.Path]::GetFileName($full)) }
    $others = $null
    foreach ($name in $names) {
      $isMeta = $name.EndsWith('.meta.json', $ordinal)
      if (-not $isMeta -and -not $name.EndsWith('.jsonl', $ordinal)) { continue }
      $file = Add-File "$project/$session/subagents/$name" "$agents\$name"
      if (-not $file) { continue }
      $id = if ($name -cmatch '^agent-([0-9a-f]+)\.') { $Matches[1] }
      if (-not $isMeta) { if ($id) { & $keep $id $file }; continue }
      $finished = Add-Meta $file
      if ($id -and -not ($metas[$id] -and $metas[$id].seconds -gt $file.seconds)) { $file.finished = $finished; $metas[$id] = $file }
      $name = $name.Substring(0, $name.Length - 10) + '.jsonl'
      if ($names.Contains($name)) { continue }
      # After /clear, the transcript of a running subagent stays in the former session's folder.
      if ($null -eq $others) { $others = [IO.Directory]::GetDirectories($folder) }
      foreach ($other in $others) {
        $moved = Add-File "$project/$([IO.Path]::GetFileName($other))/subagents/$name" "$other\subagents\$name"
        if ($id) { & $keep $id $moved }
      }
    }
  }
  foreach ($id in $newest.Keys) {
    if ($file = $newest[$id]) { $file.finished = [bool]($metas[$id] -and $metas[$id].finished); $file }
  }
}
# The same rule as staleFiles() in collect.js.
function Test-Stale($file) {
  $before = $knownTranscripts[$file.path]
  if (-not $before) { return $true }
  if ($before[0] -ceq $file.stamp) { return $false }
  $size, $null, $identity = $before[0].Split(':')
  -not ($file.size -gt 20000000 -and $before[1] -and $file.stamp.EndsWith(":$identity", $ordinal) -and $file.size -ge [long]$size -and -not $file.finished)
}

# --- A transcript

$reply = '"type":"assistant"'; $compaction = '"subtype":"compact_boundary"'
# Space outside strings, which Claude Code doesn't write today.
$spaced = [regex]'^(?>(?>[^"\s]+|"(?>[^"\\]+|\\.)*")*)\s'

# Keeps what the panel shows from one line, in $seen.
function Read-Line([string]$line, [bool]$last) {
  if (-not $line.StartsWith('{', $ordinal)) { return }
  $row = ConvertFrom-Object $utf8.GetString($latin.GetBytes($line))
  if (-not $row) { return } # Claude Code is still writing this line.
  $seen.lines = $true
  # A new format shows at the end, and looking in every line would take long.
  if ($last -and $line.Length -lt 100000 -and $spaced.IsMatch($line)) { $seen.loose = $true }
  $type = $row['type']
  if ($type -is [string] -and $type) { $seen.typed = $true }
  $time = $row['timestamp']
  if ($time -is [string] -and $time -cmatch '^[0-9][0-9:.TZ-]+\z') {
    if (-not $seen.first -or [string]::CompareOrdinal($time, $seen.first) -lt 0) { $seen.first = $time }
    if ([string]::CompareOrdinal($time, $seen.last) -gt 0) { $seen.last = $time }
  }
  $message = $row['message']; $use = $tool = $output = $null; $results = $false
  if ($message -is [Collections.IDictionary]) {
    $use = $message['usage']
    if ($use -is [Collections.IDictionary]) { $output = Get-Count $use['output_tokens'] }
    foreach ($block in $message['content']) {
      if ($block -isnot [Collections.IDictionary]) { continue }
      if ($block['type'] -ceq 'tool_use') { $tool = $block } elseif ($block['type'] -ceq 'tool_result') { $results = $true }
    }
  } else { $message = @{} }
  if ($type -ceq 'user' -or $type -ceq 'assistant') { $seen.talk = $true }
  if (($type -ceq 'user' -and $results) -or ($message['role'] -ceq 'assistant' -and $null -ne $output)) { $seen.answered = $true }
  if ($type -ceq 'system' -and $row['subtype'] -ceq 'compact_boundary') { $seen.compacted = 1; $seen.context = '' }
  if ($type -cne 'assistant') { return }
  $seen.assistant = $true
  $id = Format-Plain $message['id']; $model = $message['model']
  # A message has one line per block, so only another message without a tool call means the tool is over.
  if ($tool -and $tool['name'] -cmatch '^[A-Za-z0-9_.:-]+\z') {
    $seen.tool = $tool['name']; $seen.toolId = $id; $seen.file = ''
    if ($seen.tool -cmatch '^(Read|Edit|Write|NotebookEdit)\z' -and $tool['input'] -is [Collections.IDictionary]) {
      $path = $tool['input']['file_path']
      if ($path -isnot [string]) { $path = $tool['input']['notebook_path'] }
      if ($path -is [string]) { $seen.file = Format-Text $path.Substring($path.LastIndexOfAny([char[]]'\/') + 1) }
    }
  } elseif ($id -cne $seen.toolId) { $seen.tool = $seen.file = '' }
  if ($model -ceq '<synthetic>') { return }
  if (-not $id -or $model -isnot [string] -or $model -cnotmatch '^[A-Za-z0-9][^\s"\\\x00-\x1F]*\z' -or $null -eq $output) { $seen.bad = $true; return }
  # Output, input, cache read and cache creation. The last line of a message has its final count.
  $counts = [long[]]@($output, (Get-Count $use['input_tokens']), (Get-Count $use['cache_read_input_tokens']), (Get-Count $use['cache_creation_input_tokens']))
  $messages[$id] = @($model, $counts)
  $seen.model = $model; $seen.compacted = 0
  $seen.effort = if ($row['effort'] -is [string] -and $row['effort'] -cmatch '^[A-Za-z0-9_-]+\z') { $row['effort'] } else { '' }
  $seen.context = $counts[0] + $counts[1] + $counts[2] + $counts[3]
}

# Adds the T and U lines of a transcript, or E.
function Add-Transcript($file) {
  $seen = @{ first = ''; last = ''; tool = ''; toolId = ''; file = ''; model = ''; effort = ''; context = ''; compacted = 0 }
  $messages = [Collections.Generic.Dictionary[string, object]]::new()
  $stream = $null
  try {
    $stream = Open-Shared $file.full
    $source = [IO.StreamReader]::new($stream, $latin, $false, 1MB)
    # Only replies, compactions, the first time and the last 5 lines matter. Parsing all of them would take far longer.
    $ends = [object[]]::new(5); $used = [bool[]]::new(5); $n = 0; $timed = $replied = $false
    while ($null -ne ($line = $source.ReadLine())) {
      $use = $true
      if ($line.IndexOf($reply, $ordinal) -ge 0) { $replied = $true }
      elseif ($line.IndexOf($compaction, $ordinal) -lt 0) {
        $use = -not $timed -and $line.IndexOf('"timestamp":"', $ordinal) -ge 0
        if ($use) { $timed = $true }
      }
      if ($use) { Read-Line $line $false }
      $ends[$n] = $line; $used[$n] = $use
      if (++$n -eq 5) { $n = 0 }
    }
    if (-not $replied) { # Look for signs that the type of replies has another name.
      $stream.Position = 0; $source.DiscardBufferedData()
      while ($null -ne ($line = $source.ReadLine())) {
        if ($line.IndexOf('"role":"assistant"', $ordinal) -ge 0 -or $line.IndexOf('"type":"tool_result"', $ordinal) -ge 0) { Read-Line $line $false }
      }
    }
    for ($i = 0; $i -lt 5; $i++) {
      $at = ($n + $i) % 5
      if ($null -eq $ends[$at]) { continue }
      if (-not $used[$at]) { Read-Line $ends[$at] $true }
      elseif ($ends[$at].Length -lt 100000 -and $spaced.IsMatch($ends[$at]) -and (ConvertFrom-Object $ends[$at])) { $seen.loose = $true }
    }
  } catch {
    if (-not (Test-Gone $_)) { $out.Add("E`t$($file.path)") }
    return
  } finally { if ($stream) { $stream.Dispose() } }

  $sums = [Collections.Generic.Dictionary[string, object]]::new()
  foreach ($entry in $messages.Values) {
    $sum = $sums[$entry[0]]
    if (-not $sum) { $sums[$entry[0]] = $sum = [long[]]::new(4) }
    for ($i = 0; $i -lt 4; $i++) { $sum[$i] += $entry[1][$i] }
  }
  $odd = ($seen.lines -and -not $seen.typed) -or ($seen.talk -and -not $seen.first) -or ($seen.bad -and -not $messages.Count) -or
    ($seen.answered -and -not $seen.assistant) -or $seen.loose
  $out.Add((@('T', $file.path, $seen.first, $seen.last, [int][bool]$odd, $seen.tool, $seen.file, $seen.model, $seen.effort, $seen.context, $seen.compacted) -join "`t"))
  foreach ($model in $sums.Keys) { $out.Add("U`t$($file.path)`t$model`t$($sums[$model] -join "`t")") }
}

# --- Branches. It doesn't run git, which may not be installed.

# The last folder a transcript mentions, or nothing.
function Find-Folder([string]$full) {
  $mark = '"cwd":"'
  $stream = Open-Shared $full
  try {
    foreach ($size in 64KB, 4MB) {
      $from = [Math]::Max(0, $stream.Length - $size)
      $bytes = [byte[]]::new([int]($stream.Length - $from)); $count = 0
      $stream.Position = $from
      while ($count -lt $bytes.Length -and ($read = $stream.Read($bytes, $count, $bytes.Length - $count)) -gt 0) { $count += $read }
      $text = $latin.GetString($bytes, 0, $count)
      $end = $text.Length
      while ($end -gt 0 -and ($at = $text.LastIndexOf($mark, $end - 1, $ordinal)) -ge 0) {
        $start = $text.LastIndexOf([char]10, $at) + 1
        if (-not $start -and $from) { break } # Its start is further back.
        $stop = $text.IndexOf([char]10, $at)
        if ($stop -lt 0) { $stop = $text.Length }
        $row = ConvertFrom-Object $utf8.GetString($latin.GetBytes($text.Substring($start, $stop - $start)))
        if ($row -and $row['cwd'] -is [string] -and $row['cwd']) { return $row['cwd'] }
        $end = $start
      }
      if (-not $from) { return }
    }
  } finally { $stream.Dispose() }
}
# Whether a folder may keep whoever opens it waiting: on the network, or behind a link that may lead there.
function Test-Apart([string]$path) {
  if ($path -notmatch '^[A-Z]:\\') { return $true }
  $at = $path.Substring(0, 3)
  if ([IO.DriveInfo]::new($at).DriveType -eq [IO.DriveType]::Network) { return $true }
  foreach ($name in $path.Substring(3).Split('\')) {
    if (-not $name) { continue }
    $at = if ($at.EndsWith('\', $ordinal)) { $at + $name } else { "$at\$name" }
    if (-not $links.ContainsKey($at)) {
      # This asks about the link itself, and doesn't open what it leads to. A junction can't lead to the network.
      try { $links[$at] = [IO.File]::GetAttributes((Get-LongPath $at)).HasFlag([IO.FileAttributes]::ReparsePoint) -and ([IO.DirectoryInfo]::new((Get-LongPath $at))).LinkType -eq 'SymbolicLink' }
      catch { return $false } # It isn't there, or can't be opened: whoever looks finds out.
    }
    if ($links[$at]) { return $true }
  }
  $false
}
# A path with "/" or "..", as Windows wants it.
function Resolve-Full([string]$path) {
  $path = $path.Replace('/', '\')
  $root, $rest = if ($path.StartsWith('\\', $ordinal)) { '\\', $path.Substring(2) } else { $path.Substring(0, 3), $path.Substring(3) }
  $parts = [Collections.Generic.List[string]]::new()
  foreach ($part in $rest.Split('\')) {
    if ($part -ceq '..') { if ($parts.Count) { $parts.RemoveAt($parts.Count - 1) } }
    elseif ($part -and $part -cne '.') { $parts.Add($part) }
  }
  $root + ($parts -join '\')
}
function Read-FirstLine([string]$path) {
  $stream = Open-Shared (Get-LongPath $path)
  try {
    $bytes = [byte[]]::new(8192)
    $utf8.GetString($bytes, 0, $stream.Read($bytes, 0, $bytes.Length)).Split([char]10)[0].TrimEnd([char]13)
  } finally { $stream.Dispose() }
}
# The attributes of a file or folder, or nothing if it isn't there.
function Get-Kind([string]$path) {
  try { [IO.File]::GetAttributes((Get-LongPath $path)) } catch { if (-not (Test-Gone $_)) { throw } }
}
# What the B line says about a folder: a code, and the branch if it has one.
function Find-Branch([string]$folder, [bool]$apart) {
  if ($folder -match '[\x00-\x1F]' -or $folder -notmatch '^([A-Z]:[\\/]|[\\/]{2}[^\\/?.])') { return 5 }
  $at = Resolve-Full $folder
  if (-not $apart -and (Test-Apart $at)) { return 6 }
  try {
    if ($null -eq (Get-Kind $at)) { return 0 }
    $null = [IO.Directory]::GetFileSystemEntries((Get-LongPath $at), '.git') # Says no if it isn't allowed to look.
    while ($true) {
      $git = $at.TrimEnd('\') + '\.git'
      $kind = Get-Kind $git
      if ($null -ne $kind) {
        if ($kind.HasFlag([IO.FileAttributes]::Directory)) {
          if ($null -ne (Get-Kind "$git\HEAD")) { break }
        } else { # A worktree or a submodule: the file says where its data is.
          $line = Read-FirstLine $git
          if (-not $line.StartsWith('gitdir: ', $ordinal) -or $line.Length -lt 9 -or $line -match '[\x00-\x1F]') { return 0 }
          $git = $line.Substring(8)
          if ($git -match '^[\\/]{2}') {
            # Opening a folder of another computer sends it proof of who the user is. A repo can't send it elsewhere.
            if ((Resolve-Full $git).Split('\')[2] -ne $at.Split('\')[2] -or $at -notmatch '^\\\\') { return 0 }
          } elseif ($git -match '^[\\/]') { $git = if ($at -match '^[A-Z]:') { $at.Substring(0, 2) + $git } else { return 0 } }
          elseif ($git -notmatch '^[A-Z]:[\\/]') { $git = "$at\$git" }
          $git = Resolve-Full $git
          if (-not $apart -and (Test-Apart $git)) { return 6 }
          break
        }
      }
      $up = $at.LastIndexOf('\')
      # Of a shared folder, "\\computer\share" is the top.
      if ($at.Length -le 3 -or ($at.StartsWith('\\', $ordinal) -and $at.IndexOf('\', 2) -in -1, $up)) { return 0 }
      $at = $at.Substring(0, $up)
      if ($at.Length -eq 2) { $at += '\' }
    }
    $kind = Get-Kind "$git\HEAD"
    if ($null -eq $kind -or $kind.HasFlag([IO.FileAttributes]::Directory)) { return 0 }
    # One kept only in the cloud has to be downloaded, which may wait for the network. 0x400000 says so too.
    if (-not $apart -and ([int]$kind -band 0x401000)) { return 6 }
    $line = Read-FirstLine "$git\HEAD"
    # Where Git keeps branches in another format (reftable), HEAD always says ".invalid".
    if (-not $line.StartsWith('ref: refs/heads/', $ordinal) -or $line -ceq 'ref: refs/heads/.invalid') { return 0 }
    return 0, ($line.Substring(16) -replace '[\x00-\x1F]', '')
  } catch { return 4 }
}
function Add-Branch([string]$path, [string]$full, [bool]$apart) {
  try { $folder = Find-Folder $full } catch { $folder = $null }
  if (-not $folder) { $out.Add("B`t$path`t5`t"); return }
  if (-not $folders.ContainsKey($folder)) { $folders[$folder] = @(Find-Branch $folder $apart) }
  $out.Add("B`t$path`t$($folders[$folder][0])`t$($folders[$folder][1])")
}

function Read-All {
  if (-not [IO.Directory]::Exists("$root\sessions")) { exit 3 }
  $session = $null
  foreach ($found in Find-Sessions) {
    $out.Add($found.line)
    if ($found.entry -cne 'cli' -or $null -eq $found.start -or $found.id -cnotmatch '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\z') { continue }
    if (-not $session -or $found.start -lt $session.start) { $session = $found }
  }
  if (-not $session) { return }
  if (-not [IO.Directory]::Exists("$root\projects")) { exit 3 }
  if ($Known) { Read-Known }
  $transcripts = @(Find-Transcripts $session.id)

  # The small ones first. If not all fit in the time of this run, what was read is kept, and the next one goes on.
  $stale = @(foreach ($file in $transcripts) { if (Test-Stale $file) { $file } })
  $sizes = [long[]]@(foreach ($file in $stale) { $file.size })
  $order = [int[]]@(for ($i = 0; $i -lt $stale.Length; $i++) { $i })
  [Array]::Sort($sizes, $order)
  $read = 0; $began = $clock.ElapsedMilliseconds
  foreach ($i in $order) {
    $file = $stale[$i]
    # Until it knows how fast this PC is, it expects 20 MB per second.
    $perByte = if ($read -gt 5MB) { 1.5 * ($clock.ElapsedMilliseconds - $began) / $read } else { 0.00005 }
    if ($read -and $clock.ElapsedMilliseconds + $file.size * $perByte -gt $Budget) { $out.Add('I'); break }
    Add-Transcript $file
    $read += $file.size
  }

  # Branches never take long: those left out are asked for again the next time.
  $began = $clock.ElapsedMilliseconds
  foreach ($file in $transcripts) {
    if ($clock.ElapsedMilliseconds - $began -gt 100 -or $clock.ElapsedMilliseconds -gt $Budget) { break }
    if ($asked.Contains($file.path) -or (-not $knownTranscripts.ContainsKey($file.path) -and -not $file.finished)) { Add-Branch $file.path $file.full $false }
  }
}

try {
  # Part of Windows. It reads JSON several times faster than PowerShell's own command.
  $null = [Reflection.Assembly]::Load('System.Web.Extensions, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35')
  $json = [Web.Script.Serialization.JavaScriptSerializer]::new()
  $json.MaxJsonLength = [int]::MaxValue; $json.RecursionLimit = 1000
  $links = @{}; $folders = [Collections.Generic.Dictionary[string, object]]::new()
  $root = (Get-LongPath $UserHome).TrimEnd('\') + '\.claude'
  if ($Branch) { Add-Branch $Branch ("$root\projects\" + $Branch.Substring(2).Replace('/', '\')) $true } else { Read-All }
  # Everything at once, so a run that is stopped halfway says nothing. As bytes: the console's alphabet doesn't matter.
  if ($out.Count) {
    $bytes = $utf8.GetBytes(($out -join "`n") + "`n")
    $console = [Console]::OpenStandardOutput()
    $console.Write($bytes, 0, $bytes.Length)
    $console.Flush()
  }
} catch { exit 70 } # Errors can contain paths, so they are never shown.
exit 0
