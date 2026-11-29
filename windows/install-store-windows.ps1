<#
.SYNOPSIS
    Administrative Windows-Installation der Chrome-PIN-Sperre über die offizielle Chrome-Web-Store-ID.

.DESCRIPTION
    Erzwingt die Installation der (auch nicht gelisteten) Chrome-Web-Store-Erweiterung über
    HKLM\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist mit der offiziellen
    Chrome-Web-Store-Update-URL (https://clients2.google.com/service/update2/crx).

    Zusätzliche Absicherung gegen Umgehung und Manipulation:
    - ExtensionInstallForcelist       : Verhindert Deaktivierung & Deinstallation durch Standardbenutzer
    - ExtensionDeveloperModeSettings=1: Sperrt den Entwicklermodus unter chrome://extensions
    - DeveloperToolsAvailability=0    : Sperrt DevTools/Konsole/Debugger für erzwungene Erweiterungen
                                        (verhindert In-Browser-Manipulation von chrome.storage.local)
    - IncognitoModeAvailability=1     : Deaktiviert Inkognitomodus
    - BrowserGuestModeEnabled=0       : Deaktiviert Gastmodus
    - BrowserAddPersonEnabled=0       : Deaktiviert zusätzliche Browserprofile
    - ProfilePickerOnStartupAvailability=1 : Deaktiviert Profilauswahl beim Start

.EXAMPLE
    .\install-store-windows.ps1 -ExtensionId "abcdefghijklmnopabcdefghijklmnop"
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$ExtensionId = '',

    [Parameter(Mandatory = $false)]
    [string]$InstallDir = "$env:ProgramFiles\ChromePinLock",

    [Parameter(Mandatory = $false)]
    [switch]$BlockAllDevTools
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$CWS_UPDATE_URL = 'https://clients2.google.com/service/update2/crx'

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

function Resolve-ExtensionId {
    param([string]$ProvidedId, [string]$ScriptDir)

    $id = $ProvidedId.Trim().ToLowerInvariant()
    if (-not [string]::IsNullOrWhiteSpace($id)) {
        return $id
    }

    $cfgPath = Join-Path $ScriptDir 'store-config.txt'
    if (Test-Path -Path $cfgPath) {
        foreach ($line in (Get-Content -Path $cfgPath -Encoding UTF8)) {
            $trimmed = $line.Trim()
            if ($trimmed -match '^EXTENSION_ID\s*=\s*([a-pA-P]{32})$') {
                return $Matches[1].ToLowerInvariant()
            }
        }
    }

    Write-Host ''
    Write-Host 'Bitte die offizielle 32-stellige Chrome-Web-Store-Erweiterungs-ID eingeben' -ForegroundColor Cyan
    Write-Host '(zu finden in der Store-URL: https://chromewebstore.google.com/detail/.../<ID>):'
    $inputId = (Read-Host 'Extension-ID').Trim().ToLowerInvariant()
    return $inputId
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

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$resolvedId = Resolve-ExtensionId -ProvidedId $ExtensionId -ScriptDir $scriptRoot

if ($resolvedId -notmatch '^[a-p]{32}$') {
    throw "Ungültige Chrome-Web-Store-Erweiterungs-ID '$resolvedId'. Erwartet werden genau 32 Kleinbuchstaben (a-p)."
}

$policyRoot = 'HKLM:\SOFTWARE\Policies\Google\Chrome'
$forcelistPath = Join-Path $policyRoot 'ExtensionInstallForcelist'

$devToolsValue = if ($BlockAllDevTools) { 2 } else { 0 }

$forcelistSlot = Add-ExtensionForceListEntry -ForcelistPath $forcelistPath -Id $resolvedId -Url $CWS_UPDATE_URL
Set-RegistryDword -Path $policyRoot -Name 'ExtensionDeveloperModeSettings' -Value 1
Set-RegistryDword -Path $policyRoot -Name 'DeveloperToolsAvailability' -Value $devToolsValue
Set-RegistryDword -Path $policyRoot -Name 'IncognitoModeAvailability' -Value 1
Set-RegistryDword -Path $policyRoot -Name 'BrowserGuestModeEnabled' -Value 0
Set-RegistryDword -Path $policyRoot -Name 'BrowserAddPersonEnabled' -Value 0
Set-RegistryDword -Path $policyRoot -Name 'ProfilePickerOnStartupAvailability' -Value 1

$appliedPolicies = @(
    'ExtensionDeveloperModeSettings',
    'DeveloperToolsAvailability',
    'IncognitoModeAvailability',
    'BrowserGuestModeEnabled',
    'BrowserAddPersonEnabled',
    'ProfilePickerOnStartupAvailability'
)

New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
& icacls.exe $InstallDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw 'NTFS-Berechtigungen für den Statusordner konnten über icacls nicht gesetzt werden.'
}

$state = @{
    mode            = 'chrome-web-store'
    installedAt     = (Get-Date).ToString('o')
    installDir      = $InstallDir
    policyRoot      = $policyRoot
    appliedPolicies = $appliedPolicies
    extensionId     = $resolvedId
    updateUrl       = $CWS_UPDATE_URL
    forcelistSlot   = $forcelistSlot
}

$statePath = Join-Path $InstallDir 'install-state.json'
$state | ConvertTo-Json -Depth 4 | Set-Content -Path $statePath -Encoding UTF8

$isManaged = Test-DeviceExternallyManaged

Write-Host ''
Write-Host '=== PIN-Sperre: Chrome-Web-Store-Installation abgeschlossen ===' -ForegroundColor Green
Write-Host 'Gesetzte Chrome-Enterprise-Richtlinien (HKLM):'
Write-Host "  - ExtensionInstallForcelist[$forcelistSlot] = $resolvedId;$CWS_UPDATE_URL"
Write-Host '  - ExtensionDeveloperModeSettings     = 1 (Entwicklermodus deaktiviert)'
Write-Host "  - DeveloperToolsAvailability         = $devToolsValue (DevTools auf erzwungenen Erweiterungen gesperrt)"
Write-Host '  - IncognitoModeAvailability          = 1 (Inkognitomodus deaktiviert)'
Write-Host '  - BrowserGuestModeEnabled            = 0 (Gastmodus deaktiviert)'
Write-Host '  - BrowserAddPersonEnabled            = 0 (Neue Profile deaktiviert)'
Write-Host '  - ProfilePickerOnStartupAvailability = 1 (Profilauswahl deaktiviert)'

if (-not $isManaged) {
    Write-Host ''
    Write-Warning 'Hinweis: Dieses Windows-Gerät ist laut Systemprüfung nicht in Active Directory, Microsoft Entra ID, MDM oder Chrome Enterprise Core (kostenlos) eingebunden. Auf nicht-verwalteten Standalone-PCs kann Chrome sensible Richtlinien wie ExtensionInstallForcelist ignorieren. Prüfe den tatsächlichen Status nach dem Chrome-Neustart unter chrome://policy.'
}

Write-Host ''
Write-Host 'Nächster Schritt:'
Write-Host '  1. Alle Chrome-Fenster vollständig schließen und Chrome neu starten.'
Write-Host '  2. Chrome installiert PIN-Sperre automatisch aus dem Chrome Web Store.'
Write-Host '  3. Status unter chrome://policy und chrome://extensions prüfen.'
Write-Host '  4. Zum Entfernen später windows\uninstall-windows.cmd als Administrator ausführen.'
