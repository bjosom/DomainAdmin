# Get-SoftwareInventory.ps1
# Henter installert programvare fra en eller flere klienter via WinRM/CIM
# Bruk: .\Get-SoftwareInventory.ps1 -ComputerNames "PC01","PC02"
#       .\Get-SoftwareInventory.ps1 -AllDomainComputers
#       .\Get-SoftwareInventory.ps1 -ComputerNames "PC01" -OutputJson

param(
    [string[]]$ComputerNames,
    [switch]$AllDomainComputers,
    [switch]$OutputJson,
    [int]$TimeoutSeconds = 30,
    [System.Management.Automation.PSCredential]$Credential
)

function Get-InstalledSoftware {
    param([string]$Computer, $Cred)

    $result = @{
        ComputerName = $Computer
        Timestamp    = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
        Status       = "OK"
        Software     = @()
        Error        = $null
        OS           = $null
        LastBoot     = $null
        UserLoggedIn = $null
    }

    try {
        $invokeParams = @{
            ComputerName  = $Computer
            ScriptBlock   = {
                # Registry paths for installed software
                $regPaths = @(
                    "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
                    "HKLM:\Software\Wow6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
                )

                $software = foreach ($path in $regPaths) {
                    if (Test-Path $path) {
                        Get-ItemProperty $path -ErrorAction SilentlyContinue |
                            Where-Object { $_.DisplayName -and $_.DisplayName.Trim() -ne "" } |
                            Select-Object `
                                @{N="Name";       E={ $_.DisplayName.Trim() }},
                                @{N="Version";    E={ $_.DisplayVersion }},
                                @{N="Publisher";  E={ $_.Publisher }},
                                @{N="InstallDate";E={ $_.InstallDate }},
                                @{N="InstallLocation"; E={ $_.InstallLocation }},
                                @{N="Size";       E={ if ($_.EstimatedSize) { [math]::Round($_.EstimatedSize / 1024, 2) } else { $null } }},
                                @{N="Architecture"; E={ if ($path -like "*Wow6432*") { "x86" } else { "x64" } }}
                    }
                }

                # Remove duplicates
                $unique = $software | Sort-Object Name, Version -Unique

                # OS info
                $os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
                $cs = Get-CimInstance Win32_ComputerSystem  -ErrorAction SilentlyContinue

                [PSCustomObject]@{
                    Software     = $unique
                    OSCaption    = $os.Caption
                    OSVersion    = $os.Version
                    LastBoot     = if ($os.LastBootUpTime) { $os.LastBootUpTime.ToString("yyyy-MM-ddTHH:mm:ss") } else { $null }
                    UserLoggedIn = $cs.UserName
                }
            }
            ErrorAction  = "Stop"
        }

        if ($Cred) { $invokeParams.Credential = $Cred }

        $data = Invoke-Command @invokeParams

        $result.Software     = $data.Software | ForEach-Object { [ordered]@{
            name             = $_.Name
            version          = $_.Version
            publisher        = $_.Publisher
            install_date     = $_.InstallDate
            install_location = $_.InstallLocation
            size_mb          = $_.Size
            architecture     = $_.Architecture
        }}
        $result.OS           = $data.OSCaption
        $result.OSVersion    = $data.OSVersion
        $result.LastBoot     = $data.LastBoot
        $result.UserLoggedIn = $data.UserLoggedIn

    } catch {
        $result.Status = "Error"
        $result.Error  = $_.Exception.Message
    }

    return $result
}

# --- Resolve computer list ---
if ($AllDomainComputers) {
    try {
        $ComputerNames = (Get-ADComputer -Filter { OperatingSystem -like "*Windows*" } -Properties Name |
            Select-Object -ExpandProperty Name)
    } catch {
        Write-Error "Kunne ikke hente domene-datamaskiner: $_"
        exit 1
    }
}

if (-not $ComputerNames) {
    # Default to localhost
    $ComputerNames = @($env:COMPUTERNAME)
}

# --- Collect ---
$allResults = @()
$jobs = @()

foreach ($computer in $ComputerNames) {
    $credParam = if ($Credential) { $Credential } else { $null }
    $job = Start-Job -ScriptBlock {
        param($comp, $cred, $timeout)
        . ([scriptblock]::Create($using:funcDef))
        Get-InstalledSoftware -Computer $comp -Cred $cred
    } -ArgumentList $computer, $credParam, $TimeoutSeconds -ErrorAction SilentlyContinue

    # Fallback: run inline if Start-Job with function ref fails
    if (-not $job) {
        $allResults += Get-InstalledSoftware -Computer $computer -Cred $credParam
    } else {
        $jobs += $job
    }
}

# --- Run inline (simpler, more reliable for local dev) ---
# Reset and go inline
$allResults = foreach ($computer in $ComputerNames) {
    $credParam = if ($Credential) { $Credential } else { $null }
    Get-InstalledSoftware -Computer $computer -Cred $credParam
}

if ($OutputJson) {
    $allResults | ConvertTo-Json -Depth 10
} else {
    $allResults
}
