# Reads what the subagents panel shows out of Claude Code's files, on Windows. It only reads: it writes, sends, downloads
# and compiles nothing, and starts no program. The lines it prints are described in docs/reader.md, and reader-windows.js
# runs it. Prompts, answers, commands and working folders never leave it.
#
# For PowerShell 5.1. This file has only ASCII characters, as that version reads any other as the PC's own alphabet. It
# uses .NET directly instead of PowerShell's commands: loading those takes time, and fails if PowerShell 7 started this.
# Calling a function takes a tenth of a millisecond or more, so what is done for every agent or line is in the loop itself.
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
$special = [regex]'[\x00-\x1F"\\]'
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

# Adds the files of a session, and gives its transcripts with the newest copy of each, the main one first.
function Find-Transcripts([string]$session) {
  $newest = [Collections.Generic.Dictionary[string, object]]::new()
  $metas = [Collections.Generic.Dictionary[string, object]]::new()
  $newest[''] = $null # The main one, which has no ID. This keeps its place, the first.
  $hex = [regex]'^[0-9a-f]+\z'
  $epoch = $epoch; $out = $out; $special = $special; $json = $json # Variables of the function itself are much faster.
  $knownTranscripts = $knownTranscripts; $knownMetas = $knownMetas
  foreach ($folder in [IO.Directory]::GetDirectories("$root\projects")) {
    $project = './' + [IO.Path]::GetFileName($folder)
    # What to look at: the name in the lines, the file, and the agent's ID.
    $files = [Collections.Generic.List[object]]::new()
    $info = [IO.FileInfo]::new("$folder\$session.jsonl")
    if ($info.Exists) { $files.Add(@("$project/$session.jsonl", $info, '', $false)) }
    $agents = "$folder\$session\subagents"
    if ([IO.Directory]::Exists($agents)) {
      $list = ([IO.DirectoryInfo]::new($agents)).GetFiles('agent-*')
      $names = [string[]]@(foreach ($info in $list) { $info.Name })
      [Array]::Sort($names, $list, [StringComparer]::Ordinal) # Not every disk gives them in order.
      $all = [Collections.Generic.HashSet[string]]::new($names)
      $others = $null
      foreach ($info in $list) {
        $name = $info.Name
        $isMeta = $name.EndsWith('.meta.json', $ordinal)
        if ($isMeta) { $id = $name.Substring(6, $name.Length - 16) }
        elseif ($name.EndsWith('.jsonl', $ordinal)) { $id = $name.Substring(6, $name.Length - 12) }
        else { continue }
        if (-not $id) { continue }
        $files.Add(@("$project/$session/subagents/$name", $info, $id, $isMeta))
        if (-not $isMeta -or $all.Contains("agent-$id.jsonl")) { continue }
        # After /clear, the transcript of a running subagent stays in the former session's folder.
        if ($null -eq $others) { $others = [IO.Directory]::GetDirectories($folder) }
        foreach ($other in $others) {
          $info = [IO.FileInfo]::new("$other\subagents\agent-$id.jsonl")
          if ($info.Exists) { $files.Add(@("$project/$([IO.Path]::GetFileName($other))/subagents/agent-$id.jsonl", $info, $id, $false)) }
        }
      }
    }
    foreach ($item in $files) {
      $path, $info, $id, $isMeta = $item
      # Each file is asked for itself, as Windows can be late to update what a folder's list says about one being written.
      try {
        $info.Refresh(); $size = $info.Length
        if ($info.Attributes -band 1024) { # A link says its own size, which is 0.
          $stream = Open-Shared $info.FullName
          try { $size = $stream.Length } finally { $stream.Dispose() }
        }
      } catch { continue }
      $ticks = $info.LastWriteTimeUtc.Ticks; $ticks -= $ticks % 10000000
      # The identity is the end of the creation time. PowerShell 5.1 can't ask for the file's own number.
      $stamp = "${size}:$(($ticks - $epoch) / 10000000):$($info.CreationTimeUtc.Ticks % 10000000000)"
      $out.Add("F $stamp $path")
      if (-not $isMeta) {
        if ($id -and -not $hex.IsMatch($id)) { continue }
        $before = $newest[$id]
        if (-not $before -or $before.ticks -le $ticks) { $newest[$id] = @{ path = $path; full = $info.FullName; size = $size; ticks = $ticks; stamp = $stamp; finished = $false } }
        continue
      }
      $before = $knownMetas[$path]
      if ($before -and $before[0] -ceq $stamp) { $finished = $before[1] } else {
        $finished = $false
        try { $row = $json.DeserializeObject((Read-Text $info.FullName)) } catch { $row = $null }
        if ($row -is [Collections.IDictionary]) {
          $finished = $row['finished'] -eq $true
          $texts = foreach ($key in 'agentType', 'description', 'model', 'parentAgentId', 'worktreeBranch') { $text = $row[$key]; if ($text -is [string]) { $text } else { '' } }
          $whole = $texts -join ''
          if ($whole.Length -gt 10000 -or $special.IsMatch($whole)) {
            $parent = Format-Plain $texts[3]
            $texts = @(foreach ($text in $texts) { Format-Text $text })
            $texts[3] = $parent
          }
          $flags = foreach ($key in 'finished', 'stoppedByUser') { $flag = $row[$key]; if ($flag -is [bool]) { if ($flag) { 'true' } else { 'false' } } else { '' } }
          $out.Add("A`t$path`t$($texts[0])`t$($texts[1])`t$($texts[2])`t$($texts[3])`t$($flags[0])`t$($flags[1])`t$($texts[4])")
        }
      }
      $before = $metas[$id]
      if (-not $before -or $before[0] -le $ticks) { $metas[$id] = $ticks, $finished }
    }
  }
  foreach ($id in $newest.Keys) {
    $file = $newest[$id]
    if (-not $file) { continue }
    $meta = $metas[$id]
    if ($meta) { $file.finished = $meta[1] }
    # The same rule as staleFiles() in collect.js.
    $before = $knownTranscripts[$file.path]
    $file.stale = -not $before -or $before[0] -cne $file.stamp
    if ($before -and $file.stale -and $before[1] -and $file.size -gt 20000000 -and -not $file.finished) {
      $size, $null, $identity = $before[0].Split(':')
      if ($file.size -ge [long]$size -and $file.stamp.EndsWith(":$identity", $ordinal)) { $file.stale = $false }
    }
    $file
  }
}

# --- A transcript

$reply = '"type":"assistant"'; $compaction = '"subtype":"compact_boundary"'
# Space outside strings, which Claude Code doesn't write today.
$spaced = [regex]'^(?>(?>[^"\s]+|"(?>[^"\\]+|\\.)*")*)\s'

# Adds the T and U lines of a transcript, or E.
function Add-Transcript($file) {
  $path = $file.path
  $json = $json; $utf8 = $utf8; $latin = $latin; $ordinal = $ordinal; $reply = $reply; $compaction = $compaction; $spaced = $spaced # Faster.
  $date = [regex]'^[0-9][0-9:.TZ-]+\z'; $word = [regex]'^[A-Za-z0-9_.:-]+\z'; $modelName = [regex]'^[A-Za-z0-9][^\s"\\\x00-\x1F]*\z'
  $first = $end = $tool = $toolId = $target = $current = $effort = $context = ''
  $compacted = 0
  $lines = $typed = $talk = $bad = $answered = $assistant = $loose = $false
  $messages = [Collections.Generic.Dictionary[string, object]]::new()
  $stream = $null
  try {
    $stream = Open-Shared $file.full
    $source = [IO.StreamReader]::new($stream, $latin, $false, [int][Math]::Max(4KB, [Math]::Min(1MB, $file.size)))
    $batch = [Collections.Generic.List[string]]::new()
    $ends = [string[]]::new(5); $n = 0; $timed = $replied = $false
    # Only replies, compactions, the first time and the last 5 lines matter. Parsing all of them would take far longer.
    # Stage 0 goes over the file, and stage 2 takes the last lines. They are taken in groups, so as not to keep them all.
    $stage = 0
    while ($stage -lt 3) {
      $batch.Clear(); $size = 0; $last = $false
      if ($stage -eq 0) {
        while ($null -ne ($line = $source.ReadLine())) {
          $ends[$n++ % 5] = $line
          if ($line.IndexOf($reply, $ordinal) -ge 0) { $replied = $true }
          elseif ($line.IndexOf($compaction, $ordinal) -lt 0) {
            if ($timed -or $line.IndexOf('"timestamp":"', $ordinal) -lt 0) { continue }
            $timed = $true
          }
          $batch.Add($line); $size += $line.Length
          if ($size -gt 4000000) { break }
        }
        if ($null -eq $line) {
          $stage = 2
          if (-not $replied -and $n -gt 5) { $stage = 1; $stream.Position = 0; $source.DiscardBufferedData() }
        }
      } elseif ($stage -eq 1) { # Without replies: look for signs that their type has another name.
        while ($null -ne ($line = $source.ReadLine())) {
          if ($line.IndexOf('"role":"assistant"', $ordinal) -lt 0 -and $line.IndexOf('"type":"tool_result"', $ordinal) -lt 0) { continue }
          $batch.Add($line); $size += $line.Length
          if ($size -gt 4000000) { break }
        }
        if ($null -eq $line) { $stage = 2 }
      } else {
        for ($i = 0; $i -lt 5; $i++) { $line = $ends[($n + $i) % 5]; if ($line) { $batch.Add($line) } }
        $last = $true; $stage = 3
      }

      foreach ($line in $batch) {
        if ($line.Length -eq 0 -or $line[0] -ne '{') { continue }
        try { $row = $json.DeserializeObject($utf8.GetString($latin.GetBytes($line))) } catch { continue } # Claude Code is still writing this line.
        if ($row -isnot [Collections.IDictionary]) { continue }
        $lines = $true
        # A new format shows at the end, and looking in every line would take long.
        if ($last -and $line.Length -lt 100000 -and $spaced.IsMatch($line)) { $loose = $true }
        $type = $row['type']
        if ($type -is [string] -and $type) { $typed = $true }
        $time = $row['timestamp']
        if ($time -is [string] -and $date.IsMatch($time)) {
          if (-not $first -or [string]::CompareOrdinal($time, $first) -lt 0) { $first = $time }
          if ([string]::CompareOrdinal($time, $end) -gt 0) { $end = $time }
        }
        $message = $row['message']; $use = $call = $output = $id = $model = $null; $results = $false
        if ($message -is [Collections.IDictionary]) {
          $id = $message['id']; $model = $message['model']; $use = $message['usage']
          if ($use -is [Collections.IDictionary]) {
            $output = $use['output_tokens']
            if ($output -isnot [int] -and $output -isnot [long]) { $output = $null }
          }
          foreach ($block in $message['content']) {
            if ($block -isnot [Collections.IDictionary]) { continue }
            if ($block['type'] -ceq 'tool_use') { $call = $block } elseif ($block['type'] -ceq 'tool_result') { $results = $true }
          }
          if ($null -ne $output -and $message['role'] -ceq 'assistant') { $answered = $true }
        }
        if ($type -cne 'assistant') {
          if ($type -ceq 'user') { $talk = $true; if ($results) { $answered = $true } }
          elseif ($type -ceq 'system' -and $row['subtype'] -ceq 'compact_boundary') { $compacted = 1; $context = '' }
          continue
        }
        $talk = $assistant = $true
        # A message has one line per block, so only another message without a tool call means the tool is over.
        if ($call -and $call['name'] -is [string] -and $word.IsMatch($call['name'])) {
          $tool = $call['name']; $toolId = $id; $target = ''
          if ($tool -cin 'Read', 'Edit', 'Write', 'NotebookEdit' -and $call['input'] -is [Collections.IDictionary]) {
            $target = $call['input']['file_path']
            if ($target -isnot [string]) { $target = $call['input']['notebook_path'] }
          }
        } elseif ($id -cne $toolId) { $tool = $target = '' }
        if ($model -ceq '<synthetic>') { continue }
        if ($id -isnot [string] -or -not $id -or $null -eq $output -or $model -isnot [string] -or ($model -cne $current -and -not $modelName.IsMatch($model))) { $bad = $true; continue }
        # The last line of a message has its final count.
        $counts = [long[]]@($output, ($use['input_tokens'] -as [long]), ($use['cache_read_input_tokens'] -as [long]), ($use['cache_creation_input_tokens'] -as [long]))
        $messages[$id] = $model, $counts
        $current = $model; $effort = $row['effort']; $compacted = 0
        $context = $counts[0] + $counts[1] + $counts[2] + $counts[3]
      }
    }
  } catch {
    if (-not (Test-Gone $_)) { $out.Add("E`t$path") }
    return
  } finally { if ($stream) { $stream.Dispose() } }

  $odd = ($lines -and -not $typed) -or ($talk -and -not $first) -or ($bad -and -not $messages.Count) -or ($answered -and -not $assistant) -or $loose
  $target = if ($target -is [string] -and $target) { Format-Text $target.Substring($target.LastIndexOfAny([char[]]'\/') + 1) } else { '' }
  if ($effort -isnot [string] -or $effort -cnotmatch '^[A-Za-z0-9_-]+\z') { $effort = '' }
  $out.Add("T`t$path`t$first`t$end`t$([int]$odd)`t$tool`t$target`t$current`t$effort`t$context`t$compacted")
  if (-not $messages.Count) { return }
  $sums = [Collections.Generic.Dictionary[string, object]]::new()
  foreach ($entry in $messages.Values) {
    $model, $counts = $entry
    $sum = $sums[$model]
    if ($sum) { $sum[0] += $counts[0]; $sum[1] += $counts[1]; $sum[2] += $counts[2]; $sum[3] += $counts[3] } else { $sums[$model] = $counts }
  }
  foreach ($model in $sums.Keys) { $out.Add("U`t$path`t$model`t$($sums[$model] -join "`t")") }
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
  $stale = @(foreach ($file in $transcripts) { if ($file.stale) { $file } })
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

  # With many, the rest are asked for again the next time, so that no run takes long.
  $began = $clock.ElapsedMilliseconds; $looked = 0
  foreach ($file in $transcripts) {
    if (($looked -ge 20 -and $clock.ElapsedMilliseconds - $began -gt 100) -or $clock.ElapsedMilliseconds -gt $Budget) { break }
    if ($asked.Contains($file.path) -or (-not $knownTranscripts.ContainsKey($file.path) -and -not $file.finished)) { Add-Branch $file.path $file.full $false; $looked++ }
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
