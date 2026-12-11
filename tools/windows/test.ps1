# Checks the launcher on Windows without connecting anywhere.
$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'ITWEB-Tools.ps1'
function Assert([bool]$Condition, [string]$Message) { if (-not $Condition) { throw "FAILED: $Message" } }

$errors = $null
[System.Management.Automation.Language.Parser]::ParseFile($script, [ref]$null, [ref]$errors) | Out-Null
Assert ($errors.Count -eq 0) "parse errors: $($errors -join '; ')"

$out = & $script -User admin1 -Server server.example -SiteUrl https://site.example -DryRun
$ssh = $out[0]
foreach ($forward in '18000:127.0.0.1:18569', '18100:127.0.0.1:18100', '9090:127.0.0.1:9090', '3200:127.0.0.1:3200', '3201:127.0.0.1:3201') {
    Assert ($ssh.Contains("-L 127.0.0.1:$forward")) "missing forward $forward"
}
Assert ($ssh.EndsWith('admin1@server.example')) 'wrong destination'
Assert ($ssh -notmatch 'StrictHostKeyChecking|UserKnownHostsFile|sshpass') 'host key checking must stay on'
Assert (($out -join "`n").Contains('https://site.example/dashboard/infrastructure')) 'site URL not used'

foreach ($bad in @{ User = 'a b'; Server = 'h' }, @{ User = 'a'; Server = '-oProxyCommand=x' }, @{ User = 'a'; Server = 'h;calc' }) {
    $rejected = $false
    try { & $script @bad -DryRun | Out-Null } catch { $rejected = $true }
    Assert $rejected "accepted unsafe input $($bad | Out-String)"
}
Write-Output 'launcher checks passed'
