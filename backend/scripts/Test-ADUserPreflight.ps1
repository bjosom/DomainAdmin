# Test-ADUserPreflight.ps1
# Sjekker om server og brukerkonto er klar for AD brukeradministrasjon (PS 5.1)
param(
    [switch]$OutputJson
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Get-OptionalCredential {
    if ($env:DA_SVC_USER -and $env:DA_SVC_PASS) {
        $sec = ConvertTo-SecureString $env:DA_SVC_PASS -AsPlainText -Force
        return New-Object System.Management.Automation.PSCredential($env:DA_SVC_USER, $sec)
    }
    return $null
}

$processUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$cs = Get-WmiObject Win32_ComputerSystem
$partOfDomain = [bool]$cs.PartOfDomain
$domain = $cs.Domain
$hasRsat = [bool](Get-Module -ListAvailable -Name ActiveDirectory)
$adReachable = $false
$adReadError = $null
$effectiveUser = $processUser

$cred = Get-OptionalCredential
if ($cred) {
    $effectiveUser = "$($cred.UserName) (egendefinert tjenestekonto)"
}

if ($hasRsat) {
    try {
        Import-Module ActiveDirectory -ErrorAction Stop
        $adParams = @{}
        if ($cred) { $adParams["Credential"] = $cred }
        $dom = Get-ADDomain @adParams
        $domain = $dom.DNSRoot
        $adReachable = $true
    } catch {
        $adReadError = $_.Exception.Message
    }
} elseif ($partOfDomain) {
    try {
        $rootDse = New-Object System.DirectoryServices.DirectoryEntry("LDAP://RootDSE")
        if ($rootDse.Properties["defaultNamingContext"].Count -gt 0) {
            $adReachable = $true
        }
    } catch {
        $adReadError = $_.Exception.Message
    }
}

$isElevated = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

[ordered]@{
    process_user    = $processUser
    effective_user  = $effectiveUser
    is_admin_local  = $isElevated
    part_of_domain  = $partOfDomain
    domain          = $domain
    has_rsat        = $hasRsat
    ad_reachable    = $adReachable
    ad_error        = $adReadError
    ready_for_write = ($partOfDomain -and $hasRsat -and $adReachable)
} | ConvertTo-Json -Depth 3
