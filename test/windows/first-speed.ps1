# Measures how fast this PC can read Claude Code transcripts, for the Herdr subagents panel. Takes under 3 minutes.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\speed.ps1
#
# It doesn't look at your files: it makes up its own, about 120 MB in a new folder inside your temporary folder, and
# deletes them at the end, also after an error or Ctrl+C (but not if you close the window). No admin needed.
# It prints versions, sizes, counts, yes/no and times. It never prints user names, computer names or paths.
# It starts only PowerShell, without a window, about 45 times, to time it. It sends nothing.
$ErrorActionPreference = 'Stop'
$total = [Diagnostics.Stopwatch]::StartNew()
$name = 'herdr-speed-' + [guid]::NewGuid().ToString('N')
$folder = [IO.Path]::Combine([IO.Path]::GetTempPath(), $name)
$made = @{}; $speeds = @{}; $best = 'blocks'

function Say($name, $value) { '{0,-64} {1}' -f $name, $value }
function YesNo($value) { if ($value) { 'yes' } else { 'no' } }
function Median($numbers) { $sorted = @($numbers | Sort-Object); $sorted[[int][Math]::Floor(($sorted.Count - 1) / 2)] }
function IsLate($seconds) { $total.Elapsed.TotalSeconds -gt $seconds } # To end in under 3 minutes.
# Error messages can contain paths, so only their type is shown.
function Section($title, $body) {
  "`n== $title"
  try { & $body } catch { Say 'This section stopped with' $_.Exception.GetBaseException().GetType().Name }
}
# Starts a program the way Herdr does: no window, no input, and output read as UTF-8. Its errors are dropped.
function Start-Quiet($program, $arguments) {
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $program
  $info.Arguments = (@($arguments) | ForEach-Object { '"' + $_ + '"' }) -join ' ' # None has quotes or ends in a backslash.
  $info.UseShellExecute = $false; $info.CreateNoWindow = $true
  $info.RedirectStandardInput = $true; $info.RedirectStandardOutput = $true; $info.RedirectStandardError = $true
  $info.StandardOutputEncoding = New-Object Text.UTF8Encoding($false)
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $process = [Diagnostics.Process]::Start($info)
  $process.BeginErrorReadLine()
  $process.StandardInput.Close()
  $out = $process.StandardOutput.ReadToEnd()
  $process.WaitForExit()
  [pscustomobject]@{ Code = $process.ExitCode; Out = $out; Ms = $clock.ElapsedMilliseconds }
}
function Start-Script($file, $arguments) {
  Start-Quiet 'powershell.exe' (@('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', "$folder\$file") + $arguments)
}

# The reader. It is timed here, and also saved as reader.ps1 and started as the panel would.
# It prints its times in ms (JSON library, listing agents, reading their JSON, parent processes, transcript), then what it found.
$reader = {
  param($way, $path, [long]$offset, $agents, $parents, [switch]$child)
  $ErrorActionPreference = 'Stop'
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $times = @(0, 0, 0, 0, 0)
  Add-Type -AssemblyName System.Web.Extensions # Part of Windows. Nothing is compiled.
  $json = New-Object Web.Script.Serialization.JavaScriptSerializer
  $json.MaxJsonLength = [int]::MaxValue
  $times[0] = $clock.ElapsedMilliseconds
  # One character per byte, so it is quick and positions are exact. Lines that matter are read again as UTF-8.
  $latin = [Text.Encoding]::GetEncoding(28591); $utf8 = New-Object Text.UTF8Encoding($false)
  $ordinal = [StringComparison]::Ordinal; $newline = [char]10
  $reply = '"type":"assistant"'; $compaction = '"subtype":"compact_boundary"'
  # Doesn't get in the way of Claude Code, which may be writing, renaming or deleting the file.
  function OpenShared($file) { [IO.FileStream]::new($file, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]'ReadWrite, Delete') }
  $found = @{ first = ''; last = ''; tool = ''; toolId = ''; file = ''; model = ''; effort = ''; context = ''; compacted = 0 }
  $messages = New-Object 'Collections.Generic.Dictionary[string,object]'

  # Keeps what the panel shows from one line.
  function Take($line) {
    try { $row = $json.DeserializeObject($utf8.GetString($latin.GetBytes($line))) } catch { return } # Still being written.
    if ($row -isnot [Collections.IDictionary]) { return }
    $time = $row['timestamp']
    if ($time) {
      if (-not $found.first -or [string]::CompareOrdinal($time, $found.first) -lt 0) { $found.first = $time }
      if ([string]::CompareOrdinal($time, $found.last) -gt 0) { $found.last = $time }
    }
    if ($row['subtype'] -ceq 'compact_boundary') { $found.compacted = 1; $found.context = '' }
    if ($row['type'] -cne 'assistant') { return }
    $message = $row['message']; $id = $message['id']; $tool = $null
    foreach ($block in $message['content']) { if ($block['type'] -ceq 'tool_use') { $tool = $block } }
    if ($tool) { $found.tool = $tool['name']; $found.toolId = $id; $found.file = "$($tool['input']['file_path'])" -replace '^.*[\\/]', '' }
    elseif ($id -cne $found.toolId) { $found.tool = $found.file = '' }
    $use = $message['usage']
    if (-not $use -or $message['model'] -ceq '<synthetic>') { return }
    $counts = [long[]]@($use['output_tokens'], $use['input_tokens'], $use['cache_read_input_tokens'], $use['cache_creation_input_tokens'])
    $messages[$id] = @($message['model'], $counts) # The last line of a message has its final count.
    $found.model = $message['model']; $found.effort = $row['effort']; $found.compacted = 0
    $found.context = $counts[0] + $counts[1] + $counts[2] + $counts[3]
  }
  # Takes the line around a position, and returns where the next one starts.
  function TakeAt($text, $at) {
    $from = $text.LastIndexOf($newline, $at) + 1; $to = $text.IndexOf($newline, $at)
    Take $text.Substring($from, $to - $from)
    $to + 1
  }
  function Piece($from) {
    $bytes = New-Object byte[] ([int][Math]::Min(256KB, $stream.Length - $from))
    $stream.Position = $from
    $latin.GetString($bytes, 0, $stream.Read($bytes, 0, $bytes.Length)).Split($newline)
  }

  if ($agents) { # Lists a session's agents, and reads their small JSON files.
    $clock.Restart(); $complete = 0
    $files = ([IO.DirectoryInfo]$agents).GetFiles('agent-*')
    foreach ($file in $files) { $stamp = "$($file.Length):$($file.LastWriteTimeUtc.Ticks)" } # Tells which ones changed.
    $times[1] = $clock.ElapsedMilliseconds; $clock.Restart()
    foreach ($file in $files) {
      if (-not $file.Name.EndsWith('.meta.json')) { continue }
      $small = New-Object IO.StreamReader((OpenShared $file.FullName), $utf8)
      try { if ($json.DeserializeObject($small.ReadToEnd())['agentType']) { $complete++ } } finally { $small.Dispose() }
    }
    $times[2] = $clock.ElapsedMilliseconds
  }
  if ($parents) {
    $clock.Restart(); $parentOf = @{}
    $processes = if ($parents -eq 'cim') { Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate }
      else { ([wmisearcher]'SELECT ProcessId, ParentProcessId, CreationDate FROM Win32_Process').Get() }
    foreach ($process in $processes) { $parentOf[[int]$process.ProcessId] = [int]$process.ParentProcessId }
    $times[3] = $clock.ElapsedMilliseconds
  }
  if ($path) {
    $clock.Restart()
    $stream = OpenShared $path
    try {
      foreach ($line in (Piece $offset)) { Take $line; if ($found.first) { break } }
      $stream.Position = $offset
      $source = New-Object IO.StreamReader($stream, $latin, $false, 1MB)
      if ($way -eq 'lines') { # A PowerShell loop over every line.
        while ($null -ne ($line = $source.ReadLine())) {
          if ($line.IndexOf($reply, $ordinal) -ge 0 -or $line.IndexOf($compaction, $ordinal) -ge 0) { Take $line }
        }
      } elseif ($way -eq 'split') { # All the text at once. -cmatch goes over the lines, not PowerShell.
        foreach ($line in ($source.ReadToEnd().Split($newline) -cmatch "$reply|$compaction")) { Take $line }
      } else { # Blocks of 4 MB. Windows looks for the text, so PowerShell only sees the lines that matter.
        $buffer = New-Object char[] 4MB; $rest = ''
        $both = [regex]"$reply|$compaction"
        while ($count = $source.ReadBlock($buffer, 0, $buffer.Length)) {
          $text = $rest + [string]::new($buffer, 0, $count)
          $end = $text.LastIndexOf($newline); $next = 0
          $rest = $text.Substring($end + 1)
          if ($end -lt 0) { continue }
          if ($way -eq 'regex') {
            foreach ($match in $both.Matches($text)) { if ($match.Index -ge $next -and $match.Index -lt $end) { $next = TakeAt $text $match.Index } }
            continue
          }
          while (($at = $text.IndexOf($reply, $next, $ordinal)) -ge 0 -and $at -lt $end) { $next = TakeAt $text $at }
          # A compaction matters only until the next reply.
          if ($next -lt $end -and ($at = $text.LastIndexOf($compaction, $end, $end - $next + 1, $ordinal)) -ge 0) { $null = TakeAt $text $at }
        }
      }
      # The last lines give the last time. The very last one may be incomplete.
      $lines = @(Piece ([Math]::Max($offset, $stream.Length - 256KB)))
      for ($i = [Math]::Max(0, $lines.Count - 6); $i -lt $lines.Count; $i++) { Take $lines[$i] }
    } finally { $stream.Dispose() }
    $sums = @{}
    foreach ($entry in $messages.Values) {
      if (-not $sums[$entry[0]]) { $sums[$entry[0]] = [long[]]@(0, 0, 0, 0) }
      for ($i = 0; $i -lt 4; $i++) { $sums[$entry[0]][$i] += $entry[1][$i] }
    }
    $times[4] = $clock.ElapsedMilliseconds
  }
  $result = @(($times -join ','), "agents $complete", "parents $([bool]($parentOf.Count -gt 1))")
  if ($path) {
    $result += (@('first', 'last', 'tool', 'file', 'model', 'effort', 'context', 'compacted') | ForEach-Object { $found[$_] }) -join '|'
    $result += ($sums.Keys | Sort-Object | ForEach-Object { "$_ $($sums[$_] -join ' ')" }) -join '|'
  }
  $result = $result -join "`n"
  if ($child) { [Console]::OutputEncoding = $utf8; [Console]::Write($result) } else { $result }
}

# Writes a made-up transcript. The sizes of its lines follow real ones: per MB, about 40 lines of replies and 300 others.
# Every $longEvery messages there is one of 440 KB, like those with a screenshot.
function New-Transcript($key, $megabytes, $longEvery, [switch]$compacted) {
  $unit = 'Made-up text with \"quotes\", a path C:\\work\\demo, a line break\n and an accent: ' + [char]0xF1 + '. '
  $open = '{"parentUuid":"00000000-0000-4000-8000-000000000000","isSidechain":false,'
  $close = '"uuid":"00000000-0000-4000-8000-000000000001","timestamp":"'
  $finish = '","userType":"external","entrypoint":"cli","cwd":"C:\\work\\demo","version":"2.1.0","gitBranch":"main"}'
  $others = @(foreach ($repeat in 1, 12, 43, 43, 12, 43, 43, 55, 12, 43, 43, 88, 43) {
    $open + '"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_0","content":"' + ($unit * $repeat) + '"}]},' + $close })
  # Not a reply, but it looks like one.
  $others += $open + '"type":"user","toolUseResult":{"type":"assistant","usage":{"output_tokens":999999}},' + $close
  $long = $open + '"type":"user","message":{"role":"user","content":[{"type":"image","source":{"type":"base64","data":"' + ('iVBORw0K' * 55000) + '"}}]},' + $close
  $compact = $open + '"type":"system","subtype":"compact_boundary","content":"Conversation compacted",' + $close
  $thinking = '{"type":"thinking","thinking":"' + ($unit * 24) + '","signature":"' + ('QUJD' * 100) + '"}'
  $call = '{"type":"tool_use","id":"toolu_0","name":"Read","input":{"file_path":"C:\\work\\a' + [char]0xF1 + 'o.txt","usage":{"output_tokens":999999},"text":"' + ($unit * 28) + '"}}'

  $list = New-Object Collections.ArrayList; $start = [datetime]'2026-01-01'
  $path = "$folder\$key.jsonl"; $limit = $megabytes * 1MB - 20KB
  $writer = New-Object IO.StreamWriter($path, $false, (New-Object Text.UTF8Encoding($false)), 1MB)
  $writer.NewLine = "`n"
  try {
    $writer.WriteLine('{"type":"mode","mode":"normal"}')
    for ($n = 0; ; $n++) {
      $writer.Flush()
      $position = $writer.BaseStream.Position
      if ($position -ge $limit) { break }
      $time = $start.AddSeconds($n).ToString('s') + '.000Z'
      $model = if ($n % 5) { 'claude-made-up-1' } else { 'claude-made-up-2' }
      $counts = [long[]]@((100 + $n), 3, (50000 + $n), 700) # Output, input, cache read, cache creation.
      $null = $list.Add(@{ offset = $position; time = $time; model = $model; counts = $counts })
      $before = $open + '"message":{"model":"' + $model + '","id":"msg_' + $n + '","type":"message","role":"assistant","content":['
      $usage = '],"stop_reason":null,"usage":{"input_tokens":3,"cache_creation_input_tokens":700,"cache_read_input_tokens":' + $counts[2] + ',"output_tokens":'
      $after = ',"service_tier":"standard"}},"requestId":"req_0","type":"assistant",' + $close + $time + '","effort":"high' + $finish
      $writer.WriteLine($before + $thinking + $usage + '1' + $after) # Each block has its own line, and only the last has the count.
      $writer.WriteLine($before + $call + $usage + $counts[0] + $after)
      if ($n -eq 3) { $writer.WriteLine($compact + $time + $finish) }
      if ($longEvery -and $n % $longEvery -eq 0) { $writer.WriteLine($long + $time + $finish) }
      foreach ($other in $others) { $writer.WriteLine($other + $time + $finish) }
    }
    if ($compacted) { $writer.WriteLine($compact + $time + $finish) }
    $writer.Write('{"parentUuid":"0","message":{"model":"claude-made') # Still being written.
  } finally { $writer.Dispose() }
  $made[$key] = @{ path = $path; size = (New-Object IO.FileInfo($path)).Length; messages = $list; compacted = [bool]$compacted }
}
# What a reader must find from a message on.
function Expected($file, $from) {
  $sums = @{}; $last = $file.messages[$file.messages.Count - 1]
  for ($n = $from; $n -lt $file.messages.Count; $n++) {
    $message = $file.messages[$n]
    if (-not $sums[$message.model]) { $sums[$message.model] = [long[]]@(0, 0, 0, 0) }
    for ($i = 0; $i -lt 4; $i++) { $sums[$message.model][$i] += $message.counts[$i] }
  }
  $context = if ($file.compacted) { '' } else { ($last.counts | Measure-Object -Sum).Sum }
  (@($file.messages[$from].time, $last.time, 'Read', ('a' + [char]0xF1 + 'o.txt'), $last.model, 'high', $context, [int]$file.compacted) -join '|') + "`n" +
    (($sums.Keys | Sort-Object | ForEach-Object { "$_ $($sums[$_] -join ' ')" }) -join '|')
}
function IsRight($out, $expected) { (($out -split "`n" | Select-Object -Skip 3) -join "`n") -ceq $expected }
# The message where the last $bytes start.
function TailStart($file, $bytes) {
  $n = $file.messages.Count - 1
  while ($n -gt 0 -and $file.size - $file.messages[$n].offset -lt $bytes) { $n-- }
  $n
}
# Starts reader.ps1 5 times, and shows every time, whether the result was right, and where the time went.
function Say-Runs($title, $arguments, $expected) {
  if (IsLate 145) { Say $title 'skipped: out of time'; return }
  $runs = @(1..5 | ForEach-Object { Start-Script 'reader.ps1' ($arguments + '-child') })
  $right = -not ($runs | Where-Object { $_.Code -ne 0 -or ($expected -and -not (IsRight $_.Out $expected)) })
  $later = @($runs | Select-Object -Skip 1)
  Say "$title (ms)" "$($runs.Ms -join ', ')   typical $(Median $later.Ms)   right: $(YesNo $right)"
  if (-not $right) { return }
  $parts = @($later | ForEach-Object { $own = [int[]](($_.Out -split "`n")[0] -split ','); , (@($_.Ms - ($own | Measure-Object -Sum).Sum) + $own) })
  $medians = 0..5 | ForEach-Object { $i = $_; Median ($parts | ForEach-Object { $_[$i] }) }
  Say '  start-up, JSON library, list, small files, parents, transcript' ($medians -join ', ')
}

try {
  $null = [IO.Directory]::CreateDirectory($folder)

  Section 'This PC' {
    Say 'Windows' ([Environment]::OSVersion.Version)
    Say 'PowerShell (5.1 is needed)' $PSVersionTable.PSVersion
    Say 'Language mode (FullLanguage is needed)' $ExecutionContext.SessionState.LanguageMode
    Say '64-bit, and processors' "$(YesNo ([Environment]::Is64BitProcess)), $([Environment]::ProcessorCount)"
    try { $guard = YesNo (Get-MpComputerStatus).RealTimeProtectionEnabled } catch { $guard = 'unknown' }
    Say 'Windows Security checks files as they are opened' $guard
  }

  Section 'A script file made on this PC, with RemoteSigned' {
    [IO.File]::WriteAllText("$folder\small.ps1", 'exit 7')
    $runs = @(1..5 | ForEach-Object { Start-Script 'small.ps1' @() })
    Say 'It runs' (YesNo (-not ($runs | Where-Object { $_.Code -ne 7 })))
    Say '5 runs of an empty script: the first is new to Windows (ms)' ($runs.Ms -join ', ')
    [IO.File]::WriteAllText("$folder\reader.ps1", $reader.ToString())
  }

  Section 'Made-up transcripts' {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    New-Transcript '1 MB' 1 0 -compacted
    New-Transcript '20 MB' 20 2
    New-Transcript '20 MB, many replies' 20 0
    New-Transcript '75 MB' 75 9
    foreach ($key in $made.Keys | Sort-Object) { Say $key ('{0:N1} MB, {1} replies' -f ($made[$key].size / 1MB), $made[$key].messages.Count) }
    $null = [IO.Directory]::CreateDirectory("$folder\agents")
    foreach ($n in 1..300) {
      [IO.File]::WriteAllText("$folder\agents\agent-$n.meta.json", '{"agentType":"made-up","description":"' + ('A made-up task. ' * 13) + '","toolUseId":"toolu_0","spawnDepth":1}')
      [IO.File]::WriteAllText("$folder\agents\agent-$n.jsonl", "{}`n")
    }
    Say 'Time to make them (ms)' $clock.ElapsedMilliseconds
  }

  Section 'Reading bytes only: the first time is new to Windows Security' {
    foreach ($key in '20 MB', '75 MB') {
      $buffer = New-Object byte[] 1MB
      $runs = foreach ($n in 1..3) {
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $stream = [IO.File]::OpenRead($made[$key].path)
        try { while ($stream.Read($buffer, 0, $buffer.Length)) { } } finally { $stream.Dispose() }
        $clock.ElapsedMilliseconds
      }
      Say "$key, 3 times (ms)" ($runs -join ', ')
    }
  }

  Section 'Reading everything, 3 times, without start-up' {
    foreach ($key in '1 MB', '20 MB', '20 MB, many replies', '75 MB') {
      $expected = Expected $made[$key] 0
      foreach ($way in 'lines', 'split', 'regex', 'blocks') {
        if ($key -eq '75 MB' -and ((IsLate 75) -or $speeds["20 MB, many replies $way"] -gt 3000)) { Say "$key, $way" 'skipped: too slow'; continue }
        $speeds["$key $way"] = [int]::MaxValue
        try { $outs = @(1..3 | ForEach-Object { & $reader $way $made[$key].path 0 }) } catch { Say "$key, $way failed with" $_.Exception.GetBaseException().GetType().Name; continue }
        $ms = @($outs | ForEach-Object { [int](($_ -split "`n")[0] -split ',')[4] })
        $right = -not ($outs | Where-Object { -not (IsRight $_ $expected) })
        Say "$key, $way (ms)" "$($ms -join ', ')   right: $(YesNo $right)"
        if ($right) { $speeds["$key $way"] = Median $ms }
      }
    }
    $script:best = 'lines', 'split', 'regex', 'blocks' | Sort-Object { $speeds["20 MB $_"] + $speeds["20 MB, many replies $_"] } | Select-Object -First 1
    Say 'Best way at 20 MB, used from here on' $script:best
  }

  Section 'Finding the parent processes, 5 whole runs' {
    foreach ($way in 'cim', 'wmi') { Say-Runs "With $way" @('-parents', $way) "" }
  }

  Section 'Whole runs, 5 times: start-up, 300 agents and one transcript' {
    $file = $made['20 MB, many replies']; $agents = @('-agents', "$folder\agents")
    foreach ($bytes in 50KB, 1MB) {
      $from = TailStart $file $bytes; $offset = $file.messages[$from].offset
      Say-Runs ('Only the last {0:N0} KB of 20 MB' -f (($file.size - $offset) / 1KB)) (@('-way', $best, '-path', $file.path, '-offset', $offset) + $agents) (Expected $file $from)
    }
    foreach ($key in '1 MB', '20 MB', '20 MB, many replies', '75 MB') {
      Say-Runs "Everything, $key" (@('-way', $best, '-path', $made[$key].path) + $agents) (Expected $made[$key] 0)
    }
  }
} catch {
  Say 'Stopped with' $_.Exception.GetBaseException().GetType().Name
} finally {
  # Only .NET calls until the folder is gone: after Ctrl+C, PowerShell's own commands may not run.
  for ($try = 0; $try -lt 20 -and [IO.Directory]::Exists($folder); $try++) {
    try { [IO.Directory]::Delete($folder, $true) } catch { [Threading.Thread]::Sleep(250) }
  }
  [Console]::WriteLine()
  if ([IO.Directory]::Exists($folder)) { [Console]::WriteLine("Please delete the folder $name in %TEMP%: something is still using it.") }
  else { [Console]::WriteLine('The made-up files are deleted. Total time: {0:N0} s', $total.Elapsed.TotalSeconds) }
}
