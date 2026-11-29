param(
    [Parameter(Mandatory)][string]$Identity,
    [Parameter(Mandatory)][string]$VisionDir,
    [string]$PiHost = 'rpi4'
)

$ErrorActionPreference = 'Stop'
$runtimeDir = Split-Path -Parent $Identity
$visionDir = [IO.Path]::GetFullPath($VisionDir)
$modelExe = Join-Path $visionDir 'llama\llama-server.exe'
$model = Join-Path $visionDir 'Qwen3VL-4B-Instruct-Q4_K_M.gguf'
$projection = Join-Path $visionDir 'mmproj-Qwen3VL-4B-Instruct-Q8_0.gguf'
$ssh = Join-Path $env:WINDIR 'System32\OpenSSH\ssh.exe'
$stateLog = Join-Path $runtimeDir 'qwen-link.log'

function Write-LinkStatus([string]$Message) {
    if ((Test-Path -LiteralPath $stateLog) -and (Get-Item -LiteralPath $stateLog).Length -gt 65536) {
        Move-Item -LiteralPath $stateLog -Destination "$stateLog.previous" -Force
    }
    Add-Content -LiteralPath $stateLog -Value ('{0} {1}' -f (Get-Date -Format s), $Message)
}

foreach ($file in $Identity, $ssh, $modelExe, $model, $projection) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Desk Mate link requires $file" }
}

$modelProcess = $null
$tunnel = $null
$nextModelStart = [DateTime]::MinValue
try {
    while ($true) {
        if (!$modelProcess -or $modelProcess.HasExited) {
            if ([DateTime]::UtcNow -ge $nextModelStart) {
                $nextModelStart = [DateTime]::UtcNow.AddSeconds(15)
                $listener = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
                    Where-Object { $_.Port -eq 8787 }
                if (!$listener) {
                    $modelArgs = @('--host', '127.0.0.1', '--port', '8787', '--alias', 'qwen-camera',
                        '-m', ('"{0}"' -f $model), '--mmproj', ('"{0}"' -f $projection), '-ngl', '0', '-c', '4096', '-np', '1')
                    $modelProcess = Start-Process -FilePath $modelExe -ArgumentList $modelArgs -WorkingDirectory $visionDir `
                        -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtimeDir 'model-out.log') `
                        -RedirectStandardError (Join-Path $runtimeDir 'model-err.log')
                    Write-LinkStatus "Started Windows Qwen PID $($modelProcess.Id)."
                }
            }
        }

        if (!$tunnel -or $tunnel.HasExited) {
            $sshArgs = @('-n', '-N', '-T', '-i', ('"{0}"' -f $Identity), '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
                '-o', 'StrictHostKeyChecking=yes', '-o', 'ServerAliveInterval=10', '-o', 'ServerAliveCountMax=3',
                '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=5', '-R', '127.0.0.1:8787:127.0.0.1:8787', $PiHost)
            $tunnel = Start-Process -FilePath $ssh -ArgumentList $sshArgs -WindowStyle Hidden -PassThru `
                -RedirectStandardOutput (Join-Path $runtimeDir 'ssh-out.log') -RedirectStandardError (Join-Path $runtimeDir 'ssh-err.log')
            Write-LinkStatus "Opened tunnel process PID $($tunnel.Id)."
        }

        Start-Sleep -Seconds 5
    }
} finally {
    if ($tunnel -and !$tunnel.HasExited) { Stop-Process -InputObject $tunnel }
}
