# Invoke-WingetUpgrade.ps1
# Oppdaterer en eller alle pakker på klienter via WinRM

param(
    [string[]]$ComputerNames,
    [string]$PackageId = "",   # Tom = oppdater alle
    [switch]$All,
    [System.Management.Automation.PSCredential]$Credential
)

$scriptBlock = {
    param($pkgId, $upgradeAll)

    $result = @{
        ComputerName  = $env:COMPUTERNAME
        PackageId     = if ($pkgId) { $pkgId } else { "__ALL__" }
        Status        = "Unknown"
        ExitCode      = $null
        UpdatedCount  = 0
        Output        = ""
        Error         = $null
        Timestamp     = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
    }

    try {
        $wingetExe = $null
        $sysWinget = Get-ChildItem "$env:ProgramFiles\WindowsApps\Microsoft.DesktopAppInstaller_*_x64__8wekyb3d8bbwe\winget.exe" -ErrorAction SilentlyContinue |
            Sort-Object FullName | Select-Object -Last 1
        if ($sysWinget) {
            $wingetExe = $sysWinget.FullName
        } else {
            $wingetCmd = Get-Command winget -ErrorAction SilentlyContinue
            if ($wingetCmd) { $wingetExe = $wingetCmd.Source }
        }
        if (-not $wingetExe) {
            $result.Status = "Error"
            $result.Error  = "Winget er ikke installert eller tilgjengelig på denne maskinen."
            return $result
        }

        if ($upgradeAll) {
            $wingetCliArgs = @("upgrade", "--all", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity", "--authentication-mode", "silent", "--silent")
        } else {
            $wingetCliArgs = @("upgrade", "--id", $pkgId, "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity", "--authentication-mode", "silent", "--silent")
        }

        $exitCode = $null
        $combined = ""

        try {
            $rawOut = & $wingetExe @wingetCliArgs 2>&1
            $exitCode = $LASTEXITCODE
            $combined = if ($null -ne $rawOut) { [string]::Join("`n", ($rawOut | ForEach-Object { "$_" })).Trim() } else { "" }
        } catch {
            $errMsg = $_.Exception.Message
            if ($errMsg -match "Ingen tilgang|Access is denied|cannot be run") {
                $taskName = "DomainAdmin_WingetUp_$pid"
                $workDir  = "$env:SystemRoot\Temp"
                $psFile   = "$workDir\da_winget_up_$pid.ps1"
                $logFile  = "$workDir\da_winget_up_$pid.log"
                $escapedArgs = ($wingetCliArgs | ForEach-Object { "'" + ($_ -replace "'", "''") + "'" }) -join ', '
                @(
                    "`$pkg = Get-AppxPackage -AllUsers Microsoft.DesktopAppInstaller -ErrorAction SilentlyContinue | Select-Object -First 1"
                    "`$wingetDir = if (`$pkg -and `$pkg.InstallLocation) { `$pkg.InstallLocation } else { (Get-ChildItem `"$env:ProgramFiles\WindowsApps\Microsoft.DesktopAppInstaller_*_x64__8wekyb3d8bbwe`" -Directory -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1).FullName }"
                    "`$exe = if (`$wingetDir) { Join-Path `$wingetDir 'winget.exe' } else { '$($wingetExe -replace "'", "''")' }"
                    "`$depDirs = Get-ChildItem `"$env:ProgramFiles\WindowsApps`" -Directory -ErrorAction SilentlyContinue | Where-Object { `$_.Name -match '^(Microsoft\.VCLibs\.140\.00\.UWPDesktop|Microsoft\.WindowsAppRuntime\.).*_x64__' } | Select-Object -ExpandProperty FullName"
                    "`$env:PATH = ((@(`$wingetDir) + `$depDirs | Where-Object { `$_ }) -join ';') + ';' + `$env:PATH"
                    "if (`$wingetDir -and (Test-Path `$wingetDir)) { Set-Location `$wingetDir }"
                    "`$wArgs = @($escapedArgs)"
                    "& `$exe @wArgs *> '$logFile'"
                    "exit `$LASTEXITCODE"
                ) | Set-Content -Path $psFile -Encoding UTF8

                $action    = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$psFile`""
                $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
                Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Force | Out-Null
                try {
                    Start-ScheduledTask -TaskName $taskName
                    $waited = 0
                    while ((Get-ScheduledTask -TaskName $taskName).State -eq 'Running' -and $waited -lt 600) {
                        Start-Sleep -Seconds 2
                        $waited += 2
                    }
                    $info = Get-ScheduledTaskInfo -TaskName $taskName
                    $exitCode = $info.LastTaskResult
                    if (Test-Path $logFile) {
                        $rawLog = Get-Content $logFile -Raw -ErrorAction SilentlyContinue
                        if ($null -ne $rawLog) { $combined = "$rawLog".Trim() }
                    }
                } finally {
                    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
                    Remove-Item $psFile, $logFile -Force -ErrorAction SilentlyContinue
                }
            } else {
                throw
            }
        }

        $result.ExitCode = $exitCode
        $result.Output   = if ($combined.Length -gt 2000) { $combined.Substring(0, 2000) } else { $combined }

        # Tell oppdateringer
        $result.UpdatedCount = ([regex]::Matches($combined, 'Successfully installed')).Count

        $result.Status = if ($exitCode -eq 0) { "Updated" } else { "Failed" }

    } catch {
        $result.Status = "Error"
        $result.Error  = $_.Exception.Message
    }

    return $result
}

if (-not $ComputerNames) { $ComputerNames = @($env:COMPUTERNAME) }

$allResults = foreach ($computer in $ComputerNames) {
    $invokeParams = @{
        ComputerName = $computer
        ScriptBlock  = $scriptBlock
        ArgumentList = @($PackageId, $All.IsPresent)
        ErrorAction  = "Stop"
    }
    if ($Credential) { $invokeParams.Credential = $Credential }

    try {
        Invoke-Command @invokeParams
    } catch {
        [PSCustomObject]@{
            ComputerName = $computer
            PackageId    = if ($PackageId) { $PackageId } else { "__ALL__" }
            Status       = "Unreachable"
            ExitCode     = $null
            UpdatedCount = 0
            Output       = ""
            Error        = $_.Exception.Message
            Timestamp    = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
        }
    }
}

$allResults | ConvertTo-Json -Depth 5
