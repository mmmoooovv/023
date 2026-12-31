param(
  [Parameter(Mandatory = $true)][string]$Mode,
  [int]$Port = 0,
  [string]$StatePath = ""
)

# Point the OS at the panel's own kernel, and — just as important — put it back.
# The previous values are stored before the first write, so Apply is idempotent
# and Clear restores whatever the machine had (possibly Clash Verge's setting).

$ErrorActionPreference = 'Stop'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'

function Read-Proxy {
  $item = Get-ItemProperty -Path $key
  [ordered]@{
    enable   = [int]$item.ProxyEnable
    server   = [string]$item.ProxyServer
    override = [string]$item.ProxyOverride
  }
}

function Notify-Change {
  $signature = @'
using System;
using System.Runtime.InteropServices;
public class WinInet {
  [DllImport("wininet.dll", SetLastError = true, CharSet = CharSet.Auto)]
  public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);
}
'@
  if (-not ('WinInet' -as [type])) {
    Add-Type -TypeDefinition $signature
  }
  # 39 = INTERNET_OPTION_SETTINGS_CHANGED, 37 = INTERNET_OPTION_REFRESH
  [void][WinInet]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0)
  [void][WinInet]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0)
}

function Write-Json($value) {
  $value | ConvertTo-Json -Compress
}

switch ($Mode) {
  'status' {
    $current = Read-Proxy
    $ours = $false
    $saved = $null
    if ($StatePath -and (Test-Path -LiteralPath $StatePath)) {
      try {
        $saved = Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json
        $ours = [bool]$saved.ours
      } catch { }
    }
    Write-Json ([ordered]@{
      supported = $true
      enabled   = ($current.enable -eq 1)
      server    = $current.server
      override  = $current.override
      ours      = $ours
      saved     = $saved
    })
    break
  }

  'apply' {
    if ($Port -le 0) { throw 'apply 需要 -Port' }
    $current = Read-Proxy
    $previous = $null
    if ($StatePath -and (Test-Path -LiteralPath $StatePath)) {
      try { $previous = Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json } catch { }
    }
    if (-not $previous) {
      $snapshot = [ordered]@{
        enable   = $current.enable
        server   = $current.server
        override = $current.override
        ours     = $true
      }
      if ($StatePath) {
        $snapshot | ConvertTo-Json -Compress | Set-Content -LiteralPath $StatePath -Encoding UTF8
      }
    }
    $bypass = '<local>;127.*;10.*;172.16.*-172.31.*;192.168.*;localhost'
    Set-ItemProperty -Path $key -Name ProxyEnable -Value 1
    Set-ItemProperty -Path $key -Name ProxyServer -Value "127.0.0.1:$Port"
    Set-ItemProperty -Path $key -Name ProxyOverride -Value $bypass
    Notify-Change
    Write-Json ([ordered]@{ ok = $true; port = $Port; bypass = $bypass })
    break
  }

  'clear' {
    $saved = $null
    if ($StatePath -and (Test-Path -LiteralPath $StatePath)) {
      try { $saved = Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json } catch { }
    }
    if (-not $saved) {
      Write-Json ([ordered]@{ ok = $true; changed = $false; note = '没有本插件写入的记录，保持现状' })
      break
    }
    Set-ItemProperty -Path $key -Name ProxyEnable -Value ([int]$saved.enable)
    if ($saved.server) {
      Set-ItemProperty -Path $key -Name ProxyServer -Value ([string]$saved.server)
    } else {
      Remove-ItemProperty -Path $key -Name ProxyServer -ErrorAction SilentlyContinue
    }
    if ($saved.override) {
      Set-ItemProperty -Path $key -Name ProxyOverride -Value ([string]$saved.override)
    } else {
      Remove-ItemProperty -Path $key -Name ProxyOverride -ErrorAction SilentlyContinue
    }
    Notify-Change
    if ($StatePath) { Remove-Item -LiteralPath $StatePath -Force -ErrorAction SilentlyContinue }
    Write-Json ([ordered]@{ ok = $true; changed = $true; restored = $saved })
    break
  }

  default { throw "未知模式：$Mode" }
}
