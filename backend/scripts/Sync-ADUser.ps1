# Sync-ADUser.ps1
# Oppretter, oppdaterer, aktiverer, deaktiverer, låser opp og setter passord på AD-brukere (PS 5.1)
param(
    [Parameter(Mandatory)]
    [ValidateSet("create", "update", "enable", "disable", "unlock", "reset_password")]
    [string]$Action,

    [Parameter(Mandatory)]
    [string]$SamAccountName,

    [string]$GivenName = "",
    [string]$Surname = "",
    [string]$DisplayName = "",
    [string]$UserPrincipalName = "",
    [string]$Email = "",
    [string]$Title = "",
    [string]$Department = "",
    [string]$Phone = "",
    [string]$Description = "",
    [string]$OuDn = "",
    [string]$Groups = "",          # kommaseparert liste med gruppenavn
    [string]$EndDate = "",         # yyyy-MM-dd (tom = fjern utløpsdato på update hvis ClearEndDate)
    [switch]$ClearEndDate,
    [switch]$Enabled,
    [switch]$MustChangePassword,
    [string]$MoveToOuDn = "",
    [switch]$ClearGroups,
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

$result = [ordered]@{
    ok                 = $false
    action             = $Action
    sam_account_name   = $SamAccountName
    distinguished_name = $null
    message            = ""
    error              = $null
}

try {
    if (-not (Get-Module -ListAvailable -Name ActiveDirectory)) {
        throw "PowerShell-modulen 'ActiveDirectory' (RSAT-AD-PowerShell) er ikke installert på serveren. Installer RSAT for å kunne opprette og endre brukere i AD."
    }
    Import-Module ActiveDirectory -ErrorAction Stop

    $cred = Get-OptionalCredential
    $adParams = @{}
    if ($cred) { $adParams["Credential"] = $cred }

    $dom = Get-ADDomain @adParams

    # Konverter EndDate til slutten av den valgte dagen (dvs 00:00 dagen etter, så brukeren har tilgang hele sluttdatoen)
    $expDateObj = $null
    if ($EndDate -and $EndDate.Trim()) {
        $parsed = [DateTime]::ParseExact($EndDate.Trim(), "yyyy-MM-dd", [System.Globalization.CultureInfo]::InvariantCulture)
        $expDateObj = $parsed.Date.AddDays(1)
    }

    switch ($Action) {
        "create" {
            if (-not $env:DA_USER_PASS) {
                throw "Startpassord mangler (DA_USER_PASS ikke satt)."
            }
            $secPass = ConvertTo-SecureString $env:DA_USER_PASS -AsPlainText -Force

            $targetOu = if ($OuDn -and $OuDn.Trim()) { $OuDn.Trim() } else { "CN=Users,$($dom.DistinguishedName)" }
            $fullName = if ($DisplayName -and $DisplayName.Trim()) { $DisplayName.Trim() } elseif ($GivenName -or $Surname) { "$GivenName $Surname".Trim() } else { $SamAccountName }
            $upn = if ($UserPrincipalName -and $UserPrincipalName.Trim()) { $UserPrincipalName.Trim() } else { "$SamAccountName@$($dom.DNSRoot)" }

            $newParams = @{
                Name                  = $fullName
                SamAccountName        = $SamAccountName
                UserPrincipalName     = $upn
                Path                  = $targetOu
                AccountPassword       = $secPass
                Enabled               = [bool]$Enabled
                ChangePasswordAtLogon = [bool]$MustChangePassword
            }
            if ($GivenName)   { $newParams["GivenName"]    = $GivenName }
            if ($Surname)     { $newParams["Surname"]      = $Surname }
            if ($fullName)    { $newParams["DisplayName"]  = $fullName }
            if ($Email)       { $newParams["EmailAddress"] = $Email }
            if ($Title)       { $newParams["Title"]        = $Title }
            if ($Department)  { $newParams["Department"]   = $Department }
            if ($Phone)       { $newParams["OfficePhone"]  = $Phone }
            if ($Description) { $newParams["Description"]  = $Description }
            if ($expDateObj)  { $newParams["AccountExpirationDate"] = $expDateObj }
            if ($cred)        { $newParams["Credential"]   = $cred }

            New-ADUser @newParams

            $groupWarnings = @()
            if ($Groups -and $Groups.Trim()) {
                foreach ($g in ($Groups -split ",")) {
                    $gn = $g.Trim()
                    if (-not $gn) { continue }
                    try {
                        Add-ADGroupMember -Identity $gn -Members $SamAccountName @adParams
                    } catch {
                        $groupWarnings += "${gn}: $($_.Exception.Message)"
                    }
                }
            }

            $u = Get-ADUser -Identity $SamAccountName @adParams
            $result.distinguished_name = $u.DistinguishedName
            $result.ok = $true
            $result.message = "Bruker $SamAccountName opprettet i AD."
            if ($groupWarnings.Count -gt 0) {
                $result.message += " Gruppe-advarsel: $($groupWarnings -join '; ')"
            }
        }

        "update" {
            $u = Get-ADUser -Identity $SamAccountName -Properties MemberOf, DisplayName, GivenName, Surname, Mail, Title, Department, OfficePhone, Description, AccountExpirationDate @adParams

            $setParams = @{ Identity = $u.DistinguishedName }
            if ($cred) { $setParams["Credential"] = $cred }

            $replaceHash = @{}
            $clearList = @()

            if ($DisplayName) { $setParams["DisplayName"] = $DisplayName }
            if ($GivenName)   { $setParams["GivenName"]   = $GivenName }
            if ($Surname)     { $setParams["Surname"]     = $Surname }
            if ($Email)       { $setParams["EmailAddress"] = $Email } else { $clearList += "mail" }
            if ($Title)       { $setParams["Title"]       = $Title } else { $clearList += "title" }
            if ($Department)  { $setParams["Department"]  = $Department } else { $clearList += "department" }
            if ($Phone)       { $setParams["OfficePhone"] = $Phone } else { $clearList += "telephoneNumber" }
            if ($Description) { $setParams["Description"] = $Description } else { $clearList += "description" }
            if ($UserPrincipalName) { $setParams["UserPrincipalName"] = $UserPrincipalName }

            if ($expDateObj) {
                $setParams["AccountExpirationDate"] = $expDateObj
            } elseif ($ClearEndDate) {
                $setParams["AccountExpirationDate"] = $null
            }

            if ($clearList.Count -gt 0) {
                $setParams["Clear"] = $clearList
            }

            Set-ADUser @setParams

            # Flytt OU hvis endret
            $currentParent = ""
            if ($u.DistinguishedName -match '^CN=[^,]+,(.+)$') { $currentParent = $matches[1] }
            if ($OuDn -and $OuDn.Trim() -and ($OuDn.Trim() -ne $currentParent)) {
                Move-ADObject -Identity $u.DistinguishedName -TargetPath $OuDn.Trim() @adParams
                $u = Get-ADUser -Identity $SamAccountName -Properties MemberOf @adParams
            }

            # Synk grupper hvis oppgitt
            $desiredGroups = @()
            if ($Groups -and $Groups.Trim()) {
                $desiredGroups = @($Groups -split "," | ForEach-Object { $_.Trim() } | Where-Object { $_ })
            }

            $currentGroupNames = @()
            foreach ($gDn in $u.MemberOf) {
                try {
                    $grpObj = Get-ADGroup -Identity $gDn @adParams
                    $currentGroupNames += $grpObj.Name
                } catch {}
            }

            foreach ($gName in $desiredGroups) {
                if ($currentGroupNames -notcontains $gName) {
                    try { Add-ADGroupMember -Identity $gName -Members $SamAccountName @adParams } catch {}
                }
            }
            foreach ($cName in $currentGroupNames) {
                if ($cName -eq "Domain Users") { continue }
                if ($desiredGroups -notcontains $cName) {
                    try { Remove-ADGroupMember -Identity $cName -Members $SamAccountName -Confirm:$false @adParams } catch {}
                }
            }

            $uAfter = Get-ADUser -Identity $SamAccountName @adParams
            $result.distinguished_name = $uAfter.DistinguishedName
            $result.ok = $true
            $result.message = "Bruker $SamAccountName oppdatert i AD."
        }

        "enable" {
            Enable-ADAccount -Identity $SamAccountName @adParams
            $u = Get-ADUser -Identity $SamAccountName @adParams
            $result.distinguished_name = $u.DistinguishedName
            $result.ok = $true
            $result.message = "Bruker $SamAccountName aktivert i AD."
        }

        "disable" {
            Disable-ADAccount -Identity $SamAccountName @adParams
            $u = Get-ADUser -Identity $SamAccountName -Properties MemberOf @adParams

            if ($ClearGroups -and $u.MemberOf) {
                foreach ($gDn in $u.MemberOf) {
                    try {
                        $grpObj = Get-ADGroup -Identity $gDn @adParams
                        if ($grpObj.Name -eq "Domain Users") { continue }
                        Remove-ADGroupMember -Identity $grpObj.DistinguishedName -Members $SamAccountName -Confirm:$false @adParams
                    } catch {}
                }
            }

            if ($MoveToOuDn -and $MoveToOuDn.Trim()) {
                $currentParent = ""
                if ($u.DistinguishedName -match '^CN=[^,]+,(.+)$') { $currentParent = $matches[1] }
                if ($MoveToOuDn.Trim() -ne $currentParent) {
                    Move-ADObject -Identity $u.DistinguishedName -TargetPath $MoveToOuDn.Trim() @adParams
                    $u = Get-ADUser -Identity $SamAccountName @adParams
                }
            }

            $result.distinguished_name = $u.DistinguishedName
            $result.ok = $true
            $result.message = "Bruker $SamAccountName deaktivert i AD."
        }

        "unlock" {
            Unlock-ADAccount -Identity $SamAccountName @adParams
            $u = Get-ADUser -Identity $SamAccountName @adParams
            $result.distinguished_name = $u.DistinguishedName
            $result.ok = $true
            $result.message = "Bruker $SamAccountName låst opp."
        }

        "reset_password" {
            if (-not $env:DA_USER_PASS) {
                throw "Nytt passord mangler (DA_USER_PASS ikke satt)."
            }
            $secPass = ConvertTo-SecureString $env:DA_USER_PASS -AsPlainText -Force
            Set-ADAccountPassword -Identity $SamAccountName -Reset -NewPassword $secPass @adParams
            if ($MustChangePassword) {
                Set-ADUser -Identity $SamAccountName -ChangePasswordAtLogon $true @adParams
            }
            $u = Get-ADUser -Identity $SamAccountName @adParams
            $result.distinguished_name = $u.DistinguishedName
            $result.ok = $true
            $result.message = "Passord tilbakestilt for $SamAccountName."
        }
    }
} catch {
    $result.ok = $false
    $result.error = $_.Exception.Message
}

$result | ConvertTo-Json -Depth 4
