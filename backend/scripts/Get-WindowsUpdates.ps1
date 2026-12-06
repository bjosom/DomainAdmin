# Get-WindowsUpdates.ps1
# Henter tilgjengelige Windows-oppdateringer via WinRM på én eller flere klienter.
# Støtter to metoder:
#   -Method COMApi  : Bruker innebygd Windows Update Agent COM API (ingen avhengigheter)
#   -Method PSWindowsUpdate : Bruker PSWindowsUpdate-modulen (installeres automatisk hvis mangler)

param(
    [string[]]$ComputerNames,
    [ValidateSet('COMApi','PSWindowsUpdate')]
    [string]$Method = 'COMApi',
    [System.Management.Automation.PSCredential]$Credential
)

$comApiBlock = {
    $result = @{
        ComputerName   = $env:COMPUTERNAME
        Method         = 'COMApi'
        Status         = 'OK'
        Updates        = @()
        PendingCount   = 0
        RebootRequired = $false
        Error          = $null
        Timestamp      = (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss')
    }
    try {
        $session   = New-Object -ComObject Microsoft.Update.Session
        $searcher  = $session.CreateUpdateSearcher()
        $search    = $searcher.Search("IsInstalled=0 and Type='Software'")

        $result.RebootRequired = (New-Object -ComObject Microsoft.Update.SystemInfo).RebootRequired

        foreach ($upd in $search.Updates) {
            $kbs = @()
            foreach ($kb in $upd.KBArticleIDs) { $kbs += "KB$kb" }
            $result.Updates += [ordered]@{
                title       = $upd.Title
                kb          = ($kbs -join ', ')
                severity    = $upd.MsrcSeverity
                size_mb     = [math]::Round($upd.MaxDownloadSize / 1MB, 1)
                mandatory   = [bool]$upd.AutoSelectOnWebSites
                categories  = ($upd.Categories | ForEach-Object { $_.Name }) -join ', '
            }
        }
        $result.PendingCount = $result.Updates.Count
    } catch {
        $result.Status = 'Error'
        $result.Error  = $_.Exception.Message
    }
    return $result
}

$pswuBlock = {
    $result = @{
        ComputerName   = $env:COMPUTERNAME
        Method         = 'PSWindowsUpdate'
        Status         = 'OK'
        Updates        = @()
        PendingCount   = 0
        RebootRequired = $false
        Error          = $null
        Timestamp      = (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss')
    }
    try {
        if (-not (Get-Module -ListAvailable -Name PSWindowsUpdate)) {
            $null = Install-PackageProvider -Name NuGet -MinimumVersion 2.8.5.201 -Force -Scope AllUsers -ErrorAction Stop
            Install-Module PSWindowsUpdate -Force -Scope AllUsers -AllowClobber -ErrorAction Stop
        }
        Import-Module PSWindowsUpdate -ErrorAction Stop

        $updates = Get-WindowsUpdate -AcceptAll -IgnoreReboot -ErrorAction Stop
        $result.RebootRequired = (Get-WURebootStatus -Silent -ErrorAction SilentlyContinue)

        foreach ($upd in $updates) {
            $result.Updates += [ordered]@{
                title       = $upd.Title
                kb          = $upd.KB
                severity    = $upd.MsrcSeverity
                size_mb     = if ($upd.Size) { [math]::Round($upd.Size / 1MB, 1) } else { 0 }
                mandatory   = $false
                categories  = $upd.Categories -join ', '
            }
        }
        $result.PendingCount = $result.Updates.Count
    } catch {
        $result.Status = 'Error'
        $result.Error  = $_.Exception.Message
    }
    return $result
}

if (-not $ComputerNames) { $ComputerNames = @($env:COMPUTERNAME) }

$scriptBlock = if ($Method -eq 'PSWindowsUpdate') { $pswuBlock } else { $comApiBlock }

$allResults = foreach ($computer in $ComputerNames) {
    $invokeParams = @{
        ComputerName = $computer
        ScriptBlock  = $scriptBlock
        ErrorAction  = 'Stop'
    }
    if ($Credential) { $invokeParams.Credential = $Credential }

    try {
        Invoke-Command @invokeParams
    } catch {
        [PSCustomObject]@{
            ComputerName   = $computer
            Method         = $Method
            Status         = 'Unreachable'
            Updates        = @()
            PendingCount   = 0
            RebootRequired = $false
            Error          = $_.Exception.Message
            Timestamp      = (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss')
        }
    }
}

$allResults | ConvertTo-Json -Depth 6
