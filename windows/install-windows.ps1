<#
.SYNOPSIS
    Administrative Windows-Installation und Chrome-Enterprise-Absicherung für PIN-Sperre.

.DESCRIPTION
    - Kopiert die Erweiterung nach %ProgramFiles%\ChromePinLock\extension und härtet NTFS-Rechte
      (Standardbenutzer: nur Lesen/Ausführen; Administratoren/SYSTEM: Vollzugriff).
    - Setzt Chrome-Enterprise-Richtlinien unter HKLM\SOFTWARE\Policies\Google\Chrome gegen
      Inkognitomodus, Gastmodus, zusätzliche Profile und Profilauswahl beim Start.
    - Optional (für AD-/Entra-ID-/MDM-/CBCM-verwaltete Windows-Geräte): erzwingt die Erweiterung
      über ExtensionInstallForcelist (-ExtensionId und -UpdateUrl) und sperrt den Entwicklermodus,
      sodass Standardbenutzer die Erweiterung weder deaktivieren noch deinstallieren können.

.EXAMPLE
    .\install-windows.ps1
    Installiert Dateien mit NTFS-Schutz und setzt Profil-/Inkognito-/Gast-Richtlinien.

.EXAMPLE
    .\install-windows.ps1 -ExtensionId "abcdefghijklmnopabcdefghijklmnop" -UpdateUrl "https://intranet.example.local/chrome-pin-lock/updates.xml"
    Installiert zusätzlich die erzwingende Chrome-Richtlinie (ExtensionInstallForcelist) und sperrt den Entwicklermodus.
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$InstallDir = "$env:ProgramFiles\ChromePinLock",

    [Parameter(Mandatory = $false)]
    [string]$ExtensionId = '',

    [Parameter(Mandatory = $false)]
    [string]$UpdateUrl = '',

    [Parameter(Mandatory = $false)]
    [switch]$AllowDeveloperMode
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Assert-Administrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Dieses Skript muss als Administrator ausgeführt werden.'
    }
}

function Test-DeviceExternallyManaged {
    try {
        $cs = Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction SilentlyContinue
        if ($cs -and $cs.PartOfDomain) {
            return $true
        }
    } catch { }

    try {
        $dsreg = & dsregcmd.exe /status 2>$null
        if ($dsreg -match 'AzureAdJoined\s*:\s*YES' -or $dsreg -match 'DomainJoined\s*:\s*YES') {
            return $true
        }
    } catch { }

    try {
        $enrollments = Get-ChildItem -Path 'HKLM:\SOFTWARE\Microsoft\Enrollments' -ErrorAction SilentlyContinue
        foreach ($item in $enrollments) {
            $props = Get-ItemProperty -Path $item.PSPath -ErrorAction SilentlyContinue
            if ($props -and $props.PSObject.Properties['UPN'] -and $props.UPN) {
                return $true
            }
        }
    } catch { }

    try {
        $cbcm = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Policies\Google\Chrome' -Name 'CloudManagementEnrollmentToken' -ErrorAction SilentlyContinue
        if ($cbcm -and $cbcm.CloudManagementEnrollmentToken) {
            return $true
        }
    } catch { }

    return $false
}

function Validate-ForceInstallParams {
    param([string]$Id, [string]$Url)

    $hasId = -not [string]::IsNullOrWhiteSpace($Id)
    $hasUrl = -not [string]::IsNullOrWhiteSpace($Url)

    if ($hasId -xor $hasUrl) {
        throw 'Für die erzwungene Installation müssen sowohl -ExtensionId als auch -UpdateUrl angegeben werden.'
    }
    if (-not $hasId) {
        return $false
    }
    if ($Id -notmatch '^[a-p]{32}$') {
        throw "Ungültige ExtensionId '$Id'. Erwartet werden genau 32 Kleinbuchstaben (a-p)."
    }
    if ($Url -notmatch '^https?://') {
        throw "Ungültige UpdateUrl '$Url'. Chrome unterstützt in ExtensionInstallForcelist nur http:// oder https:// (keine file://-Pfade)."
    }
    return $true
}

function Set-RegistryDword {
    param([string]$Path, [string]$Name, [int]$Value)
    if (-not (Test-Path -Path $Path)) {
        New-Item -Path $Path -Force | Out-Null
    }
    New-ItemProperty -Path $Path -Name $Name -Value $Value -PropertyType DWord -Force | Out-Null
}

function Add-ExtensionForceListEntry {
    param([string]$ForcelistPath, [string]$Id, [string]$Url)

    if (-not (Test-Path -Path $ForcelistPath)) {
        New-Item -Path $ForcelistPath -Force | Out-Null
    }

    $entryValue = "$Id;$Url"
    $existingProps = Get-ItemProperty -Path $ForcelistPath -ErrorAction SilentlyContinue
    $usedIndices = New-Object System.Collections.Generic.List[int]

    if ($existingProps) {
        foreach ($prop in $existingProps.PSObject.Properties) {
            if ($prop.Name -match '^\d+$') {
                $val = [string]$prop.Value
                if ($val -like "$Id;*") {
                    Set-ItemProperty -Path $ForcelistPath -Name $prop.Name -Value $entryValue
                    return $prop.Name
                }
                [void]$usedIndices.Add([int]$prop.Name)
            }
        }
    }

    $nextIndex = 1
    while ($usedIndices.Contains($nextIndex)) {
        $nextIndex++
    }
    New-ItemProperty -Path $ForcelistPath -Name ([string]$nextIndex) -Value $entryValue -PropertyType String -Force | Out-Null
    return [string]$nextIndex
}

Assert-Administrator

$useForceInstall = Validate-ForceInstallParams -Id $ExtensionId -Url $UpdateUrl
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$sourceRoot = Split-Path -Parent $scriptRoot

if (-not (Test-Path -Path (Join-Path $sourceRoot 'manifest.json'))) {
    throw "manifest.json nicht gefunden in '$sourceRoot'. Bitte das Skript aus dem entpackten Erweiterungspaket starten."
}

$targetExtDir = Join-Path $InstallDir 'extension'
New-Item -ItemType Directory -Path $targetExtDir -Force | Out-Null

$filesToCopy = @(
    'manifest.json',
    'background.js',
    'lock.html',
    'lock.js',
    'options.html',
    'options.js',
    'styles.css'
)

foreach ($file in $filesToCopy) {
    Copy-Item -Path (Join-Path $sourceRoot $file) -Destination (Join-Path $targetExtDir $file) -Force
}

foreach ($dir in @('lib', 'icons')) {
    $destSub = Join-Path $targetExtDir $dir
    if (Test-Path -Path $destSub) {
        Remove-Item -Path $destSub -Recurse -Force
    }
    Copy-Item -Path (Join-Path $sourceRoot $dir) -Destination $destSub -Recurse -Force
}

# NTFS-Rechte härten (sprachunabhängige SIDs: SYSTEM, Administratoren Vollzugriff; Standardbenutzer nur Lesen/Ausführen).
& icacls.exe $InstallDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw 'NTFS-Berechtigungen konnten über icacls nicht gesetzt werden.'
}

$policyRoot = 'HKLM:\SOFTWARE\Policies\Google\Chrome'
$forcelistPath = Join-Path $policyRoot 'ExtensionInstallForcelist'

# Basis-Richtlinien gegen Inkognito, Gastmodus, zusätzliche Profile und Profilauswahl beim Start
Set-RegistryDword -Path $policyRoot -Name 'IncognitoModeAvailability' -Value 1
Set-RegistryDword -Path $policyRoot -Name 'BrowserGuestModeEnabled' -Value 0
Set-RegistryDword -Path $policyRoot -Name 'BrowserAddPersonEnabled' -Value 0
Set-RegistryDword -Path $policyRoot -Name 'ProfilePickerOnStartupAvailability' -Value 1

$appliedPolicies = @(
    'IncognitoModeAvailability',
    'BrowserGuestModeEnabled',
    'BrowserAddPersonEnabled',
    'ProfilePickerOnStartupAvailability'
)

$forcelistSlot = $null
if ($useForceInstall) {
    $forcelistSlot = Add-ExtensionForceListEntry -ForcelistPath $forcelistPath -Id $ExtensionId -Url $UpdateUrl
    if (-not $AllowDeveloperMode) {
        Set-RegistryDword -Path $policyRoot -Name 'ExtensionDeveloperModeSettings' -Value 1
        $appliedPolicies += 'ExtensionDeveloperModeSettings'
    }
}

$state = @{
    installedAt     = (Get-Date).ToString('o')
    installDir      = $InstallDir
    extensionDir    = $targetExtDir
    policyRoot      = $policyRoot
    appliedPolicies = $appliedPolicies
    extensionId     = $(if ($useForceInstall) { $ExtensionId } else { $null })
    forcelistSlot   = $forcelistSlot
}

$statePath = Join-Path $InstallDir 'install-state.json'
$state | ConvertTo-Json -Depth 4 | Set-Content -Path $statePath -Encoding UTF8

$isManaged = Test-DeviceExternallyManaged

Write-Host ''
Write-Host '=== PIN-Sperre: Windows-Installation abgeschlossen ===' -ForegroundColor Green
Write-Host "Installationsordner (schreibgeschützt für Standardbenutzer): $targetExtDir"
Write-Host 'Gesetzte Chrome-Richtlinien (HKLM):'
Write-Host '  - IncognitoModeAvailability = 1 (Inkognitomodus deaktiviert)'
Write-Host '  - BrowserGuestModeEnabled   = 0 (Gastmodus deaktiviert)'
Write-Host '  - BrowserAddPersonEnabled   = 0 (Neue Profile deaktiviert)'
Write-Host '  - ProfilePickerOnStartupAvailability = 1 (Profilauswahl deaktiviert)'

if ($useForceInstall) {
    Write-Host "  - ExtensionInstallForcelist[$forcelistSlot] = $ExtensionId;$UpdateUrl"
    if (-not $AllowDeveloperMode) {
        Write-Host '  - ExtensionDeveloperModeSettings = 1 (Entwicklermodus deaktiviert)'
    }
    if (-not $isManaged) {
        Write-Warning 'Dieses Windows-Gerät ist laut Systemprüfung nicht in Active Directory, Entra ID, MDM oder Chrome Enterprise Core eingebunden. Chrome ignoriert ExtensionInstallForcelist für externe Erweiterungen auf nicht-verwalteten Standalone-PCs. Prüfe den Status nach einem Chrome-Neustart unter chrome://policy.'
    }
} else {
    Write-Host ''
    Write-Host 'Nächster Schritt (Standalone-Installation):' -ForegroundColor Yellow
    Write-Host '  1. Chrome vollständig schließen und neu starten.'
    Write-Host '  2. chrome://extensions öffnen, Entwicklermodus aktivieren und'
    Write-Host "     'Entpackte Erweiterung laden' -> $targetExtDir auswählen."
    Write-Host '  3. Hinweis: Ohne AD/Entra-ID/MDM/CBCM und ExtensionInstallForcelist kann Chrome'
    Write-Host '     das Deaktivieren/Entfernen der Erweiterung durch den Benutzer technisch nicht sperren.'
}

Write-Host ''
Write-Host 'Bitte alle Chrome-Fenster vollständig schließen, neu starten und unter chrome://policy prüfen.'
