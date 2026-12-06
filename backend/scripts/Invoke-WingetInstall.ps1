# Invoke-WingetInstall.ps1
# Installerer en winget-pakke på én eller flere klienter via WinRM
# Returnerer JSON med status per maskin

param(
    [Parameter(Mandatory)]
    [string]$PackageId,

    [Parameter(Mandatory)]
    [string[]]$ComputerNames,

    [string]$Version       = "",
    [switch]$Silent,
    [switch]$AllUsers,
    [System.Management.Automation.PSCredential]$Credential
)

$scriptBlock = {
    param($pkgId, $version, $silent, $allUsers)

    $result = @{
        ComputerName = $env:COMPUTERNAME
        PackageId    = $pkgId
        Status       = "Unknown"
        ExitCode     = $null
        Output       = ""
        Error        = $null
        Timestamp    = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
    }

    try {
        # Finn winget.exe (foretrekk faktisk binærfil i Program Files\WindowsApps fremfor AppExecutionAlias)
        $wingetExe = $null
        $sysWinget = Get-ChildItem "$env:ProgramFiles\WindowsApps\Microsoft.DesktopAppInstaller_*_x64__8wekyb3d8bbwe\winget.exe" -ErrorAction SilentlyContinue |
            Sort-Object FullName | Select-Object -Last 1
        if ($sysWinget) {
            $wingetExe = $sysWinget.FullName
        } else {
            $wingetCmd = Get-Command winget -ErrorAction SilentlyContinue
            if ($wingetCmd) {
                $wingetExe = $wingetCmd.Source
            } else {
                $wingetItem = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WindowsApps\winget.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
                if ($wingetItem) { $wingetExe = $wingetItem.FullName }
            }
        }

        if (-not $wingetExe) {
            $result.Status = "Error"
            $result.Error  = "Winget er ikke installert eller tilgjengelig på denne maskinen."
            return $result
        }

        # Bygg argumentliste (unngå PowerShells innebygde $args-variabel)
        $wingetCliArgs = @("install", "--id", $pkgId, "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity", "--authentication-mode", "silent")
        if ($version)  { $wingetCliArgs += @("--version", $version) }
        if ($silent)   { $wingetCliArgs += "--silent" }
        if ($allUsers) { $wingetCliArgs += "--scope", "machine" }

        $exitCode = $null
        $outText  = ""

        try {
            $rawOut = & $wingetExe @wingetCliArgs 2>&1
            $exitCode = $LASTEXITCODE
            $outText  = if ($null -ne $rawOut) { [string]::Join("`n", ($rawOut | ForEach-Object { "$_" })).Trim() } else { "" }
        } catch {
            $errMsg = $_.Exception.Message
            if ($errMsg -match "Ingen tilgang|Access is denied|cannot be run") {
                # WinRM-sesjoner kan nekte direkte kjøring av WindowsApps-binærfiler; kjør via midlertidig Scheduled Task som SYSTEM
                $taskName = "DomainAdmin_Winget_$pid"
                $workDir  = "$env:SystemRoot\Temp"
                $psFile   = "$workDir\da_winget_$pid.ps1"
                $logFile  = "$workDir\da_winget_$pid.log"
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
                    while ((Get-ScheduledTask -TaskName $taskName).State -eq 'Running' -and $waited -lt 300) {
                        Start-Sleep -Seconds 2
                        $waited += 2
                    }
                    $info = Get-ScheduledTaskInfo -TaskName $taskName
                    $exitCode = $info.LastTaskResult
                    if (Test-Path $logFile) {
                        $rawLog = Get-Content $logFile -Raw -ErrorAction SilentlyContinue
                        if ($null -ne $rawLog) { $outText = "$rawLog".Trim() }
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
        $result.Output   = $outText

        switch ($exitCode) {
            0       { $result.Status = "Installed" }
            -1978335189 { $result.Status = "AlreadyInstalled"; $result.Output = "Pakken er allerede installert." }
            default {
                if ($result.Output -match "already installed|allerede installert") {
                    $result.Status = "AlreadyInstalled"
                } else {
                    $result.Status = "Failed"
                    $result.Error  = "Exit code: $exitCode. $($result.Output)"
                }
            }
        }
    } catch {
        $result.Status = "Error"
        $lineInfo = if ($_.InvocationInfo) { " (linje $($_.InvocationInfo.ScriptLineNumber))" } else { "" }
        $result.Error  = "$($_.Exception.Message)$lineInfo"
    }

    return $result
}

$allResults = @()

foreach ($computer in $ComputerNames) {
    $invokeParams = @{
        ComputerName = $computer
        ScriptBlock  = $scriptBlock
        ArgumentList = @($PackageId, $Version, $Silent.IsPresent, $AllUsers.IsPresent)
        ErrorAction  = "Stop"
    }
    if ($Credential) { $invokeParams.Credential = $Credential }

    try {
        $r = Invoke-Command @invokeParams
        $allResults += $r
    } catch {
        $allResults += [PSCustomObject]@{
            ComputerName = $computer
            PackageId    = $PackageId
            Status       = "Unreachable"
            ExitCode     = $null
            Output       = ""
            Error        = $_.Exception.Message
            Timestamp    = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
        }
    }
}

$allResults | ConvertTo-Json -Depth 5
