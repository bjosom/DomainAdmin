# Test-ADCredential.ps1
# Validerer brukernavn og passord mot Active Directory (PrincipalContext + LDAP fallback)
param(
    [Parameter(Mandatory)]
    [string]$Username,
    [string]$Password = "",
    [string]$Domain = "",
    [string]$AdminGroup = "Domain Admins"
)

# Hent passord trygt fra miljøvariabel hvis ikke oppgitt som parameter
if (-not $Password -and $env:DA_AD_PASS) {
    $Password = $env:DA_AD_PASS
}

$cleanUser = $Username.Trim()
$resolvedDomain = $Domain.Trim()

# Håndter DOMENE\bruker eller bruker@domene
if ($cleanUser -match '^([^\\]+)\\(.+)$') {
    if (-not $resolvedDomain) { $resolvedDomain = $matches[1] }
    $cleanUser = $matches[2]
} elseif ($cleanUser -match '^([^@]+)@(.+)$') {
    if (-not $resolvedDomain) { $resolvedDomain = $matches[2] }
}

function Test-ViaPrincipalContext {
    Add-Type -AssemblyName System.DirectoryServices.AccountManagement
    $ctxType = [System.DirectoryServices.AccountManagement.ContextType]::Domain
    $ctx = if ($resolvedDomain) {
        New-Object System.DirectoryServices.AccountManagement.PrincipalContext($ctxType, $resolvedDomain)
    } else {
        New-Object System.DirectoryServices.AccountManagement.PrincipalContext($ctxType)
    }

    $valid = $ctx.ValidateCredentials($cleanUser, $Password)
    if (-not $valid) {
        return @{ valid = $false; error = "Ugyldig brukernavn eller passord i AD ($($ctx.Name))" }
    }

    $user = [System.DirectoryServices.AccountManagement.UserPrincipal]::FindByIdentity($ctx, $cleanUser)
    $isAdmin = $false
    $displayName = $cleanUser
    if ($user) {
        $displayName = if ($user.DisplayName) { $user.DisplayName } else { $user.SamAccountName }
        try {
            $groups = $user.GetAuthorizationGroups() | Select-Object -ExpandProperty Name
            if ($groups -contains $AdminGroup -or $groups -contains "Administrators") {
                $isAdmin = $true
            }
        } catch {}
    }

    return @{
        valid        = $true
        username     = $cleanUser
        display_name = $displayName
        role         = if ($isAdmin) { "admin" } else { "user" }
        method       = "PrincipalContext ($($ctx.Name))"
    }
}

function Test-ViaLdap {
    Add-Type -AssemblyName System.DirectoryServices
    $bindUser = if ($resolvedDomain -and $cleanUser -notmatch '@' -and $cleanUser -notmatch '\\') { "$resolvedDomain\$cleanUser" } else { $cleanUser }

    $ldapPath = if ($resolvedDomain) {
        try {
            $root = New-Object System.DirectoryServices.DirectoryEntry("LDAP://$resolvedDomain/RootDSE", $bindUser, $Password)
            $ncProp = $root.Properties["defaultNamingContext"]
            $nc = if ($ncProp -and $ncProp.Count -gt 0) { [string]$ncProp[0] } else { "" }
            if ($nc) { "LDAP://$resolvedDomain/$nc" } else { "LDAP://$resolvedDomain" }
        } catch {
            "LDAP://$resolvedDomain"
        }
    } else {
        $root = New-Object System.DirectoryServices.DirectoryEntry("LDAP://RootDSE")
        $ncProp = $root.Properties["defaultNamingContext"]
        $nc = if ($ncProp -and $ncProp.Count -gt 0) { [string]$ncProp[0] } else { "" }
        if (-not $nc) { throw "Kunne ikke lese defaultNamingContext fra RootDSE (sjekk DNS mot DC)." }
        "LDAP://$nc"
    }

    $entry = New-Object System.DirectoryServices.DirectoryEntry($ldapPath, $bindUser, $Password)
    $searcher = New-Object System.DirectoryServices.DirectorySearcher($entry)
    $sam = $cleanUser -replace '@.*$', ''
    $searcher.Filter = "(&(objectClass=user)(sAMAccountName=$sam))"
    $searcher.PropertiesToLoad.Add("displayName") | Out-Null
    $searcher.PropertiesToLoad.Add("memberOf")    | Out-Null
    $res = $searcher.FindOne()

    if (-not $res) {
        return @{ valid = $false; error = "Innlogging ok, men fant ikke brukerobjektet i AD" }
    }

    $displayName = if ($res.Properties["displayname"].Count -gt 0) { [string]$res.Properties["displayname"][0] } else { $sam }
    $isAdmin = $false
    foreach ($g in $res.Properties["memberof"]) {
        if ($g -match "CN=$([regex]::Escape($AdminGroup))," -or $g -match "CN=Administrators,") {
            $isAdmin = $true; break
        }
    }

    return @{
        valid        = $true
        username     = $sam
        display_name = $displayName
        role         = if ($isAdmin) { "admin" } else { "user" }
        method       = "LDAP ($ldapPath)"
    }
}

try {
    $out = Test-ViaPrincipalContext
    [PSCustomObject]$out | ConvertTo-Json
} catch {
    $pcErr = $_.Exception.Message
    try {
        $out = Test-ViaLdap
        [PSCustomObject]$out | ConvertTo-Json
    } catch {
        $targetInfo = if ($resolvedDomain) { "'$resolvedDomain'" } else { "(gjeldende domene)" }
        [PSCustomObject]@{
            valid = $false
            error = "AD-kontakt mot $targetInfo feilet: $pcErr | LDAP: $($_.Exception.Message)"
        } | ConvertTo-Json
    }
}
