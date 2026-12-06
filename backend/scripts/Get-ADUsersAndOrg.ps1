# Get-ADUsersAndOrg.ps1
# Henter AD-brukere, OU-er og grupper fra Active Directory (PS 5.1 kompatibel)
param(
    [switch]$OutputJson
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "Stop"

function Get-OptionalCredential {
    if ($env:DA_SVC_USER -and $env:DA_SVC_PASS) {
        $sec = ConvertTo-SecureString $env:DA_SVC_PASS -AsPlainText -Force
        return New-Object System.Management.Automation.PSCredential($env:DA_SVC_USER, $sec)
    }
    return $null
}

$cred = Get-OptionalCredential
$adParams = @{}
if ($cred) { $adParams["Credential"] = $cred }

$hasRsat = [bool](Get-Module -ListAvailable -Name ActiveDirectory)
$domainName = ""
$domainDn = ""
$users = @()
$ous = @()
$groups = @()
$errMsg = $null

try {
    if ($hasRsat) {
        Import-Module ActiveDirectory -ErrorAction Stop
        $dom = Get-ADDomain @adParams
        $domainName = $dom.DNSRoot
        $domainDn = $dom.DistinguishedName

        $rawUsers = @(Get-ADUser -Filter * @adParams -Properties `
            DisplayName, GivenName, Surname, Mail, Title, Department, OfficePhone, `
            Description, Enabled, LockedOut, AccountExpirationDate, MemberOf, `
            WhenCreated, LastLogonDate, UserPrincipalName | Sort-Object DisplayName, SamAccountName)

        $groupLookup = @{}
        $rawGroups = @(Get-ADGroup -Filter * @adParams -Properties GroupCategory, GroupScope | Sort-Object Name)
        foreach ($g in $rawGroups) {
            $groupLookup[$g.DistinguishedName] = $g.Name
            $groups += [ordered]@{
                name     = $g.Name
                sam      = $g.SamAccountName
                dn       = $g.DistinguishedName
                category = "$($g.GroupCategory)"
                scope    = "$($g.GroupScope)"
            }
        }

        $rawOus = @(Get-ADOrganizationalUnit -Filter * @adParams | Sort-Object DistinguishedName)
        foreach ($o in $rawOus) {
            $ous += [ordered]@{
                name = $o.Name
                dn   = $o.DistinguishedName
            }
        }
        # Legg til standard Users-container hvis ikke med
        $defaultUsersDn = "CN=Users,$domainDn"
        if (-not ($ous | Where-Object { $_.dn -eq $defaultUsersDn })) {
            $ous = @([ordered]@{ name = "Users (Standard)"; dn = $defaultUsersDn }) + $ous
        }

        foreach ($u in $rawUsers) {
            # Hopp over innebygde krbtgt / system-maskin-lignende kontoer hvis ønskelig, behold vanlige brukere
            $uGroups = @()
            if ($u.MemberOf) {
                foreach ($gDn in $u.MemberOf) {
                    if ($groupLookup.ContainsKey($gDn)) {
                        $uGroups += $groupLookup[$gDn]
                    } elseif ($gDn -match '^CN=([^,]+),') {
                        $uGroups += $matches[1]
                    }
                }
            }

            $ouDn = ""
            if ($u.DistinguishedName -match '^CN=[^,]+,(.+)$') {
                $ouDn = $matches[1]
            }

            $expStr = $null
            if ($u.AccountExpirationDate) {
                $expDt = $u.AccountExpirationDate
                if ($expDt.Hour -eq 0 -and $expDt.Minute -eq 0 -and $expDt.Second -eq 0) {
                    $expDt = $expDt.AddSeconds(-1)
                }
                $expStr = $expDt.ToString("yyyy-MM-dd")
            }

            $users += [ordered]@{
                sam_account_name    = $u.SamAccountName
                user_principal_name = $u.UserPrincipalName
                display_name        = if ($u.DisplayName) { $u.DisplayName } else { $u.SamAccountName }
                given_name          = $u.GivenName
                surname             = $u.Surname
                email               = $u.Mail
                title               = $u.Title
                department          = $u.Department
                phone               = $u.OfficePhone
                description         = $u.Description
                enabled             = [bool]$u.Enabled
                locked_out          = [bool]$u.LockedOut
                account_expiration  = $expStr
                ou_dn               = $ouDn
                groups              = @($uGroups | Sort-Object)
                distinguished_name  = $u.DistinguishedName
                when_created        = if ($u.WhenCreated) { $u.WhenCreated.ToString("yyyy-MM-ddTHH:mm:ss") } else { $null }
                last_logon          = if ($u.LastLogonDate) { $u.LastLogonDate.ToString("yyyy-MM-ddTHH:mm:ss") } else { $null }
            }
        }
    } else {
        # Fallback lesing via .NET DirectorySearcher (kun lesing hvis RSAT ikke er installert)
        $rootDse = New-Object System.DirectoryServices.DirectoryEntry("LDAP://RootDSE")
        $domainDn = [string]$rootDse.Properties["defaultNamingContext"][0]
        $domainName = [System.DirectoryServices.ActiveDirectory.Domain]::GetCurrentDomain().Name

        $searchEntry = if ($cred) {
            New-Object System.DirectoryServices.DirectoryEntry("LDAP://$domainDn", $cred.UserName, $cred.GetNetworkCredential().Password)
        } else {
            New-Object System.DirectoryServices.DirectoryEntry("LDAP://$domainDn")
        }

        # OU-er
        $ouSearcher = New-Object System.DirectoryServices.DirectorySearcher($searchEntry)
        $ouSearcher.Filter = "(objectCategory=organizationalUnit)"
        $ouSearcher.PageSize = 500
        $ouSearcher.PropertiesToLoad.AddRange(@("name", "distinguishedName"))
        foreach ($item in $ouSearcher.FindAll()) {
            $p = $item.Properties
            $ous += [ordered]@{
                name = [string]$p["name"][0]
                dn   = [string]$p["distinguishedname"][0]
            }
        }
        $ous = @([ordered]@{ name = "Users (Standard)"; dn = "CN=Users,$domainDn" }) + $ous

        # Grupper
        $grpSearcher = New-Object System.DirectoryServices.DirectorySearcher($searchEntry)
        $grpSearcher.Filter = "(objectCategory=group)"
        $grpSearcher.PageSize = 1000
        $grpSearcher.PropertiesToLoad.AddRange(@("name", "sAMAccountName", "distinguishedName"))
        foreach ($item in $grpSearcher.FindAll()) {
            $p = $item.Properties
            $groups += [ordered]@{
                name = if ($p["name"].Count -gt 0) { [string]$p["name"][0] } else { "" }
                sam  = if ($p["samaccountname"].Count -gt 0) { [string]$p["samaccountname"][0] } else { "" }
                dn   = [string]$p["distinguishedname"][0]
            }
        }

        # Brukere
        $usrSearcher = New-Object System.DirectoryServices.DirectorySearcher($searchEntry)
        $usrSearcher.Filter = "(&(objectCategory=person)(objectClass=user))"
        $usrSearcher.PageSize = 1000
        $usrSearcher.PropertiesToLoad.AddRange(@(
            "sAMAccountName", "userPrincipalName", "displayName", "givenName", "sn",
            "mail", "title", "department", "telephoneNumber", "description",
            "userAccountControl", "accountExpires", "memberOf", "distinguishedName", "whenCreated", "lastLogonTimestamp"
        ))
        foreach ($item in $usrSearcher.FindAll()) {
            $p = $item.Properties
            if ($p["samaccountname"].Count -eq 0) { continue }
            $sam = [string]$p["samaccountname"][0]
            $dn = [string]$p["distinguishedname"][0]
            $uac = if ($p["useraccountcontrol"].Count -gt 0) { [int]$p["useraccountcontrol"][0] } else { 0 }
            $enabled = (($uac -band 2) -eq 0)
            $locked = (($uac -band 16) -ne 0)

            $ouDn = ""
            if ($dn -match '^CN=[^,]+,(.+)$') { $ouDn = $matches[1] }

            $uGroups = @()
            foreach ($gDn in $p["memberof"]) {
                if ($gDn -match '^CN=([^,]+),') { $uGroups += $matches[1] }
            }

            $expStr = $null
            if ($p["accountexpires"].Count -gt 0) {
                $ft = [int64]$p["accountexpires"][0]
                if ($ft -gt 0 -and $ft -lt 9223372036854775807) {
                    try {
                        $expDt = [DateTime]::FromFileTime($ft)
                        if ($expDt.Hour -eq 0 -and $expDt.Minute -eq 0 -and $expDt.Second -eq 0) {
                            $expDt = $expDt.AddSeconds(-1)
                        }
                        $expStr = $expDt.ToString("yyyy-MM-dd")
                    } catch {}
                }
            }

            $lastLogon = $null
            if ($p["lastlogontimestamp"].Count -gt 0) {
                try { $lastLogon = [DateTime]::FromFileTime([int64]$p["lastlogontimestamp"][0]).ToString("yyyy-MM-ddTHH:mm:ss") } catch {}
            }

            $users += [ordered]@{
                sam_account_name    = $sam
                user_principal_name = if ($p["userprincipalname"].Count -gt 0) { [string]$p["userprincipalname"][0] } else { $null }
                display_name        = if ($p["displayname"].Count -gt 0) { [string]$p["displayname"][0] } else { $sam }
                given_name          = if ($p["givenname"].Count -gt 0) { [string]$p["givenname"][0] } else { $null }
                surname             = if ($p["sn"].Count -gt 0) { [string]$p["sn"][0] } else { $null }
                email               = if ($p["mail"].Count -gt 0) { [string]$p["mail"][0] } else { $null }
                title               = if ($p["title"].Count -gt 0) { [string]$p["title"][0] } else { $null }
                department          = if ($p["department"].Count -gt 0) { [string]$p["department"][0] } else { $null }
                phone               = if ($p["telephonenumber"].Count -gt 0) { [string]$p["telephonenumber"][0] } else { $null }
                description         = if ($p["description"].Count -gt 0) { [string]$p["description"][0] } else { $null }
                enabled             = $enabled
                locked_out          = $locked
                account_expiration  = $expStr
                ou_dn               = $ouDn
                groups              = @($uGroups | Sort-Object)
                distinguished_name  = $dn
                when_created        = if ($p["whencreated"].Count -gt 0) { ([DateTime]$p["whencreated"][0]).ToString("yyyy-MM-ddTHH:mm:ss") } else { $null }
                last_logon          = $lastLogon
            }
        }
    }
} catch {
    $errMsg = $_.Exception.Message
}

$out = [ordered]@{
    ok          = ($null -eq $errMsg)
    has_rsat    = $hasRsat
    domain      = $domainName
    domain_dn   = $domainDn
    users       = @($users)
    ous         = @($ous)
    groups      = @($groups)
    error       = $errMsg
}

$out | ConvertTo-Json -Depth 6
