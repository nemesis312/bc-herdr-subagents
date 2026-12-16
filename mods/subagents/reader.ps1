# Reads what the subagents panel shows out of Claude Code's files, on Windows. It only reads: it writes, sends, downloads
# and compiles nothing, and starts no program. The lines it prints are described in docs/reader.md, and reader-windows.js
# runs it. Answers, command output and working folders never leave it, and what the person typed only does with -Prompts,
# for the panel's own "Your messages".
#
# Windows writes each start of PowerShell in its event log, with all that follows "-File". So that is only numbers: no
# folder, no name, and no ID of a session or an agent. Files are told apart by their "mark", the last 10 digits of the
# time they were created.
#
# For PowerShell 5.1. This file has only ASCII characters, as that version reads any other as the PC's own alphabet. It
# uses .NET directly instead of PowerShell's commands: loading those takes time, and fails if PowerShell 7 started this.
# Calling a function takes a tenth of a millisecond or more, so what is done for every agent or line is in the loop itself.
param(
  [int]$Foreground,  # The terminal's foreground process, or 0.
  [int]$Terminal,    # The terminal's own process, or 0.
  [int]$Budget = 9000, # Milliseconds this run may take, with the start of PowerShell.
  # What the panel already knows, if the session's main transcript is still the one with the mark $Main. Lists have commas.
  [string]$Main,
  [long]$Since,      # It has read every file last changed before this second (since 1970),
  [string]$Again,    # but not the ones with these marks.
  [string]$Same,     # It has also read these later ones, by their whole stamp.
  [string]$Wait,     # <mark>:<size> of big transcripts it read a moment ago: they can wait if they only grew.
  [string]$First,    # <mark>:<size> of a transcript to read before the rest, as the last run had no time for it.
  [string]$Ask,      # The marks of transcripts whose branch is due.
  [string]$Branch,   # Only looks up the branch of the transcript with this mark, also in a folder that may not answer.
  [switch]$Prompts,  # Also prints what the person typed in the session, when it reads its main transcript.
  [string]$UserHome  # Only for tests: the folder that has .claude. Otherwise it's this user's.
)
$ErrorActionPreference = 'Stop'
$clock = [Diagnostics.Stopwatch]::StartNew()
# On a busy PC, PowerShell can take seconds to get here. The panel counts those too, and stops a run that takes too long.
$limit = $Budget - [Math]::Max(0, ([DateTime]::UtcNow - [Diagnostics.Process]::GetCurrentProcess().StartTime.ToUniversalTime()).TotalMilliseconds)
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

# A list of the panel, with the number after ":" of those that have one.
function Read-List([string]$text) {
  $list = [Collections.Generic.Dictionary[string, long]]::new()
  foreach ($item in $text.Split(',')) {
    $at = $item.IndexOf(':')
    if ($at -gt 0 -and $at -eq $item.LastIndexOf(':')) { $list[$item.Substring(0, $at)] = [long]$item.Substring($at + 1) } elseif ($item) { $list[$item] = 0 }
  }
  , $list
}

# Adds the files of a session, and gives its transcripts with the newest copy of each, the main one first.
function Find-Transcripts([string]$session) {
  $newest = [Collections.Generic.Dictionary[string, object]]::new()
  $metas = [Collections.Generic.Dictionary[string, object]]::new()
  $newest[''] = $null # The main one, which has no ID. This keeps its place, the first.
  $hex = [regex]'^[0-9a-f]+\z'
  $epoch = $epoch; $out = $out; $special = $special; $json = $json # Variables of the function itself are much faster.
  # A folder's name is made of the working folder, so the lines have its mark instead. Folders made at the same moment have
  # the same one, so the second of them gets "-2" after it, and so on.
  $folderNames = [IO.Directory]::GetDirectories("$root\projects"); [Array]::Sort($folderNames, [StringComparer]::Ordinal)
  $marks = @{}
  $projects = @(foreach ($folder in $folderNames) {
    $name = "$([IO.Directory]::GetCreationTimeUtc($folder).Ticks % 10000000000)"
    $count = $marks[$name] = 1 + $marks[$name]
    if ($count -gt 1) { $name += "-$count" }
    , @($folder, [IO.FileInfo]::new("$folder\$session.jsonl"), "./$name")
  })
  # Nothing is known, unless it's about this session.
  $before = 0; $unread = $later = $waiting = Read-List ''
  if ($Branch) { $before = [long]::MaxValue } # Nothing has to be read.
  elseif ($Main -and @(foreach ($each in $projects) { if ($each[1].Exists -and "$($each[1].CreationTimeUtc.Ticks % 10000000000)" -ceq $Main) { 1 } }).Length) {
    $before = $Since; $unread = Read-List $Again; $later = Read-List $Same; $waiting = Read-List $Wait
  }
  foreach ($each in $projects) {
    $folder, $info, $project = $each
    $agents = "$folder\$session\subagents"; $called = [IO.Directory]::Exists($agents)
    if (-not $info.Exists -and -not $called) { continue }
    # What to look at: the name in the lines, the file, and the agent's ID.
    $files = [Collections.Generic.List[object]]::new()
    if ($info.Exists) { $files.Add(@("$project/$session.jsonl", $info, '', $false)) }
    if ($called) {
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
      # PowerShell 5.1 can't ask for the file's own number, so its mark must do.
      $born = $info.CreationTimeUtc.Ticks; $mark = "$($born % 10000000000)"
      $seconds = ($ticks - $epoch) / 10000000; $stamp = "${size}:${seconds}:$mark"
      $known = -not $unread.ContainsKey($mark) -and ($seconds -lt $before -or $later.ContainsKey($stamp))
      $out.Add("F $stamp $path")
      if (-not $isMeta) {
        if ($id -and -not $hex.IsMatch($id)) { continue }
        $copy = $newest[$id]
        if (-not $copy -or $copy.ticks -le $ticks) { $newest[$id] = @{ path = $path; main = -not $id; full = $info.FullName; size = $size; ticks = $ticks; mark = $mark; stale = -not $known; isNew = -not $known -and ($born - $epoch) / 10000000 -ge $before; finished = $false } }
        continue
      }
      $finished = $false # Not asked of one that is known: the panel sends no finished agent in $Wait or $Ask.
      if (-not $known) {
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
          $flags = foreach ($key in 'finished', 'stoppedByUser', 'worktreeCleanlyRemoved') { $flag = $row[$key]; if ($flag -is [bool]) { if ($flag) { 'true' } else { 'false' } } else { '' } }
          $out.Add("A`t$path`t$($texts[0])`t$($texts[1])`t$($texts[2])`t$($texts[3])`t$($flags[0])`t$($flags[1])`t$($texts[4])`t$($flags[2])")
        }
      }
      $copy = $metas[$id]
      if (-not $copy -or $copy[0] -le $ticks) { $metas[$id] = $ticks, $finished }
    }
  }
  foreach ($id in $newest.Keys) {
    $file = $newest[$id]
    if (-not $file) { continue }
    $meta = $metas[$id]
    if ($meta) { $file.finished = $meta[1] }
    # With what the panel sent, the same rule as staleFiles() in collect.js.
    if ($file.stale -and $file.size -gt 20000000 -and $waiting.ContainsKey($file.mark) -and $file.size -ge $waiting[$file.mark] -and -not $file.finished) { $file.stale = $false }
    $file
  }
}

# --- What the person typed, only with -Prompts. It does what PICK in script.js does on macOS, with the same text: JSON's
# escapes stay, but a quote is U+0001 and a backslash U+0002. `test/prompts.test.js` runs against both.

$human = '"kind":"human"'; $tagged = '"content":"<'
$tag = [regex]'"content":"<(?:command-|bash-input>)'
$user = '"type":"user"'; $toolResult = '"type":"tool_result"'
$pickMs = [Math]::Max(3000, $Budget / 3) # At most for this, as the agents matter more. The panel never gives 9 s, so for it that is 3 s.
$picking = [Diagnostics.Stopwatch]::new()

# What is found so far in a group of lines.
function New-Picked { @{ rows = [Collections.Generic.Queue[string]]::new(); seen = [Collections.Generic.HashSet[string]]::new(); started = $false; odd = $false } }
# The bytes of a text as stored, where $two stands for two of them. As on macOS, an escaped quote counts as its backslash only,
# and one right after 10,000 bytes is too much.
function Get-Size([string]$text, [string]$quote, [string]$two) {
  $size = 2 * $text.Length - $text.Replace($two, '').Length
  if ($size -eq 10000 -and $text.EndsWith($quote, $ordinal)) { 10001 } else { $size }
}
# Whether a text ends with this. Only its end is looked at.
function Test-End([string]$text, [string]$pattern) { $text.Substring([Math]::Max(0, $text.Length - 200)) -cmatch "$pattern\z" }
# What is after a tag, up to its closing tag at the end of the text. What was typed may have tags too.
function Get-Inside([string]$text, [string]$name) {
  $at = $text.IndexOf("<$name>", $ordinal)
  if ($at -lt 0) { return '' }
  $text = $text.Substring($at + $name.Length + 2)
  $match = [regex]::Match($text, "</$name>(?> |\\n)*\z")
  if ($match.Success) { $text.Substring(0, $match.Index) } else { '' }
}
# The hc program of Herdr types messages from other terminals and agents into this one, so Claude Code marks them as typed.
# True if that is all there is, also as a paste or with space around it. $text is empty if it's too long, and then $texts
# still has it, with the stand-ins of Add-Picked.
function Test-Sent($texts, [string]$text, [bool]$long) {
  $start, $end = if ($long) { $texts[0], $texts[$texts.Count - 1] } else { $text, $text }
  $start = $start.Substring(0, [Math]::Min(200, $start.Length)); $end = $end.Substring([Math]::Max(0, $end.Length - 200))
  if ($long) { $start, $end = foreach ($part in $start, $end) { $part.Replace([char]0x101, [char]1).Replace([char]0x102, [char]2).Replace([char]0x103, [char]92) } }
  $space = '(?> |\\[nrt])*'
  if ($start -cmatch "^$space<hc from=") { return $end -cmatch "</hc>$space\z" }
  $start -cmatch "^$space<pasted_content id=\x01[0-9a-f]+\x01>$space<hc from=" -and $end -cmatch "</hc>$space</pasted_content id=\x01[0-9a-f]+\x01>$space\z"
}
# The kind of a command and what was typed, from its tags, or nothing if it is something else.
function Read-Command([string]$start, [string]$text, [bool]$long) {
  if ($start.StartsWith('<bash-input>', $ordinal)) {
    if ($long) { return 'shell', '' }
    $at = $text.IndexOf('</bash-input><bash-', $ordinal) # Its output may follow.
    if ($at -ge 0) { $text = $text.Substring(0, $at + 13) }
    $text = Get-Inside $text 'bash-input'
    if ($text) { return 'shell', "!$text" }
    return
  }
  if ($start -cnotmatch '^<command-(name|message)>') { return }
  if ($long) { return 'command', '' }
  $name = [regex]::Match($text, '<command-name>(.*?)</command-name>').Groups[1].Value
  if ($name -cnotmatch '^[^ \\<>]+( \(MCP\))?\z') { return } # Those of an MCP server end that way.
  if ($name[0] -ne '/') { $name = "/$name" }
  $typed = Get-Inside $text 'command-args'
  if ($typed) { $name += " $typed" }
  return 'command', $name
}

# Adds what was typed in some lines, which have one character per byte.
function Add-Picked($picked, $lines) {
  $json = $json; $utf8 = $utf8; $latin = $latin; $ordinal = $ordinal # Faster.
  # No byte has these, so they can stand for an escaped quote, an escaped backslash, and the backslash of any other escape.
  # Then JSON's reader leaves the text as the file has it, and its length in bytes is known.
  $quote = [string][char]0x101; $backslash = [string][char]0x102; $other = [string][char]0x103
  $one = [string][char]1; $two = [string][char]2
  foreach ($line in $lines) {
    if ($picking.ElapsedMilliseconds -gt $pickMs) { throw 'Too slow' }
    if ($line[0] -ne '{') { continue }
    # An image has megabytes that nobody needs, and reading them as JSON takes long.
    $kept = $null; $from = 0
    for ($at = $line.IndexOf('"data":"', $ordinal); $at -ge 0; $at = $line.IndexOf('"data":"', $next, $ordinal)) {
      if ($picking.ElapsedMilliseconds -gt $pickMs) { throw 'Too slow' }
      $end = $line.IndexOf([char]34, $at + 8)
      $next = $at + 8
      if ($end - $at -gt 1000 -and $line[$end - 1] -ne '\') {
        if (-not $kept) { $kept = [Collections.Generic.List[string]]::new() }
        $kept.Add($line.Substring($from, $next - $from))
        $from = $next = $end
      }
    }
    if ($kept) { $kept.Add($line.Substring($from)); $line = $kept -join '' }
    try { $row = $json.DeserializeObject($line.Replace('\\', $backslash).Replace('\"', $quote).Replace('\', $other)) } catch { continue } # Claude Code is still writing this line.
    if ($row -isnot [Collections.IDictionary]) { continue }
    $isOther = $false
    foreach ($key in 'isSidechain', 'isMeta', 'isCompactSummary') { if ($row[$key] -is [bool] -and $row[$key]) { $isOther = $true } }
    if ($isOther) { continue }
    $type = $row['type']; $id = $row['uuid']
    $message = $row['message']; $attached = $row['attachment']; $origin = $row['origin']
    $origin = if ($origin -is [Collections.IDictionary]) { $origin['kind'] }

    # Text can be in four places: a command's "content" in a system line, the message's "content", an attachment's
    # "prompt", and the text blocks of those two.
    $texts = [Collections.Generic.List[string]]::new(); $images = 0; $results = $false
    if ($row['content'] -is [string]) { $texts.Add($row['content']) }
    for ($i = 0; $i -lt 2; $i++) {
      $content = $null
      if ($i -eq 0) { if ($message -is [Collections.IDictionary]) { $content = $message['content'] } }
      elseif ($attached -is [Collections.IDictionary]) { $content = $attached['prompt'] }
      if ($content -is [string]) { $texts.Add($content); continue }
      if ($content -isnot [array]) { continue }
      foreach ($block in $content) {
        if ($block -isnot [Collections.IDictionary]) { continue }
        if ($block['type'] -ceq 'image') { $images++ } elseif ($i -eq 0 -and $block['type'] -ceq 'tool_result') { $results = $true }
        $text = $block['text']
        if ($text -isnot [string]) { continue }
        # Claude Code can put a reminder in a block of its own, before what was typed.
        if ($text.StartsWith('<system-reminder>', $ordinal) -and ((Get-Size $text $quote $backslash) -gt 10000 -or (Test-End $text "</system-reminder>(?> |${other}n)*"))) { continue }
        $texts.Add($text)
      }
    }
    $total = 0; $long = $false; $start = ''; $text = ''
    if ($texts.Count) { $start = $texts[0] }
    foreach ($part in $texts) {
      $total += Get-Size $part $quote $backslash
      if ($total -gt 10000) { $long = $true }
    }
    if (-not $long) { $text = ($texts -join '\n').Replace($quote, $one).Replace($backslash, $two).Replace($other, '\') }

    $kind = 'message'
    # The mark comes first: a message can have anything in it, also the tags of a command.
    if ($type -ceq 'attachment' -and $attached -is [Collections.IDictionary] -and $attached['type'] -ceq 'queued_command' -and
      $attached['origin'] -is [Collections.IDictionary] -and $attached['origin']['kind'] -ceq 'human') { $id = $attached['source_uuid'] }
    elseif ($type -ceq 'user' -and $origin -ceq 'human') { }
    elseif ($type -ceq 'user') { if ($origin -or $results) { continue }; $kind = '' }
    elseif ($type -ceq 'system' -and $row['subtype'] -ceq 'local_command') { $kind = '' }
    else { continue }
    if (-not $kind) {
      $kind, $text = Read-Command $start $text $long
      if (-not $kind) {
        # Every message typed in a terminal has a mark today, so this one means that the mark changed.
        if ($type -ceq 'user' -and $start -and $start -cnotmatch '^(<|\[Request interrupted)') { $picked.odd = $true }
        continue
      }
    } else {
      if ((-not $text -and -not $long -and -not $images) -or (Test-Sent $texts $text $long)) { continue }
    }
    if ($id -is [string] -and $id -and -not $picked.seen.Add($id)) { continue }
    $isFirst = -not $picked.started; $picked.started = $true
    if ($isFirst -and $text -ceq '/clear') { continue } # The one that started this session.
    $time = $row['timestamp']
    if ($time -isnot [string] -or $time -cnotmatch '^[0-9][0-9:.TZ-]+\z') { $time = '' }
    $picked.rows.Enqueue($utf8.GetString($latin.GetBytes("P`t$time`t$kind`t$images`t$([int]$long)`t$text")))
    if ($picked.rows.Count -gt 200) { $null = $picked.rows.Dequeue() }
  }
}

# --- A transcript

$reply = '"type":"assistant"'; $compaction = '"subtype":"compact_boundary"'
# Space outside strings, which Claude Code doesn't write today.
$spaced = [regex]'^(?>(?>[^"\s]+|"(?>[^"\\]+|\\.)*")*)\s'

# Adds the T and U lines of a transcript, or E. With -Prompts, also the P and M lines of the main one.
function Add-Transcript($file) {
  $path = $file.path
  $json = $json; $utf8 = $utf8; $latin = $latin; $ordinal = $ordinal; $reply = $reply; $compaction = $compaction; $spaced = $spaced # Faster.
  $date = [regex]'^[0-9][0-9:.TZ-]+\z'; $word = [regex]'^[A-Za-z0-9_.:-]+\z'; $modelName = [regex]'^[A-Za-z0-9][^\s"\\\x00-\x1F]*\z'
  $first = $end = $tool = $toolId = $target = $current = $effort = $context = ''
  $compacted = 0
  $lines = $typed = $talk = $bad = $answered = $assistant = $loose = $false
  $messages = [Collections.Generic.Dictionary[string, object]]::new()
  $picks = $Prompts -and $file.main; $pick = $picks; $found = $hasType = $whole = $false
  if ($picks) {
    $human = $human; $tagged = $tagged; $tag = $tag; $user = $user; $toolResult = $toolResult
    # What has the mark or a command, and if there is none, what any other message of the person would be.
    $mine = [Collections.Generic.List[string]]::new(); $users = [Collections.Generic.List[string]]::new(); $typedIn = New-Picked; $unmarked = New-Picked
  }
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
          if ($pick) {
            if ($line.IndexOf($human, $ordinal) -ge 0 -or ($line.IndexOf($tagged, $ordinal) -ge 0 -and $tag.IsMatch($line))) { $mine.Add($line); $size += $line.Length }
            if (-not $found -and $line.IndexOf($user, $ordinal) -ge 0 -and $line.IndexOf($toolResult, $ordinal) -lt 0) { $users.Add($line); $size += $line.Length }
            if (-not $hasType) { if ($line.IndexOf('"type":"', $ordinal) -ge 0) { $hasType = $true } elseif ($line.EndsWith('}', $ordinal)) { $whole = $true } }
          }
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

      if ($pick -and ($mine.Count -or $users.Count)) {
        # Whatever goes wrong here, the rest of the transcript still counts.
        try {
          $picking.Start()
          Add-Picked $typedIn $mine
          $found = $typedIn.rows.Count -gt 0
          if (-not $found) { Add-Picked $unmarked $users }
          $mine.Clear(); $users.Clear()
        } catch { $pick = $false } finally { $picking.Stop() }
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
    if (-not (Test-Gone $_)) { $out.Add("E`t$path"); if ($picks) { $out.Add("M`t$path`t1") } }
    return
  } finally { if ($stream) { $stream.Dispose() } }
  if ($picks) {
    # Nothing was typed, or Claude Code changed how it says so.
    $rows = if ($found) { $typedIn.rows } else { $unmarked.rows }
    if (-not $pick -or (-not $found -and (($whole -and -not $hasType) -or (-not $rows.Count -and $unmarked.odd)))) { $out.Add("M`t$path`t1") }
    else { foreach ($row in $rows) { $out.Add($row) }; $out.Add("M`t$path`t0") }
  }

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
# Where a path on this computer is once its links are followed, or nothing if it leads to another one. It asks about each
# link itself, so it never opens what is behind one. `symbolic` says that there was a symbolic link.
function Resolve-Local([string]$path) {
  $symbolic = $false
  :next for ($hops = 0; $hops -lt 40; $hops++) {
    if ($path -notmatch '^[A-Z]:\\' -or [IO.DriveInfo]::new($path.Substring(0, 3)).DriveType -eq [IO.DriveType]::Network) { break }
    $above = $path.Substring(0, 3)
    $names = $path.Substring(3).Split('\')
    for ($i = 0; $i -lt $names.Length; $i++) {
      if (-not $names[$i]) { continue }
      $at = $above.TrimEnd('\') + '\' + $names[$i]
      $type, $target = Read-Link $at
      if ($type -eq 'gone') { break } # Whoever looks finds out.
      if ($type) {
        if ($type -eq 'SymbolicLink') { $symbolic = $true }
        $rest = if ($i + 1 -lt $names.Length) { '\' + ($names[($i + 1)..($names.Length - 1)] -join '\') } else { '' }
        # One that can't be asked has no target. Windows gives "UNC\computer\share" for a link to another computer.
        if (-not $target -or $target -match '^(UNC\\|[\\/]{2})') { return @{ path = $null; symbolic = $symbolic } }
        if ($target -match '^[\\/]') { $target = $path.Substring(0, 2) + $target } elseif ($target -notmatch '^[A-Z]:[\\/]') { $target = "$above\$target" }
        $path = Resolve-Full ($target + $rest)
        continue next
      }
      $above = $at
    }
    return @{ path = $path; symbolic = $symbolic }
  }
  @{ path = $null; symbolic = $symbolic }
}
# The type of a link and where it says it leads, nothing if it isn't one, 'gone' if it isn't there, or 'closed' if it can't be asked.
function Read-Link([string]$path) {
  if (-not $links.ContainsKey($path)) {
    $links[$path] = $null
    try {
      if ([IO.File]::GetAttributes((Get-LongPath $path)).HasFlag([IO.FileAttributes]::ReparsePoint)) {
        $info = [IO.DirectoryInfo]::new((Get-LongPath $path))
        $type = $info.LinkType; $target = [string]@($info.Target)[0]
        # A junction can also be where a whole disk of this PC is mounted, which counts as a folder. One that leads anywhere
        # else without a usual path can't be followed here, so it's closed. Files in the cloud aren't links.
        if ($type -eq 'SymbolicLink' -or ($type -eq 'Junction' -and $target -match '^([A-Z]:[\\/]|UNC\\|[\\/]{2})')) { $links[$path] = $type, $target }
        elseif ($type -eq 'Junction' -and $target -notmatch '^Volume\{[0-9a-f-]+\}\\\z') { $links[$path] = , 'closed' }
      }
    } catch { $links[$path] = , $(if (Test-Gone $_) { 'gone' } else { 'closed' }) }
  }
  $links[$path]
}
# Where something that a repo names can be opened, or nothing. Opening a folder of another computer sends it proof of who
# the user is. So nothing in a repo may lead to one, except to where the working folder $from already is, and without links.
function Find-Allowed([string]$path, [string]$from) {
  $local = (Resolve-Local $path).path
  if ($local) { return $local }
  if ($path.StartsWith('\\', $ordinal)) {
    if ($from -notmatch '^\\\\' -or $path.Split('\')[2] -ne $from.Split('\')[2]) { return }
    $at = '\\' + $path.Split('\')[2]; $names = $path.Substring($at.Length).Split('\')
  } else {
    if ($path.Substring(0, 2) -ne $from.Substring(0, 2)) { return }
    $at = $path.Substring(0, 2); $names = $path.Substring(2).Split('\')
  }
  $share = if ($at.Length -gt 2) { 1 } else { 0 } # "\\computer\share" is the top, and can't be a link.
  foreach ($name in $names) {
    if (-not $name) { continue }
    $at += "\$name"
    if ($share-- -gt 0 -or "$from\".StartsWith("$at\", [StringComparison]::OrdinalIgnoreCase)) { continue }
    $type = @(Read-Link $at)[0]
    if ($type -eq 'gone') { break }
    if ($type) { return } # Also a junction, as there can be another link behind it.
  }
  $path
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
# A file kept only in the cloud has to be downloaded, which may wait for the network. Both of these say so.
$cloud = 0x401000
# What the B line says about a folder: a code, and the branch if it has one.
function Find-Branch([string]$folder, [bool]$apart) {
  if ($folder -match '[\x00-\x1F]' -or $folder -notmatch '^([A-Z]:[\\/]|[\\/]{2}[^\\/?.])') { return 5 }
  $at = $from = Resolve-Full $folder
  if (-not $apart) {
    $real = Resolve-Local $at
    if (-not $real.path -or $real.symbolic) { return 6 }
  }
  try {
    if ($null -eq (Get-Kind $at)) { return 0 }
    $null = [IO.Directory]::GetFileSystemEntries((Get-LongPath $at), '.git') # Says no if it isn't allowed to look.
    while ($true) {
      $git = $at.TrimEnd('\') + '\.git'
      $kind = Get-Kind $git
      if ($null -ne $kind -and $kind.HasFlag([IO.FileAttributes]::ReparsePoint)) {
        $git = Find-Allowed $git $from
        if (-not $git) { return 0 }
        $kind = Get-Kind $git
      }
      if ($null -ne $kind) {
        if ($kind.HasFlag([IO.FileAttributes]::Directory)) {
          if ($null -ne (Get-Kind "$git\HEAD")) { break }
        } else { # A worktree or a submodule: the file says where its data is.
          if (-not $apart -and ([int]$kind -band $cloud)) { return 6 }
          $line = Read-FirstLine $git
          if (-not $line.StartsWith('gitdir: ', $ordinal) -or $line.Length -lt 9 -or $line -match '[\x00-\x1F]') { return 0 }
          $git = $line.Substring(8)
          if ($git -match '^[\\/]{2}') { } # Of another computer, or of this one by its name.
          elseif ($git -match '^[\\/]') { $git = if ($at -match '^[A-Z]:') { $at.Substring(0, 2) + $git } else { return 0 } }
          elseif ($git -notmatch '^[A-Z]:[\\/]') { $git = "$at\$git" }
          $git = Find-Allowed (Resolve-Full $git) $from
          if (-not $git) { return 0 }
          break
        }
      }
      $up = $at.LastIndexOf('\')
      # Of a shared folder, "\\computer\share" is the top.
      if ($at.Length -le 3 -or ($at.StartsWith('\\', $ordinal) -and $at.IndexOf('\', 2) -in -1, $up)) { return 0 }
      $at = $at.Substring(0, $up)
      if ($at.Length -eq 2) { $at += '\' }
    }
    $file = "$git\HEAD"; $kind = Get-Kind $file
    if ($null -ne $kind -and $kind.HasFlag([IO.FileAttributes]::ReparsePoint)) {
      $file = Find-Allowed $file $from
      if (-not $file) { return 0 }
      $kind = Get-Kind $file
    }
    if ($null -eq $kind -or $kind.HasFlag([IO.FileAttributes]::Directory)) { return 0 }
    if (-not $apart -and ([int]$kind -band $cloud)) { return 6 }
    $line = Read-FirstLine $file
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
  $session = $null; $others = @()
  foreach ($found in Find-Sessions) {
    $out.Add($found.line)
    if (-not $found.entry -or $found.entry -ceq 'cli') { $others += , $found.id }
    if ($found.entry -cne 'cli' -or $null -eq $found.start -or $found.id -cnotmatch '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\z') { continue }
    if (-not $session -or $found.start -lt $session.start) { $session = $found }
  }
  # With several, nobody knows whose messages these are. The same rule as `unsure` in collect.js.
  foreach ($id in $others) { if ($session -and $id -cne $session.id) { $Prompts = $false } }
  if (-not $session) { return }
  if (-not [IO.Directory]::Exists("$root\projects")) { exit 3 }
  $transcripts = @(Find-Transcripts $session.id)
  if ($Branch) {
    foreach ($file in $transcripts) { if ($file.mark -ceq $Branch) { Add-Branch $file.path $file.full $true } }
    return
  }

  # The small ones first, after the one that was asked for. If not all fit in the time of this run, what was read is kept, and the next one goes on.
  $stale = @(foreach ($file in $transcripts) { if ($file.stale) { $file } })
  $sizes = [long[]]@(foreach ($file in $stale) { $file.size })
  $order = [int[]]@(for ($i = 0; $i -lt $stale.Length; $i++) { $i })
  [Array]::Sort($sizes, $order)
  # Files made at the same moment have the same mark. Transcripts only grow, so it's the smallest of them with at least that size.
  $next = -1; $wanted = Read-List $First
  foreach ($i in $order) { if ($wanted.ContainsKey($stale[$i].mark)) { $next = $i; if ($stale[$i].size -ge $wanted[$stale[$i].mark]) { break } } }
  if ($next -ge 0) { $order = [int[]]@($next; foreach ($i in $order) { if ($i -ne $next) { $i } }) }
  $read = 0; $began = $clock.ElapsedMilliseconds
  foreach ($i in $order) {
    $file = $stale[$i]
    # Until it knows how fast this PC is, it expects 20 MB per second.
    $perByte = if ($read -gt 5MB) { 1.5 * ($clock.ElapsedMilliseconds - $began) / $read } else { 0.00005 }
    if ($read -and $clock.ElapsedMilliseconds + $file.size * $perByte -gt $limit) { $out.Add('I'); break }
    Add-Transcript $file
    $read += $file.size
  }

  # With many, the rest are asked for again the next time, so that no run takes long.
  $began = $clock.ElapsedMilliseconds; $looked = 0
  $asked = Read-List $Ask
  foreach ($file in $transcripts) {
    if (($looked -ge 20 -and $clock.ElapsedMilliseconds - $began -gt 100) -or $clock.ElapsedMilliseconds -gt $limit) { break }
    if ($asked.ContainsKey($file.mark) -or ($file.isNew -and -not $file.finished)) { Add-Branch $file.path $file.full $false; $looked++ }
  }
}

try {
  # What this run was allowed counts more than what the person chose for themselves or for this PC, so that is asked here.
  # What a company chose counts more than all that, and then Windows has already decided.
  $shell = 'Software\Microsoft\PowerShell\1\ShellIds\Microsoft.PowerShell'; $company = 'Software\Policies\Microsoft\Windows\PowerShell'
  foreach ($key in "HKEY_LOCAL_MACHINE\$company", "HKEY_CURRENT_USER\$company", "HKEY_CURRENT_USER\$shell", "HKEY_LOCAL_MACHINE\$shell") {
    $policy = [Microsoft.Win32.Registry]::GetValue($key, 'ExecutionPolicy', $null)
    if (-not $policy) { continue }
    if ($key.EndsWith($shell, $ordinal) -and $policy -in 'AllSigned', 'Restricted') { exit 5 }
    break
  }
  # Part of Windows. It reads JSON several times faster than PowerShell's own command.
  $null = [Reflection.Assembly]::Load('System.Web.Extensions, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35')
  $json = [Web.Script.Serialization.JavaScriptSerializer]::new()
  $json.MaxJsonLength = [int]::MaxValue; $json.RecursionLimit = 1000
  $links = @{}; $folders = [Collections.Generic.Dictionary[string, object]]::new()
  if (-not $UserHome) { $UserHome = [Environment]::GetFolderPath('UserProfile') }
  $root = (Get-LongPath $UserHome).TrimEnd('\') + '\.claude'
  Read-All
  # Everything at once, so a run that is stopped halfway says nothing. As bytes: the console's alphabet doesn't matter.
  if ($out.Count) {
    $bytes = $utf8.GetBytes(($out -join "`n") + "`n")
    $console = [Console]::OpenStandardOutput()
    $console.Write($bytes, 0, $bytes.Length)
    $console.Flush()
  }
} catch { exit 70 } # Errors can contain paths, so they are never shown.
exit 0
