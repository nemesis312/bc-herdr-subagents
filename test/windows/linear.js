// Temporary: whether the time to read one line as JSON grows no faster than the line.
import { execFileSync } from "node:child_process";
import { POWERSHELL } from "../../mods/subagents/reader-windows.js";
const code = `$null = [Reflection.Assembly]::Load('System.Web.Extensions, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35')
$json = [Web.Script.Serialization.JavaScriptSerializer]::new(); $json.MaxJsonLength = [int]::MaxValue
foreach ($n in 1000, 125000, 250000, 500000, 1000000, 1900000) {
  $text = '{"data":[' + ('1,' * $n) + '1]}'; $best = 1e9
  for ($i = 0; $i -lt 7; $i++) { $clock = [Diagnostics.Stopwatch]::StartNew(); $null = $json.DeserializeObject($text); $best = [Math]::Min($best, $clock.ElapsedMilliseconds) }
  "DIAG $n numbers: $best ms"
}`;
console.log(execFileSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", code], { encoding: "utf8" }));
