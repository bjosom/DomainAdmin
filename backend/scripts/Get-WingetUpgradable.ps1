# Get-WingetUpgradable.ps1
# Sjekker hvilke pakker som kan oppdateres på én eller flere klienter
# Returnerer JSON

param(
    [string[]]$ComputerNames,
    [switch]$AllDomainComputers,
    [System.Management.Automation.PSCredential]$Credential
)

$scriptBlock = {
    $result = @{
        ComputerName = $env:COMPUTERNAME
        Status       = "OK"
        Updates      = @()
        Error        = $null
        Timestamp    = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
    }

    try {
        $rawLines = (winget upgrade --accept-source-agreements --disable-interactivity 2>&1) -split "`n"

        # Finn header-linjen
        $headerIndex = -1
        for ($i = 0; $i -lt $rawLines.Count; $i++) {
            if ($rawLines[$i] -match 'Name\s+Id\s+Version\s+Available') {
                $headerIndex = $i; break
            }
        }

        if ($headerIndex -ge 0) {
            $header      = $rawLines[$headerIndex]
            $namePos     = $header.IndexOf('Name')
            $idPos       = $header.IndexOf('Id')
            $versionPos  = $header.IndexOf('Version')
            $availPos    = $header.IndexOf('Available')
            $sourcePos   = $header.IndexOf('Source')

            for ($i = $headerIndex + 2; $i -lt $rawLines.Count; $i++) {
                $line = $rawLines[$i]
                if ($line.Trim() -eq '' -or $line -match '^\d+ upgrades') { break }
                try {
                    $name      = $line.Substring($namePos,    $idPos       - $namePos).Trim()
                    $id        = $line.Substring($idPos,      $versionPos  - $idPos).Trim()
                    $current   = $line.Substring($versionPos, $availPos    - $versionPos).Trim()
                    $available = if ($sourcePos -gt $availPos) { $line.Substring($availPos, $sourcePos - $availPos).Trim() } else { $line.Substring($availPos).Trim() }

                    if ($name -and $id) {
                        $result.Updates += [ordered]@{
                            name      = $name
                            id        = $id
                            current   = $current
                            available = $available
                        }
                    }
                } catch { continue }
            }
        }
    } catch {
        $result.Status = "Error"
        $result.Error  = $_.Exception.Message
    }

    return $result
}

if ($AllDomainComputers) {
    $ComputerNames = Get-ADComputer -Filter { OperatingSystem -like "*Windows*" } |
        Select-Object -ExpandProperty Name
}
if (-not $ComputerNames) { $ComputerNames = @($env:COMPUTERNAME) }

$allResults = foreach ($computer in $ComputerNames) {
    $invokeParams = @{
        ComputerName = $computer
        ScriptBlock  = $scriptBlock
        ErrorAction  = "Stop"
    }
    if ($Credential) { $invokeParams.Credential = $Credential }

    try {
        Invoke-Command @invokeParams
    } catch {
        [PSCustomObject]@{
            ComputerName = $computer
            Status       = "Unreachable"
            Updates      = @()
            Error        = $_.Exception.Message
            Timestamp    = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
        }
    }
}

$allResults | ConvertTo-Json -Depth 5
