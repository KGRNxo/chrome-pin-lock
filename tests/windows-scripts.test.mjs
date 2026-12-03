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

test('install-store-windows.ps1 enforces CWS forcelist, DevTools lock, and profile/incognito policies', () => {
  const src = fs.readFileSync(path.join(ROOT, 'windows/install-store-windows.ps1'), 'utf8');
  const cmd = fs.readFileSync(path.join(ROOT, 'windows/install-store-windows.cmd'), 'utf8');

  assert.match(src, /WindowsBuiltInRole\]::Administrator/);
  assert.match(src, /https:\/\/clients2\.google\.com\/service\/update2\/crx/);
  assert.match(src, /'ExtensionDeveloperModeSettings'\s+-Value\s+1/);
  assert.match(src, /'DeveloperToolsAvailability'\s+-Value\s+\$devToolsValue/);
  assert.match(src, /'IncognitoModeAvailability'\s+-Value\s+1/);
  assert.match(src, /'BrowserGuestModeEnabled'\s+-Value\s+0/);
  assert.match(src, /'BrowserAddPersonEnabled'\s+-Value\s+0/);
  assert.match(src, /'ProfilePickerOnStartupAvailability'\s+-Value\s+1/);
  assert.match(src, /store-config\.txt/);
  assert.match(cmd, /install-store-windows\.ps1/);
  assert.match(cmd, /-Verb RunAs/);
});

test('CWS store assets meet exact PNG dimensions and 24-bit RGB no-alpha spec', () => {
  function readPngIhdr(filePath) {
    const buf = fs.readFileSync(filePath);
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${filePath} must be PNG`);
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
      bitDepth: buf.readUInt8(24),
      colorType: buf.readUInt8(25),
    };
  }

  const icon = readPngIhdr(path.join(ROOT, 'store/assets/store-icon-128.png'));
  assert.equal(icon.width, 128);
  assert.equal(icon.height, 128);

  for (const shot of [
    'screenshot-1-lock-screen.png',
    'screenshot-2-pin-setup.png',
    'screenshot-3-settings.png',
  ]) {
    const ihdr = readPngIhdr(path.join(ROOT, 'store/assets', shot));
    assert.equal(ihdr.width, 1280, `${shot} width must be 1280`);
    assert.equal(ihdr.height, 800, `${shot} height must be 800`);
    assert.equal(ihdr.bitDepth, 8, `${shot} bitDepth must be 8`);
    assert.equal(ihdr.colorType, 2, `${shot} must be 24-bit RGB without alpha (colorType=2)`);
  }
});

test('CWS listing summaries and privacy policy meet store limits', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.ok(manifest.name.length <= 75);
  assert.ok(manifest.description.length <= 132);
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['tabs', 'storage', 'idle']);
  assert.equal(manifest.host_permissions, undefined);

  assert.ok(fs.existsSync(path.join(ROOT, 'PRIVACY.md')));
  assert.ok(fs.existsSync(path.join(ROOT, 'store/LISTING-DE.md')));
  assert.ok(fs.existsSync(path.join(ROOT, 'store/LISTING-EN.md')));
  assert.ok(fs.existsSync(path.join(ROOT, 'store/CWS-SUBMISSION-CHECKLIST.md')));
});

test('package.sh produces both clean CWS upload ZIP and full local Windows ZIP', () => {
  execFileSync('bash', [path.join(ROOT, 'scripts/package.sh')], { cwd: ROOT });

  const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const cwsZip = path.join(ROOT, `dist/chrome-pin-lock-cws-v${version}.zip`);
  const localZip = path.join(ROOT, `dist/chrome-pin-lock-v${version}.zip`);
  assert.ok(fs.existsSync(cwsZip));
  assert.ok(fs.existsSync(localZip));

  const cwsListing = execFileSync('unzip', ['-Z1', cwsZip], { encoding: 'utf8' }).trim().split('\n');
  assert.equal(cwsListing.length, 13, 'CWS ZIP should contain strictly the 13 extension runtime files');
  assert.ok(cwsListing.includes('manifest.json'));
  assert.ok(!cwsListing.some((f) => f.startsWith('windows/') || f.endsWith('.md') || f.endsWith('.ps1')));

  const localListing = execFileSync('unzip', ['-Z1', localZip], { encoding: 'utf8' }).trim().split('\n');
  for (const required of [
    'manifest.json',
    'background.js',
    'lock.html',
    'options.html',
    'PRIVACY.md',
    'WINDOWS-INSTALLATION.md',
    'windows/install-store-windows.ps1',
    'windows/install-store-windows.cmd',
    'windows/store-config.txt',
    'windows/install-windows.ps1',
    'windows/install-windows.cmd',
    'windows/uninstall-windows.ps1',
    'windows/uninstall-windows.cmd',
    'windows/updates.xml.template',
  ]) {
    assert.ok(localListing.includes(required), `Local ZIP missing required file: ${required}`);
  }
});
