# Get-DomainComputers.ps1
# Henter alle Windows-maskiner fra AD og sjekker om de er online
param(
    [switch]$OutputJson,
    [switch]$OnlineOnly,
    [int]$PingTimeoutMs = 1000
)

function Test-HostOnline {
    param([string[]]$Targets, [int]$TimeoutMs = 1000)
    $ping = New-Object System.Net.NetworkInformation.Ping
    foreach ($t in $Targets) {
        if (-not $t) { continue }
        try {
            $reply = $ping.Send($t, $TimeoutMs)
            if ($reply.Status -eq [System.Net.NetworkInformation.IPStatus]::Success) {
                return $true
            }
        } catch {}
    }
    return $false
}

$results = @()

try {
    if (Get-Command Get-ADComputer -ErrorAction SilentlyContinue) {
        $computers = Get-ADComputer -Filter { OperatingSystem -like "*Windows*" } `
            -Properties Name, OperatingSystem, OperatingSystemVersion, LastLogonDate, Description, IPv4Address, Enabled `
            | Sort-Object Name

        $results = foreach ($c in $computers) {
            $online = Test-HostOnline -Targets @($c.DNSHostName, $c.Name, $c.IPv4Address) -TimeoutMs $PingTimeoutMs
            if ($OnlineOnly -and -not $online) { continue }

            [ordered]@{
                name                 = $c.Name
                dns_hostname         = $c.DNSHostName
                ip                   = $c.IPv4Address
                os                   = $c.OperatingSystem
                os_version           = $c.OperatingSystemVersion
                last_logon           = if ($c.LastLogonDate) { $c.LastLogonDate.ToString("yyyy-MM-ddTHH:mm:ss") } else { $null }
                description          = $c.Description
                enabled              = $c.Enabled
                online               = [bool]$online
            }
        }
    } else {
        # Fallback uten RSAT ActiveDirectory-modul (bruker .NET DirectorySearcher)
        $searcher = [adsisearcher]"(&(objectCategory=computer)(operatingSystem=*Windows*))"
        $searcher.PageSize = 1000
        foreach ($prop in @("name", "dnshostname", "operatingsystem", "operatingsystemversion", "lastlogontimestamp", "description", "useraccountcontrol")) {
            $searcher.PropertiesToLoad.Add($prop) | Out-Null
        }
        $found = $searcher.FindAll()
        $results = foreach ($item in $found) {
            $p = $item.Properties
            $name = if ($p["name"].Count -gt 0) { [string]$p["name"][0] } else { continue }
            $dns  = if ($p["dnshostname"].Count -gt 0) { [string]$p["dnshostname"][0] } else { $name }
            $os   = if ($p["operatingsystem"].Count -gt 0) { [string]$p["operatingsystem"][0] } else { $null }
            $osv  = if ($p["operatingsystemversion"].Count -gt 0) { [string]$p["operatingsystemversion"][0] } else { $null }
            $desc = if ($p["description"].Count -gt 0) { [string]$p["description"][0] } else { $null }
            $uac  = if ($p["useraccountcontrol"].Count -gt 0) { [int]$p["useraccountcontrol"][0] } else { 0 }
            $enabled = (($uac -band 2) -eq 0)
            $lastLogon = $null
            if ($p["lastlogontimestamp"].Count -gt 0) {
                try { $lastLogon = [DateTime]::FromFileTime([int64]$p["lastlogontimestamp"][0]).ToString("yyyy-MM-ddTHH:mm:ss") } catch {}
            }
            $online = Test-HostOnline -Targets @($dns, $name) -TimeoutMs $PingTimeoutMs
            if ($OnlineOnly -and -not $online) { continue }
            $ip = $null
            if ($online) {
                try { $ip = ([System.Net.Dns]::GetHostAddresses($dns) | Where-Object { $_.AddressFamily -eq 'InterNetwork' } | Select-Object -First 1).IPAddressToString } catch {}
            }

            [ordered]@{
                name         = $name
                dns_hostname = $dns
                ip           = $ip
                os           = $os
                os_version   = $osv
                last_logon   = $lastLogon
                description  = $desc
                enabled      = $enabled
                online       = [bool]$online
            }
        }
    }
} catch {
    $results = @(@{ error = $_.Exception.Message })
}

if ($OutputJson) {
    $results | ConvertTo-Json -Depth 5
} else {
    $results
}
