# Get-SystemInfo.ps1
# Henter systeminfo fra en klient: CPU, RAM, disk, OS, brukere
param(
    [string[]]$ComputerNames,
    [switch]$AllDomainComputers,
    [switch]$OutputJson,
    [System.Management.Automation.PSCredential]$Credential
)

function Get-ClientSystemInfo {
    param([string]$Computer, $Cred)

    $result = @{ ComputerName = $Computer; Status = "OK"; Error = $null }

    try {
        $params = @{
            ComputerName = $Computer
            ScriptBlock  = {
                $os   = Get-CimInstance Win32_OperatingSystem
                $cs   = Get-CimInstance Win32_ComputerSystem
                $cpu  = Get-CimInstance Win32_Processor | Select-Object -First 1
                $disks = Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" |
                    Select-Object DeviceID,
                        @{N="SizeGB";   E={[math]::Round($_.Size/1GB,2)}},
                        @{N="FreeGB";   E={[math]::Round($_.FreeSpace/1GB,2)}},
                        @{N="UsedPct";  E={[math]::Round(($_.Size - $_.FreeSpace)/$_.Size*100,1)}}

                $users = (query user 2>$null) -split "`n" | Select-Object -Skip 1 |
                    Where-Object { $_ -match "\S" } |
                    ForEach-Object { ($_ -split "\s+")[1] }

                [PSCustomObject]@{
                    OS            = $os.Caption
                    OSVersion     = $os.Version
                    OSBuild       = $os.BuildNumber
                    TotalRAMGB    = [math]::Round($cs.TotalPhysicalMemory/1GB, 2)
                    FreeRAMGB     = [math]::Round($os.FreePhysicalMemory/1MB, 2)
                    CPU           = $cpu.Name
                    CPUCores      = $cpu.NumberOfCores
                    CPULoad       = $cpu.LoadPercentage
                    Disks         = $disks
                    LastBoot      = $os.LastBootUpTime.ToString("yyyy-MM-ddTHH:mm:ss")
                    Domain        = $cs.Domain
                    Manufacturer  = $cs.Manufacturer
                    Model         = $cs.Model
                    LoggedInUsers = $users
                    Hostname      = $env:COMPUTERNAME
                }
            }
            ErrorAction  = "Stop"
        }
        if ($Cred) { $params.Credential = $Cred }

        $info = Invoke-Command @params
        $result += @{
            OS            = $info.OS
            OSVersion     = $info.OSVersion
            OSBuild       = $info.OSBuild
            TotalRAMGB    = $info.TotalRAMGB
            FreeRAMGB     = $info.FreeRAMGB
            CPU           = $info.CPU
            CPUCores      = $info.CPUCores
            CPULoad       = $info.CPULoad
            Disks         = $info.Disks
            LastBoot      = $info.LastBoot
            Domain        = $info.Domain
            Manufacturer  = $info.Manufacturer
            Model         = $info.Model
            LoggedInUsers = $info.LoggedInUsers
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
    Get-ClientSystemInfo -Computer $c -Cred $(if ($Credential) { $Credential } else { $null })
}

if ($OutputJson) { $allResults | ConvertTo-Json -Depth 10 }
else { $allResults }
