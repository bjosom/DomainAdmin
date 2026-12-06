# Invoke-WingetSearch.ps1
# Søker i winget-katalogen etter tilgjengelige pakker
# Kjøres lokalt på admin-maskinen og returnerer JSON

param(
    [Parameter(Mandatory)]
    [string]$Query,
    [int]$MaxResults = 50
)

function Parse-WingetOutput {
    param([string[]]$Lines)

    # Finn header-linjen (inneholder Id, Name, etc.)
    $headerIndex = -1
    for ($i = 0; $i -lt $Lines.Count; $i++) {
        if ($Lines[$i] -match '^\s*Name\s+Id\s+Version') {
            $headerIndex = $i
            break
        }
    }
    if ($headerIndex -lt 0) { return @() }

    $header = $Lines[$headerIndex]
    # Finn kolonneposisjoner
    $namePos      = $header.IndexOf('Name')
    $idPos        = $header.IndexOf('Id')
    $versionPos   = $header.IndexOf('Version')
    $matchPos     = $header.IndexOf('Match')
    $sourcePos    = $header.IndexOf('Source')

    $results = @()
    # Hopp over separator-linjen etter header
    $dataStart = $headerIndex + 2

    for ($i = $dataStart; $i -lt $Lines.Count; $i++) {
        $line = $Lines[$i]
        if ($line.Trim() -eq '' -or $line -match '^\d+ packages found') { break }

        try {
            $name    = if ($idPos   -gt $namePos)    { $line.Substring($namePos,    $idPos    - $namePos).Trim() } else { $line.Trim() }
            $id      = if ($versionPos -gt $idPos)   { $line.Substring($idPos,      $versionPos - $idPos).Trim() } else { '' }
            $version = if ($matchPos -gt $versionPos){ $line.Substring($versionPos, $matchPos - $versionPos).Trim() } else {
                        if ($sourcePos -gt $versionPos){ $line.Substring($versionPos, $sourcePos - $versionPos).Trim() }
                        else { $line.Substring($versionPos).Trim() }
                       }
            $source  = if ($sourcePos -gt 0 -and $line.Length -gt $sourcePos) { $line.Substring($sourcePos).Trim() } else { 'winget' }

            if ($name -and $id) {
                $results += [ordered]@{
                    name    = $name
                    id      = $id
                    version = $version
                    source  = $source
                }
            }
        } catch { continue }
    }

    return $results
}

try {
    # winget trenger $env:LOCALAPPDATA for å kjøre
    $rawLines = (winget search --query $Query --accept-source-agreements --disable-interactivity 2>&1) -split "`n"
    $results  = Parse-WingetOutput -Lines $rawLines

    if ($results.Count -gt $MaxResults) {
        $results = $results[0..($MaxResults - 1)]
    }

    [PSCustomObject]@{
        query   = $Query
        count   = $results.Count
        results = $results
    } | ConvertTo-Json -Depth 5
} catch {
    [PSCustomObject]@{
        query   = $Query
        count   = 0
        results = @()
        error   = $_.Exception.Message
    } | ConvertTo-Json -Depth 3
}
