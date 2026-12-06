# Invoke-WindowsUpdate.ps1
# Installerer Windows-oppdateringer via WinRM på én eller flere klienter.
# Støtter to metoder:
#   -Method COMApi           : Bruker innebygd Windows Update Agent COM API (ingen avhengigheter)
#   -Method PSWindowsUpdate  : Bruker PSWindowsUpdate-modulen (installeres automatisk hvis mangler)
# Bruk -KBFilter for å kun installere spesifikke KB-artikler (kommaseparert, f.eks. "KB5001234,KB5002345")

param(
    [string[]]$ComputerNames,
    [ValidateSet('COMApi','PSWindowsUpdate')]
    [string]$Method = 'COMApi',
    [string]$KBFilter = '',   # Tom = installer alle tilgjengelige
    [System.Management.Automation.PSCredential]$Credential
)

$comApiBlock = {
    param($kbFilter)
    $result = @{
        ComputerName    = $env:COMPUTERNAME
        Method          = 'COMApi'
        Status          = 'OK'
        InstalledCount  = 0
        InstalledKBs    = @()
        RebootRequired  = $false
        Output          = ''
        Error           = $null
        Timestamp       = (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss')
    }
    try {
        $session    = New-Object -ComObject Microsoft.Update.Session
        $searcher   = $session.CreateUpdateSearcher()
        $search     = $searcher.Search("IsInstalled=0 and Type='Software'")

        $toInstall = New-Object -ComObject Microsoft.Update.UpdateColl
        $kbs = @($kbFilter -split ',\s*' | Where-Object { $_ })

        foreach ($upd in $search.Updates) {
            if ($kbs.Count -gt 0) {
                $kbMatch = $false
                foreach ($kb in $upd.KBArticleIDs) {
                    if ($kbs -contains "KB$kb" -or $kbs -contains $kb) { $kbMatch = $true; break }
                }
                if (-not $kbMatch) { continue }
            }
            if ($upd.EulaAccepted -eq $false) { $upd.AcceptEula() }
            $toInstall.Add($upd) | Out-Null
        }

        if ($toInstall.Count -eq 0) {
            $result.Output = 'Ingen oppdateringer å installere.'
            return $result
        }

        $downloader          = $session.CreateUpdateDownloader()
        $downloader.Updates  = $toInstall
        $downloader.Download() | Out-Null

        $installer           = $session.CreateUpdateInstaller()
        $installer.Updates   = $toInstall
        $installResult       = $installer.Install()

        $result.RebootRequired = $installResult.RebootRequired
        $result.InstalledCount = 0
        $lines = @()

        for ($i = 0; $i -lt $toInstall.Count; $i++) {
            $upd    = $toInstall.Item($i)
            $hResult= $installResult.GetUpdateResult($i).HResult
            $kbs    = @($upd.KBArticleIDs | ForEach-Object { "KB$_" })
            $ok     = ($hResult -eq 0)
            if ($ok) {
                $result.InstalledCount++
                $result.InstalledKBs += $kbs
            }
            $lines += "$($upd.Title): $(if ($ok) { 'OK' } else { "FEIL (HResult: $hResult)" })"
        }
        $result.Output = $lines -join "`n"
        $result.Status = if ($installResult.ResultCode -le 2) { 'Installed' } else { 'PartialFail' }
    } catch {
        $result.Status = 'Error'
        $result.Error  = $_.Exception.Message
    }
    return $result
}

$pswuBlock = {
    param($kbFilter)
    $result = @{
        ComputerName    = $env:COMPUTERNAME
        Method          = 'PSWindowsUpdate'
        Status          = 'OK'
        InstalledCount  = 0
        InstalledKBs    = @()
        RebootRequired  = $false
        Output          = ''
        Error           = $null
        Timestamp       = (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss')
    }
    try {
        if (-not (Get-Module -ListAvailable -Name PSWindowsUpdate)) {
            $null = Install-PackageProvider -Name NuGet -MinimumVersion 2.8.5.201 -Force -Scope AllUsers -ErrorAction Stop
            Install-Module PSWindowsUpdate -Force -Scope AllUsers -AllowClobber -ErrorAction Stop
        }
        Import-Module PSWindowsUpdate -ErrorAction Stop

        $params = @{
            AcceptAll   = $true
            IgnoreReboot= $true
            Install     = $true
            ErrorAction = 'Stop'
        }
        $kbs = @($kbFilter -split ',\s*' | Where-Object { $_ })
        if ($kbs.Count -gt 0) { $params.KBArticleID = $kbs }

        $updates = Install-WindowsUpdate @params
        $result.RebootRequired = (Get-WURebootStatus -Silent -ErrorAction SilentlyContinue)
        $result.InstalledCount = ($updates | Where-Object { $_.Result -eq 'Installed' }).Count
        $result.InstalledKBs   = @($updates | Where-Object { $_.Result -eq 'Installed' } | Select-Object -ExpandProperty KB)
        $result.Output         = ($updates | ForEach-Object { "$($_.Title): $($_.Result)" }) -join "`n"
        $result.Status         = 'Installed'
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
        ArgumentList = @($KBFilter)
        ErrorAction  = 'Stop'
    }
    if ($Credential) { $invokeParams.Credential = $Credential }

    try {
        Invoke-Command @invokeParams
    } catch {
        [PSCustomObject]@{
            ComputerName    = $computer
            Method          = $Method
            Status          = 'Unreachable'
            InstalledCount  = 0
            InstalledKBs    = @()
            RebootRequired  = $false
            Output          = ''
            Error           = $_.Exception.Message
            Timestamp       = (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss')
        }
    }
}

$allResults | ConvertTo-Json -Depth 6
