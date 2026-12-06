# Invoke-SoftwareUninstall.ps1
# Avinstallerer programvare på en klient via WinRM (Winget eller Registry UninstallString)
param(
    [Parameter(Mandatory)]
    [string[]]$ComputerNames,
    [string]$PackageName = "",
    [string]$PackageId = "",
    [System.Management.Automation.PSCredential]$Credential
)

$scriptBlock = {
    param($pkgName, $pkgId)
    $result = @{
        ComputerName = $env:COMPUTERNAME
        Target       = if ($pkgId) { $pkgId } else { $pkgName }
        Status       = "Failed"
        Output       = ""
        Error        = $null
        Timestamp    = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
    }

    try {
        # 1. Prøv winget hvis PackageId er oppgitt
        if ($pkgId) {
            $proc = Start-Process -FilePath "winget" `
                -ArgumentList @("uninstall", "--id", $pkgId, "--silent", "--accept-source-agreements", "--disable-interactivity") `
                -Wait -PassThru -NoNewWindow `
                -RedirectStandardOutput "$env:TEMP\wg_un_$pid.txt" `
                -RedirectStandardError  "$env:TEMP\wg_un_err_$pid.txt"
            $out = (Get-Content "$env:TEMP\wg_un_$pid.txt" -Raw -ErrorAction SilentlyContinue) +
                   (Get-Content "$env:TEMP\wg_un_err_$pid.txt" -Raw -ErrorAction SilentlyContinue)
            Remove-Item "$env:TEMP\wg_un_$pid.txt", "$env:TEMP\wg_un_err_$pid.txt" -Force -ErrorAction SilentlyContinue
            $result.Output = ($out | Out-String).Trim()
            if ($proc.ExitCode -eq 0) {
                $result.Status = "Uninstalled"
                return $result
            }
        }

        # 2. Fallback: søk i Uninstall-registeret etter DisplayName
        $searchName = if ($pkgName) { $pkgName } else { $pkgId }
        $regPaths = @(
            "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
            "HKLM:\Software\Wow6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
        )
        $app = $null
        foreach ($p in $regPaths) {
            if (Test-Path $p) {
                $app = Get-ItemProperty $p -ErrorAction SilentlyContinue |
                    Where-Object { $_.DisplayName -eq $searchName -or $_.DisplayName -like "*$searchName*" } |
                    Select-Object -First 1
                if ($app) { break }
            }
        }

        if (-not $app) {
            $result.Error = "Fant ikke programmet '$searchName' i registeret."
            return $result
        }

        $uninst = $app.QuietUninstallString
        if (-not $uninst) { $uninst = $app.UninstallString }
        if (-not $uninst) {
            $result.Error = "Ingen UninstallString funnet for $($app.DisplayName)."
            return $result
        }

        # Håndter msiexec
        if ($uninst -match 'msiexec\.exe\s*(.*)' -or $uninst -match '(\{[0-9A-Fa-f\-]+\})') {
            $guid = $matches[1]
            if ($uninst -match '(\{[0-9A-Fa-f\-]+\})') {
                $guid = $matches[1]
                $proc = Start-Process -FilePath "msiexec.exe" -ArgumentList @("/x", $guid, "/qn", "/norestart") -Wait -PassThru -NoNewWindow
                if ($proc.ExitCode -eq 0 -or $proc.ExitCode -eq 3010) {
                    $result.Status = "Uninstalled"
                    $result.Output = "Avinstallert via msiexec ($guid), exit code $($proc.ExitCode)"
                } else {
                    $result.Error = "msiexec feilet med exit code $($proc.ExitCode)"
                }
                return $result
            }
        }

        # Generell exe-uninstaller
        if ($uninst -match '^"([^"]+)"\s*(.*)$') {
            $exe = $matches[1]; $arg = $matches[2]
        } else {
            $parts = $uninst -split '\s+', 2
            $exe = $parts[0]; $arg = if ($parts.Count -gt 1) { $parts[1] } else { "" }
        }
        if ($arg -notmatch '/S|/silent|/quiet|/qn') { $arg = "$arg /S".Trim() }

        $proc = Start-Process -FilePath $exe -ArgumentList $arg -Wait -PassThru -NoNewWindow
        if ($proc.ExitCode -eq 0) {
            $result.Status = "Uninstalled"
            $result.Output = "Avinstallert via $exe"
        } else {
            $result.Error = "Uninstaller returnerte exit code $($proc.ExitCode)"
        }
    } catch {
        $result.Status = "Error"
        $result.Error  = $_.Exception.Message
    }

    return $result
}

$allResults = foreach ($c in $ComputerNames) {
    $params = @{
        ComputerName = $c
        ScriptBlock  = $scriptBlock
        ArgumentList = @($PackageName, $PackageId)
        ErrorAction  = "Stop"
    }
    if ($Credential) { $params.Credential = $Credential }
    try {
        Invoke-Command @params
    } catch {
        [PSCustomObject]@{
            ComputerName = $c
            Target       = if ($PackageId) { $PackageId } else { $PackageName }
            Status       = "Unreachable"
            Output       = ""
            Error        = $_.Exception.Message
            Timestamp    = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
        }
    }
}

$allResults | ConvertTo-Json -Depth 5
