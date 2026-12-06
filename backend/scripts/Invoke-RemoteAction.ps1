# Invoke-RemoteAction.ps1
# Kjører forhåndsdefinerte admin-handlinger (restart, gpupdate) på klienter via WinRM
param(
    [Parameter(Mandatory)]
    [string[]]$ComputerNames,
    [Parameter(Mandatory)]
    [ValidateSet("restart", "gpupdate")]
    [string]$Action,
    [System.Management.Automation.PSCredential]$Credential
)

$scriptBlock = {
    param($act)
    $result = @{
        ComputerName = $env:COMPUTERNAME
        Action       = $act
        Status       = "OK"
        Output       = ""
        Error        = $null
        Timestamp    = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
    }

    try {
        switch ($act) {
            "restart" {
                # Planlegg omstart om 5 sekunder så WinRM rekker å svare
                Start-Process -FilePath "shutdown.exe" -ArgumentList @("/r", "/t", "5", "/c", "Omstart initiert av DomainAdmin") -NoNewWindow
                $result.Output = "Omstart planlagt om 5 sekunder."
            }
            "gpupdate" {
                $out = (echo N | gpupdate /force 2>&1) | Out-String
                $result.Output = $out.Trim()
            }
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
        ArgumentList = @($Action)
        ErrorAction  = "Stop"
    }
    if ($Credential) { $params.Credential = $Credential }
    try {
        Invoke-Command @params
    } catch {
        [PSCustomObject]@{
            ComputerName = $c
            Action       = $Action
            Status       = "Unreachable"
            Output       = ""
            Error        = $_.Exception.Message
            Timestamp    = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
        }
    }
}

$allResults | ConvertTo-Json -Depth 5
