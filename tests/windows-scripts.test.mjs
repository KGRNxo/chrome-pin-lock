import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('install-windows.ps1 enforces exact Chrome Enterprise policies and safe defaults', () => {
  const src = fs.readFileSync(path.join(ROOT, 'windows/install-windows.ps1'), 'utf8');

  // Must require Administrator privileges
  assert.match(src, /WindowsBuiltInRole\]::Administrator/);

  // Must use language-independent Windows SIDs for NTFS ACL hardening
  assert.match(src, /\*S-1-5-18:\(OI\)\(CI\)F/);
  assert.match(src, /\*S-1-5-32-544:\(OI\)\(CI\)F/);
  assert.match(src, /\*S-1-5-32-545:\(OI\)\(CI\)RX/);

  // Exact Chrome policy registry path and verified DWORD values
  assert.match(src, /HKLM:\\SOFTWARE\\Policies\\Google\\Chrome/);
  assert.match(src, /'IncognitoModeAvailability'\s+-Value\s+1/);
  assert.match(src, /'BrowserGuestModeEnabled'\s+-Value\s+0/);
  assert.match(src, /'BrowserAddPersonEnabled'\s+-Value\s+0/);
  assert.match(src, /'ProfilePickerOnStartupAvailability'\s+-Value\s+1/);

  // Force-install validation: 32-char a-p ExtensionId and http(s):// only (no file://)
  assert.match(src, /\^\[a-p\]\{32\}\$/);
  assert.match(src, /\^https\?:\/\//);

  // ExtensionDeveloperModeSettings = 1 must be gated behind $useForceInstall
  const forceBlockIdx = src.indexOf('if ($useForceInstall)');
  const devModeIdx = src.indexOf("'ExtensionDeveloperModeSettings'");
  assert.ok(forceBlockIdx > 0 && devModeIdx > forceBlockIdx);
});

test('uninstall-windows.ps1 removes only PIN-Sperre policies and preserves foreign forcelist entries', () => {
  const src = fs.readFileSync(path.join(ROOT, 'windows/uninstall-windows.ps1'), 'utf8');

  assert.match(src, /WindowsBuiltInRole\]::Administrator/);
  assert.match(src, /install-state\.json/);
  assert.match(src, /\$targetExtensionId;\*/);
  assert.match(src, /Remove-ItemProperty/);
  // Must not blindly wipe the entire ExtensionInstallForcelist key when other entries remain
  assert.match(src, /\$remaining\.Count -eq 0/);
});

test('CMD wrappers elevate via RunAs and invoke corresponding .ps1 scripts cleanly', () => {
  const installCmd = fs.readFileSync(path.join(ROOT, 'windows/install-windows.cmd'), 'utf8');
  const uninstallCmd = fs.readFileSync(path.join(ROOT, 'windows/uninstall-windows.cmd'), 'utf8');

  assert.match(installCmd, /install-windows\.ps1/);
  assert.match(installCmd, /-Verb RunAs/);
  assert.match(uninstallCmd, /uninstall-windows\.ps1/);
  assert.match(uninstallCmd, /-Verb RunAs/);
});

test('updates.xml.template is valid update manifest XML matching manifest version', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const xml = fs.readFileSync(path.join(ROOT, 'windows/updates.xml.template'), 'utf8');

  assert.match(xml, /<gupdate[^>]+protocol='2\.0'/);
  assert.match(xml, new RegExp(`version='${manifest.version.replace(/\./g, '\\.')}'`));
  assert.match(xml, /codebase='https:\/\//);
});

test('package.sh produces a complete ZIP with manifest.json at root and Windows scripts included', () => {
  execFileSync('bash', [path.join(ROOT, 'scripts/package.sh')], { cwd: ROOT });
  const zipPath = path.join(ROOT, 'dist/chrome-pin-lock-v1.0.0.zip');
  assert.ok(fs.existsSync(zipPath));

  const listing = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' })
    .trim()
    .split('\n');

  for (const required of [
    'manifest.json',
    'background.js',
    'lock.html',
    'options.html',
    'WINDOWS-INSTALLATION.md',
    'windows/install-windows.ps1',
    'windows/install-windows.cmd',
    'windows/uninstall-windows.ps1',
    'windows/uninstall-windows.cmd',
    'windows/updates.xml.template',
  ]) {
    assert.ok(listing.includes(required), `ZIP missing required file: ${required}`);
  }
});
