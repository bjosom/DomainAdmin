# Get-SecurityAndUpdates.ps1
# Henter sikkerhetsstatus (Defender, Brannmur, BitLocker) og ventende Windows Updates via WinRM
param(
    [string[]]$ComputerNames,
    [switch]$AllDomainComputers,
    [System.Management.Automation.PSCredential]$Credential
)

$scriptBlock = {
    $result = @{
        ComputerName     = $env:COMPUTERNAME
        Status           = "OK"
        DefenderEnabled  = $null
        DefenderUpdated  = $null
        FirewallEnabled  = $null
        BitLockerStatus  = "Ukjent"
        PendingUpdates   = @()
        Error            = $null
        Timestamp        = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
    }

    try {
        # Windows Defender
        try {
            $mp = Get-MpComputerStatus -ErrorAction Stop
            $result.DefenderEnabled = [bool]$mp.RealTimeProtectionEnabled
            $result.DefenderUpdated = if ($mp.AntivirusSignatureLastUpdated) {
                $mp.AntivirusSignatureLastUpdated.ToString("yyyy-MM-ddTHH:mm:ss")
            } else { $null }
        } catch {}

        # Brannmur (alle profiler)
        try {
            $fw = Get-NetFirewallProfile -ErrorAction Stop
            $result.FirewallEnabled = [bool](($fw | Where-Object { $_.Enabled }).Count -gt 0)
        } catch {}

        # BitLocker på C:
        try {
            $bl = Get-BitLockerVolume -MountPoint "C:" -ErrorAction Stop
            $result.BitLockerStatus = "$($bl.ProtectionStatus) ($($bl.VolumeStatus))"
        } catch {
            $result.BitLockerStatus = "Ikke tilgjengelig"
        }

        # Ventende Windows Updates via COM-objekt
        try {
            $session  = New-Object -ComObject Microsoft.Update.Session
            $searcher = $session.CreateUpdateSearcher()
            $searchResult = $searcher.Search("IsInstalled=0 and Type='Software' and IsHidden=0")
            $updates = foreach ($u in $searchResult.Updates) {
                $kb = ($u.KBArticleIDs | ForEach-Object { "KB$_" }) -join ", "
                [ordered]@{
                    title    = $u.Title
                    kb       = $kb
                    severity = if ($u.MsrcSeverity) { $u.MsrcSeverity } else { "Normal" }
                    reboot   = [bool]$u.RebootRequired
                }
            }
            $result.PendingUpdates = @($updates)
        } catch {
            # Kan feile hvis Windows Update-tjenesten er deaktivert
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

$allResults = foreach ($c in $ComputerNames) {
    $params = @{
        ComputerName = $c
        ScriptBlock  = $scriptBlock
        ErrorAction  = "Stop"
    }
    if ($Credential) { $params.Credential = $Credential }
    try {
        Invoke-Command @params
    } catch {
        [PSCustomObject]@{
            ComputerName    = $c
            Status          = "Unreachable"
            DefenderEnabled = $null
            FirewallEnabled = $null
            BitLockerStatus = "Utilgjengelig"
            PendingUpdates  = @()
            Error           = $_.Exception.Message
            Timestamp       = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
        }
    }
}

$allResults | ConvertTo-Json -Depth 6
