<#
.SYNOPSIS
    Administrative Deinstallation der Chrome-PIN-Sperre und Rücknahme der gesetzten Richtlinien.

.DESCRIPTION
    Entfernt die von install-windows.ps1 gesetzten Chrome-Enterprise-Richtlinien unter
    HKLM\SOFTWARE\Policies\Google\Chrome (ohne fremde Einträge in ExtensionInstallForcelist zu löschen)
    sowie den Installationsordner %ProgramFiles%\ChromePinLock.
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$InstallDir = "$env:ProgramFiles\ChromePinLock",

    [Parameter(Mandatory = $false)]
    [string]$ExtensionId = '',

    [Parameter(Mandatory = $false)]
    [switch]$Force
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

function Remove-RegistryValueIfPresent {
    param([string]$Path, [string]$Name)
    if (-not (Test-Path -Path $Path)) {
        return
    }
    $item = Get-ItemProperty -Path $Path -Name $Name -ErrorAction SilentlyContinue
    if ($null -ne $item) {
        Remove-ItemProperty -Path $Path -Name $Name -ErrorAction SilentlyContinue
    }
}

Assert-Administrator

$policyRoot = 'HKLM:\SOFTWARE\Policies\Google\Chrome'
$forcelistPath = Join-Path $policyRoot 'ExtensionInstallForcelist'
$statePath = Join-Path $InstallDir 'install-state.json'

$defaultPolicies = @(
    'IncognitoModeAvailability',
    'BrowserGuestModeEnabled',
    'BrowserAddPersonEnabled',
    'ProfilePickerOnStartupAvailability',
    'ExtensionDeveloperModeSettings',
    'DeveloperToolsAvailability'
)

$policiesToRemove = $defaultPolicies
$targetExtensionId = $ExtensionId

if (Test-Path -Path $statePath) {
    try {
        $state = Get-Content -Path $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
        if (-not $Force -and $state.appliedPolicies) {
            $policiesToRemove = @($state.appliedPolicies)
        }
        if ([string]::IsNullOrWhiteSpace($targetExtensionId) -and $state.extensionId) {
            $targetExtensionId = [string]$state.extensionId
        }
    } catch {
        Write-Warning "install-state.json konnte nicht gelesen werden; Standard-Richtlinien werden bereinigt."
    }
}

foreach ($name in $policiesToRemove) {
    Remove-RegistryValueIfPresent -Path $policyRoot -Name $name
}

if (-not [string]::IsNullOrWhiteSpace($targetExtensionId) -and (Test-Path -Path $forcelistPath)) {
    $props = Get-ItemProperty -Path $forcelistPath -ErrorAction SilentlyContinue
    if ($props) {
        foreach ($prop in $props.PSObject.Properties) {
            if ($prop.Name -match '^\d+$' -and ([string]$prop.Value) -like "$targetExtensionId;*") {
                Remove-ItemProperty -Path $forcelistPath -Name $prop.Name -ErrorAction SilentlyContinue
            }
        }
    }
    $forcelistKey = Get-Item -Path $forcelistPath -ErrorAction SilentlyContinue
    $remaining = if ($forcelistKey) { @($forcelistKey.Property) } else { @() }
    if ($remaining.Count -eq 0) {
        Remove-Item -Path $forcelistPath -Force -ErrorAction SilentlyContinue
    }
}

if (Test-Path -Path $InstallDir) {
    Remove-Item -Path $InstallDir -Recurse -Force
}

Write-Host ''
Write-Host '=== PIN-Sperre: Windows-Deinstallation abgeschlossen ===' -ForegroundColor Green
Write-Host 'Entfernte Chrome-Richtlinien und Programmdateien bereinigt.'
Write-Host 'Hinweis: Falls die Erweiterung zuvor manuell entpackt in Chrome geladen wurde,'
Write-Host '         entferne sie zusätzlich unter chrome://extensions.'
Write-Host 'Bitte alle Chrome-Fenster vollständig schließen und neu starten.'
