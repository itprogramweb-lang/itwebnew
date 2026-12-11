# ตัวเปิดเครื่องมือผู้ดูแลเว็บไซต์ IT RMUTT สำหรับ Windows (เครื่อง HP)
# ใช้ OpenSSH ที่มากับ Windows ไม่เก็บรหัสผ่าน และไม่ปิดการตรวจ host key
# วิธีใช้:  powershell -ExecutionPolicy Bypass -File .\ITWEB-Tools.ps1 -User <ชื่อผู้ใช้ SSH> -Server <ที่อยู่เซิร์ฟเวอร์> -SiteUrl <URL เว็บ>
# ที่อยู่เซิร์ฟเวอร์ภายในขอจากผู้ดูแลระบบ ไม่เก็บไว้ในไฟล์นี้
# -DryRun แสดงคำสั่งที่จะรันโดยไม่เชื่อมต่อ
param(
    [Parameter(Mandatory = $true)][ValidatePattern('^[a-z_][a-z0-9_-]{0,31}$')][string]$User,
    [Parameter(Mandatory = $true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$')][string]$Server,
    [ValidatePattern('^https://[A-Za-z0-9.-]+(:\d+)?$')][string]$SiteUrl = 'https://it.rmutt.ac.th',
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
# local port -> remote loopback port
$Forwards = [ordered]@{ '18000' = 18569; '18100' = 18100; '9090' = 9090; '3200' = 3200; '3201' = 3201 }
$script:Tunnel = $null

function Test-LocalPort([int]$Port) {
    [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
}

function Get-TunnelArguments {
    $sshArgs = @('-N', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30')
    foreach ($f in $Forwards.GetEnumerator()) { $sshArgs += @('-L', "127.0.0.1:$($f.Key):127.0.0.1:$($f.Value)") }
    return $sshArgs + "$User@$Server"
}

function Start-Tunnel {
    if ($script:Tunnel -and -not $script:Tunnel.HasExited) { Write-Host 'Tunnel เปิดอยู่แล้ว'; return $true }
    $busy = @($Forwards.Keys | Where-Object { Test-LocalPort $_ })
    if ($busy.Count) {
        Write-Warning "พอร์ต $($busy -join ', ') ถูกใช้อยู่ (อาจมี tunnel เดิมเปิดค้าง) ปิดโปรแกรมนั้นก่อน ระบบจะไม่ใช้พอร์ตของโปรแกรมที่ไม่รู้จัก"
        return $false
    }
    $sshArgs = Get-TunnelArguments
    Write-Host 'หน้าต่างใหม่จะถามรหัสผ่าน SSH (ครั้งแรกให้ตรวจ fingerprint ของเซิร์ฟเวอร์ก่อนตอบ yes)'
    $script:Tunnel = Start-Process -FilePath 'ssh.exe' -ArgumentList $sshArgs -PassThru
    for ($i = 0; $i -lt 90; $i++) {
        if ($script:Tunnel.HasExited) { Write-Warning 'เชื่อมต่อไม่สำเร็จ'; return $false }
        if (Test-LocalPort 18000) { Write-Host 'Tunnel พร้อมใช้งาน'; return $true }
        Start-Sleep -Seconds 1
    }
    Write-Warning 'ยังไม่พร้อมภายใน 90 วินาที'
    return $false
}

$Menu = [ordered]@{
    '1' = @('Supabase Studio', 'http://127.0.0.1:18000/', $true)
    '2' = @('Operations Center', 'http://127.0.0.1:18100/', $true)
    '3' = @('Cockpit', 'https://localhost:9090/', $true)
    '4' = @('GitHub repository', 'https://github.com/itprogramweb-lang/itwebnew', $false)
    '5' = @('เว็บไซต์ production', "$SiteUrl/", $false)
    '6' = @('หลังบ้าน: ศูนย์ควบคุมเซิร์ฟเวอร์', "$SiteUrl/dashboard/infrastructure", $false)
    '7' = @('Preview บนเซิร์ฟเวอร์ (ต้องสั่ง npm run preview ไว้)', 'http://127.0.0.1:3200/login', $true)
}

if ($DryRun) {
    Write-Output ('ssh ' + ((Get-TunnelArguments) -join ' '))
    foreach ($k in $Menu.Keys) { Write-Output "$k $($Menu[$k][1])" }
    return
}

try {
    while ($true) {
        Write-Host "`n=== IT RMUTT Tools ==="
        foreach ($k in $Menu.Keys) { Write-Host "  $k) $($Menu[$k][0])" }
        Write-Host '  0) ออก (ปิด tunnel ที่สคริปต์นี้เปิด)'
        $choice = Read-Host 'เลือก'
        if ($choice -eq '0') { break }
        if (-not $Menu.Contains($choice)) { continue }
        if ($Menu[$choice][2] -and -not (Start-Tunnel)) { continue }
        Start-Process $Menu[$choice][1]
    }
}
finally {
    if ($script:Tunnel -and -not $script:Tunnel.HasExited) { Stop-Process -Id $script:Tunnel.Id }
}
