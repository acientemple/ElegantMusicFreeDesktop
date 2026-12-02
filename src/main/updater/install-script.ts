/**
 * Windows 原地更新用的 PowerShell 脚本。
 *
 * 以字符串形式内联而不是单独放 .ps1 文件：打包后资源定位不可靠，
 * 而且这个脚本只在 Windows 更新安装时用一次。
 *
 * 用系统自带的 powershell.exe 而不是应用自己，是因为运行中的
 * MusicFree.exe 被 Windows 锁定，无法被替换 —— helper 必须是别的可执行文件。
 *
 * 提权：安装版默认装在 C:\Program Files，普通令牌写不进去。
 * helper 发现目标目录不可写时，用 -Verb RunAs 以管理员身份重跑自己一次。
 */
export const installScript = `
param(
    [Parameter(Mandatory=$true)][int]$AppPid,
    [Parameter(Mandatory=$true)][string]$Target,
    [Parameter(Mandatory=$true)][string]$Staging,
    [Parameter(Mandatory=$true)][string]$Log,
    [Parameter(Mandatory=$true)][string]$Result,
    [int]$Elevate = 0,
    [string]$Cleanup = ""
)

$ErrorActionPreference = "Continue"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"

function Write-Log([string]$msg) {
    $line = "[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg
    try { Add-Content -LiteralPath $Log -Value $line -Encoding UTF8 } catch { }
}

function Write-Result([string]$msg) {
    try { Set-Content -LiteralPath $Result -Value $msg -Encoding UTF8 } catch { }
}

function Fail([string]$reason, [int]$code) {
    Write-Log ("FATAL: " + $reason)
    Write-Result ("failed: " + $reason)
    exit $code
}

function Test-Admin {
    try {
        $id = [Security.Principal.WindowsIdentity]::GetCurrent()
        $pr = New-Object Security.Principal.WindowsPrincipal($id)
        return $pr.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch {
        return $false
    }
}

function Quote-Arg([string]$v) {
    if ($v -match '[\\s"]') {
        return '"' + ($v -replace '"', '\\"') + '"'
    }
    return $v
}

Write-Log ("installer started, target=" + $Target + " elevate=" + $Elevate)

# 0. 提权重跑：普通令牌写不进 Program Files
if ($Elevate -eq 1 -and -not (Test-Admin)) {
    $parts = @(
        "-NoProfile", "-ExecutionPolicy", "Bypass",
        "-File", $PSCommandPath,
        "-AppPid", "$AppPid",
        "-Target", $Target,
        "-Staging", $Staging,
        "-Log", $Log,
        "-Result", $Result,
        "-Elevate", "0"
    )
    if ($Cleanup -ne "") { $parts += @("-Cleanup", $Cleanup) }
    $argString = ($parts | ForEach-Object { Quote-Arg $_ }) -join " "
    try {
        Start-Process -FilePath "powershell.exe" -Verb RunAs -ArgumentList $argString -WindowStyle Hidden
        Write-Log "elevated helper launched"
        exit 0
    } catch {
        Fail ("elevation failed: " + $_.Exception.Message) 4
    }
}
if ($Elevate -eq 1) {
    Write-Log "running with administrator token"
}

# 1. 等待主进程及其子进程退出（它们锁着 exe 和已加载的 dll）
# 只等主进程 PID 不够：渲染进程也会短暂占着 resources/app 下的文件。
function Get-AppProcesses {
    $found = @()
    try {
        $found = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
            try {
                $_.Path -and $_.Path.StartsWith($Target, [StringComparison]::OrdinalIgnoreCase)
            } catch {
                $false
            }
        })
    } catch { }
    return $found
}

$deadline = (Get-Date).AddSeconds(120)
while ((Get-Date) -lt $deadline) {
    if ((Get-AppProcesses).Count -eq 0) { break }
    Start-Sleep -Milliseconds 500
}
if ((Get-AppProcesses).Count -gt 0) {
    Fail ("app still running after 120s") 2
}
Write-Log "app process exited"
Start-Sleep -Seconds 3

# 2. 旧的 app / res 改名保留（回滚点），不直接删
$resourcesDir = Join-Path $Target "resources"
$backups = @()
foreach ($name in @("app", "res")) {
    $src = Join-Path $resourcesDir $name
    if (Test-Path -LiteralPath $src) {
        $bak = $src + ".bak-" + $stamp
        try {
            Rename-Item -LiteralPath $src -NewName (Split-Path -Leaf $bak) -Force
            $backups += ,@($src, $bak)
            Write-Log ("renamed " + $src + " -> " + $bak)
        } catch {
            Write-Log ("WARN: cannot rename " + $src + " : " + $_.Exception.Message)
        }
    }
}

# 3. 拷入新版本（robocopy 退出码 0-7 都算成功，>=8 才是失败）
# robocopy 没有 /H 参数，带上会直接报 Invalid Parameter 并以 16 退出；
# 隐藏/系统属性文件 robocopy 本来就会复制，无需显式指定。
# 用 /E 而不是 /MIR：/MIR 会删掉目标目录里多出来的东西，
# 便携版的 portable/ 目录（存着用户数据）必须活下来。
$output = & robocopy $Staging $Target /E /IS /R:3 /W:2 /NFL /NDL /NJH /NJS /NP 2>&1
$code = $LASTEXITCODE
foreach ($line in $output) { Write-Log ("robocopy: " + $line) }
Write-Log ("robocopy exit code " + $code)
if ($code -ge 8) {
    foreach ($b in $backups) {
        if (Test-Path -LiteralPath $b[1]) {
            if (Test-Path -LiteralPath $b[0]) {
                Remove-Item -LiteralPath $b[0] -Recurse -Force -ErrorAction SilentlyContinue
            }
            Rename-Item -LiteralPath $b[1] -NewName (Split-Path -Leaf $b[0]) -Force -ErrorAction SilentlyContinue
            Write-Log ("rolled back " + $b[0])
        }
    }
    Fail ("robocopy failed with code " + $code) 3
}

# 4. 清理更早的回滚点（每个 67MB，留着会一直涨）
foreach ($name in @("app", "res")) {
    $keep = $name + ".bak-" + $stamp
    Get-ChildItem -LiteralPath $resourcesDir -Directory -Filter ($name + ".bak-*") -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -ne $keep } |
        ForEach-Object {
            Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
            Write-Log ("removed stale backup " + $_.FullName)
        }
}

# 5. 清理暂存目录（只清 extract 子目录，工作目录里还有本脚本自身）
if ($Cleanup -ne "") {
    $extractDir = Join-Path $Cleanup "extract"
    try {
        Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue
        Write-Log ("cleaned staging " + $extractDir)
    } catch {
        Write-Log ("WARN: cannot clean staging : " + $_.Exception.Message)
    }
}

# 6. 先写结果再重启：反过来的话新进程会赶在结果落盘前启动，读不到状态
Write-Log "install finished"
Write-Result "success"

$exe = Join-Path $Target "MusicFree.exe"
if (Test-Path -LiteralPath $exe) {
    Start-Sleep -Milliseconds 800
    Start-Process -FilePath $exe -WorkingDirectory $Target
    Write-Log ("relaunched " + $exe)
} else {
    Write-Log ("WARN: " + $exe + " not found, skip relaunch")
}

exit 0
`;
