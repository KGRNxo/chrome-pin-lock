import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_DIR = path.resolve(__dirname, '..');

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    path.join(os.homedir(), 'Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
    path.join(os.homedir(), 'Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('No Chromium/Chrome binary found. Set CHROME_PATH.');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn, { timeout = 12_000, interval = 100, label = 'condition' } = {}) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) {
        return value;
      }
    } catch (err) {
      lastError = err;
    }
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.ws = null;
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', (err) => reject(err));
      ws.addEventListener('message', (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) {
            rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          } else {
            res(msg.result);
          }
        }
      });
    });
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
    }
    return res.result?.value;
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
    }
  }
}

function createFixturePages(baseDir) {
  const pagesDir = path.join(baseDir, 'pages');
  fs.mkdirSync(pagesDir, { recursive: true });
  const make = (name) => {
    const filePath = path.join(pagesDir, `${name}.html`);
    fs.writeFileSync(filePath, `<!doctype html><title>${name}</title><h1>${name}</h1>`);
    return pathToFileURL(filePath).href;
  };
  return {
    url1: make('page1'),
    url2: make('page2'),
    url3: make('page3'),
    hijackUrl: make('hijack'),
    newTabUrl: make('newtab-while-locked'),
    afterSwUrl: make('after-sw-restart'),
  };
}

class ChromeHarness {
  constructor(profileDir, port) {
    this.profileDir = profileDir;
    this.port = port;
    this.proc = null;
  }

  async launch(extraArgs = []) {
    const binary = findChromeBinary();
    const args = [
      `--user-data-dir=${this.profileDir}`,
      `--remote-debugging-port=${this.port}`,
      `--disable-extensions-except=${EXTENSION_DIR}`,
      `--load-extension=${EXTENSION_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-popup-blocking',
      '--window-size=1024,768',
      ...extraArgs,
    ];
    this.proc = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    await waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${this.port}/json/version`);
      return r.ok;
    }, { label: 'Chrome DevTools endpoint' });
  }

  async getTargets() {
    const r = await fetch(`http://127.0.0.1:${this.port}/json/list`);
    return r.json();
  }

  async connectTarget(target) {
    const client = new CDPClient(target.webSocketDebuggerUrl);
    await client.connect();
    await client.send('Runtime.enable');
    return client;
  }

  async connectServiceWorker(expectedExtId = null) {
    return waitFor(async () => {
      const targets = await this.getTargets();
      const swTargets = targets.filter(
        (t) => t.type === 'service_worker' && t.url.endsWith('/background.js')
      );
      for (const swTarget of swTargets) {
        const extId = new URL(swTarget.url).host;
        if (expectedExtId && extId !== expectedExtId) {
          continue;
        }
        const client = await this.connectTarget(swTarget);
        try {
          const name = await client.eval('chrome.runtime.getManifest().name');
          if (name === 'PIN-Sperre') {
            return { client, target: swTarget, extId };
          }
        } catch {
          // ignore non-matching component extension
        }
        client.close();
      }
      return null;
    }, { label: 'PIN-Sperre extension service worker' });
  }

  async shutdownCleanly() {
    if (!this.proc) {
      return;
    }
    try {
      this.proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try { this.proc.kill('SIGKILL'); } catch { /* ignore */ }
        resolve();
      }, 6000);
      this.proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    this.proc = null;
    await sleep(400);
  }

  enableSessionRestorePref() {
    const prefPath = path.join(this.profileDir, 'Default', 'Preferences');
    if (fs.existsSync(prefPath)) {
      const prefs = JSON.parse(fs.readFileSync(prefPath, 'utf8'));
      prefs.session = { ...(prefs.session || {}), restore_on_startup: 1 };
      fs.writeFileSync(prefPath, JSON.stringify(prefs));
    }
  }
}

test('full E2E suite in real Chromium: setup, multi-window lock/unlock, backoff, settings, SW restart, browser restart + session restore', { timeout: 90_000 }, async () => {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-pin-lock-e2e-'));
  const fixtures = createFixturePages(profileDir);
  const { url1, url2, url3, hijackUrl, newTabUrl, afterSwUrl } = fixtures;
  const port = 9333 + Math.floor(Math.random() * 400);
  const chrome = new ChromeHarness(profileDir, port);

  // Enable Chrome Session Restore ("Continue where you left off") in profile Preferences.
  const defaultDir = path.join(profileDir, 'Default');
  fs.mkdirSync(defaultDir, { recursive: true });
  fs.writeFileSync(
    path.join(defaultDir, 'Preferences'),
    JSON.stringify({ session: { restore_on_startup: 1 } })
  );

  try {
    // 1. First launch -> auto-opens lock.html in setup mode
    await chrome.launch();
    let { client: sw, extId } = await chrome.connectServiceWorker();
    const lockBase = `chrome-extension://${extId}/lock.html`;
    const gateUrl = `${lockBase}?gate=1`;
    const isLockedUrl = url => url === gateUrl || (url || '').startsWith(`${lockBase}?s=`);

    const setupTarget = await waitFor(async () => {
      const targets = await chrome.getTargets();
      return targets.find((t) => t.type === 'page' && t.url.startsWith(lockBase));
    }, { label: 'initial setup lock.html tab' });

    const setupPage = await chrome.connectTarget(setupTarget);
    await waitFor(async () => {
      const t = await setupPage.eval('document.getElementById("lock-title").textContent');
      return t === 'PIN einrichten';
    }, { label: 'PIN einrichten heading' });

    // Type initial PIN 123456 -> transitions to confirm step
    await setupPage.eval(`(() => {
      const el = document.getElementById('pin-input');
      el.value = '123456';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(async () => {
      const t = await setupPage.eval('document.getElementById("lock-title").textContent');
      return t === 'PIN bestätigen';
    }, { label: 'PIN confirmation step' });

    // Enter mismatching confirmation PIN -> rejected
    await setupPage.eval(`(() => {
      const el = document.getElementById('pin-input');
      el.value = '654321';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const mismatchMsg = await waitFor(async () => {
      const msg = await setupPage.eval('document.getElementById("status-line").textContent');
      return msg.includes('stimmen nicht überein') ? msg : null;
    }, { label: 'mismatch error message' });
    assert.ok(mismatchMsg);

    // Enter matching confirmation PIN -> setup completes
    await setupPage.eval(`(() => {
      const el = document.getElementById('pin-input');
      el.value = '123456';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(async () => {
      const t = await setupPage.eval('document.getElementById("lock-title").textContent');
      return t === 'PIN eingerichtet';
    }, { label: 'PIN setup completed' });
    setupPage.close();

    // Verify no plaintext PIN is stored in chrome.storage.local
    const storedLocal = await sw.eval('chrome.storage.local.get(null)');
    assert.equal(JSON.stringify(storedLocal).includes('123456'), false);
    assert.equal(storedLocal.pinConfig.algorithm, 'PBKDF2-SHA256');

    // 2. Open multiple windows & tabs, then lock manually
    await sw.eval(`(async () => {
      const tabs = await chrome.tabs.query({});
      await chrome.tabs.update(tabs[0].id, { url: ${JSON.stringify(url1)} });
      await chrome.tabs.create({ url: ${JSON.stringify(url2)} });
      await chrome.windows.create({ url: ${JSON.stringify(url3)} });
    })()`);

    let lastTabUrls = [];
    await waitFor(async () => {
      const tabs = await sw.eval('chrome.tabs.query({})');
      lastTabUrls = tabs.map((t) => ({ id: t.id, url: t.url, pendingUrl: t.pendingUrl, status: t.status }));
      const urls = tabs.map((t) => t.url);
      return urls.includes(url1) && urls.includes(url2) && urls.includes(url3);
    }, { label: `all 3 tabs loaded across 2 windows (got: ${JSON.stringify(lastTabUrls)})` }).catch((e) => {
      throw new Error(`${e.message} | tabs=${JSON.stringify(lastTabUrls)}`);
    });

    // Open options.html to test PIN-protected settings, auto-lock, PIN change, and manual lock
    await sw.eval(`chrome.tabs.create({ url: chrome.runtime.getURL('options.html') })`);
    const optTarget = await waitFor(async () => {
      const targets = await chrome.getTargets();
      return targets.find((t) => t.type === 'page' && t.url.endsWith('/options.html'));
    }, { label: 'options.html tab' });
    const optPage = await chrome.connectTarget(optTarget);

    // 3. Test PIN-protected settings & PIN change + auto-lock setting BEFORE locking
    await waitFor(async () => {
      const visible = await optPage.eval('!document.getElementById("gate-panel").classList.contains("hidden")');
      return visible;
    }, { label: 'settings PIN gate visible' });

    await optPage.eval(`(() => {
      const el = document.getElementById('gate-pin-input');
      el.value = '123456';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(async () => {
      return optPage.eval('!document.getElementById("settings-panel").classList.contains("hidden")');
    }, { label: 'settings unlocked after PIN' });

    // Update auto-lock setting to 5 minutes
    await optPage.eval(`(() => {
      document.getElementById('auto-lock-select').value = '5';
      document.getElementById('save-settings-btn').click();
    })()`);
    await waitFor(async () => {
      const msg = await optPage.eval('document.getElementById("settings-feedback").textContent');
      return msg.includes('gespeichert');
    }, { label: 'auto-lock setting saved' });

    // Change PIN from 123456 to 987654
    await optPage.eval(`(() => {
      document.getElementById('new-pin-input').value = '987654';
      document.getElementById('confirm-pin-input').value = '987654';
      document.getElementById('change-pin-btn').click();
    })()`);
    await waitFor(async () => {
      const msg = await optPage.eval('document.getElementById("pin-feedback").textContent');
      return msg.includes('erfolgreich geändert');
    }, { label: 'PIN changed to 987654' });

    // Close options tab cleanly, then trigger manual lock via action button click?
    // Even better: click "Jetzt sperren" in options!
    await optPage.eval('document.getElementById("lock-now-btn").click()');
    optPage.close();

    // Verify ALL tabs across ALL windows are redirected to lock.html?s=...
    await waitFor(async () => {
      const tabs = await sw.eval('chrome.tabs.query({})');
      return tabs.length >= 4 && tabs.every(t => isLockedUrl(t.url)) && tabs.filter(t => t.url === gateUrl).length === 1;
    }, { label: 'all tabs across all windows locked' });

    const lockedWindows = await sw.eval(`chrome.windows.getAll({populate:true, windowTypes:['normal','popup']})`);
    const gateWindow = lockedWindows.find(w => w.tabs.some(t => t.url === gateUrl));
    assert.equal(gateWindow.type, 'popup');
    assert.equal(gateWindow.state, 'fullscreen');
    assert.ok(lockedWindows.filter(w => w.id !== gateWindow.id).every(w => w.state === 'minimized'));

    // Anti-bypass check: navigate a locked tab to /hijack -> must snap back to lock.html WITHOUT losing url1
    await sw.eval(`(async () => {
      const tabs = await chrome.tabs.query({});
      const target = tabs.find(t => t.url.startsWith(${JSON.stringify(lockBase + '?s=')}));
      await chrome.tabs.update(target.id, { url: ${JSON.stringify(hijackUrl)} });
    })()`);
    await waitFor(async () => {
      const tabs = await sw.eval('chrome.tabs.query({})');
      return tabs.every(t => isLockedUrl(t.url)) && tabs.filter(t => t.url === gateUrl).length === 1;
    }, { label: 'hijack navigation snapped back to lock.html' });

    // New tab opened while locked -> immediately locked too
    await sw.eval(`chrome.tabs.create({ windowId: ${lockedWindows.find(w => w.id !== gateWindow.id).id}, url: ${JSON.stringify(newTabUrl)} })`);
    await waitFor(async () => {
      const tabs = await sw.eval('chrome.tabs.query({})');
      return tabs.length >= 5 && tabs.every(t => isLockedUrl(t.url)) && tabs.filter(t => t.url === gateUrl).length === 1;
    }, { label: 'new tab while locked is immediately locked' });

    // 4. Service Worker restart while LOCKED
    sw.close();
    const browserVersion = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const browserCdp = new CDPClient(browserVersion.webSocketDebuggerUrl);
    await browserCdp.connect();
    const allTargets = await chrome.getTargets();
    const swInfo = allTargets.find((t) => t.type === 'service_worker' && t.url === `chrome-extension://${extId}/background.js`);
    if (swInfo) {
      await browserCdp.send('Target.closeTarget', { targetId: swInfo.id }).catch(() => {});
    }
    browserCdp.close();
    await sleep(400);

    // Connect to lock.html page -> wakes up a fresh Service Worker!
    const lockedPageTarget = await waitFor(async () => {
      const targets = await chrome.getTargets();
      return targets.find((t) => t.type === 'page' && t.url === gateUrl);
    }, { label: 'locked page target after SW restart' });
    const lockPage = await chrome.connectTarget(lockedPageTarget);

    // 5. Wrong PIN attempts & progressive backoff (old PIN 123456 must fail 3 times -> 5s cooldown)
    for (let attempt = 1; attempt <= 3; attempt++) {
      await lockPage.eval(`(() => {
        const el = document.getElementById('pin-input');
        el.value = '123456';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      if (attempt < 3) {
        await waitFor(async () => {
          const msg = await lockPage.eval('document.getElementById("status-line").textContent');
          return msg.includes(`Fehlversuch ${attempt}`);
        }, { label: `wrong PIN attempt ${attempt}` });
      } else {
        await waitFor(async () => {
          const msg = await lockPage.eval('document.getElementById("status-line").textContent');
          const disabled = await lockPage.eval('document.getElementById("pin-input").disabled');
          return disabled && msg.includes('Nächster Versuch in');
        }, { label: '3rd wrong PIN triggers progressive cooldown' });
      }
    }

    // Verify even the CORRECT PIN is rejected by the Service Worker during cooldown
    const duringCooldown = await lockPage.eval(`chrome.runtime.sendMessage({ type: 'UNLOCK', pin: '987654' })`);
    assert.equal(duringCooldown.ok, false);
    assert.equal(duringCooldown.error, 'COOLDOWN');

    // Wait for 5s cooldown to expire
    await waitFor(async () => {
      return lockPage.eval('!document.getElementById("pin-input").disabled');
    }, { timeout: 9000, label: 'cooldown expiration' });

    // Enter new correct PIN 987654 -> unlocks ALL tabs & restores original URLs
    await lockPage.eval(`(() => {
      const el = document.getElementById('pin-input');
      el.value = '987654';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    lockPage.close();

    ({ client: sw } = await chrome.connectServiceWorker());
    await waitFor(async () => {
      const tabs = await sw.eval('chrome.tabs.query({})');
      const urls = tabs.map((t) => t.url);
      return urls.includes(url1) && urls.includes(url2) && urls.includes(url3) && !urls.some((u) => u.startsWith(lockBase));
    }, { label: 'all original URLs restored across all windows after unlock' });

    const restoredWindows = await sw.eval(`chrome.windows.getAll({populate:true, windowTypes:['normal','popup']})`);
    assert.equal(restoredWindows.some(w => w.tabs.some(t => t.url === gateUrl)), false);
    assert.ok(restoredWindows.some(w => w.state !== 'minimized'));

    // 5b. Service Worker restart while UNLOCKED -> must stay unlocked!
    sw.close();
    const browserVersion2 = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const browserCdp2 = new CDPClient(browserVersion2.webSocketDebuggerUrl);
    await browserCdp2.connect();
    const allTargets2 = await chrome.getTargets();
    const swInfo2 = allTargets2.find((t) => t.type === 'service_worker' && t.url === `chrome-extension://${extId}/background.js`);
    if (swInfo2) {
      await browserCdp2.send('Target.closeTarget', { targetId: swInfo2.id }).catch(() => {});
    }
    await sleep(400);

    // Open a fresh tab via Browser CDP while unlocked -> wakes up the MV3 SW via tabs.onCreated; must NOT be locked
    await browserCdp2.send('Target.createTarget', { url: afterSwUrl });
    browserCdp2.close();

    ({ client: sw } = await chrome.connectServiceWorker(extId));
    await waitFor(async () => {
      const tabs = await sw.eval('chrome.tabs.query({})');
      return tabs.some((t) => t.url === afterSwUrl);
    }, { label: 'new tab stays unlocked after SW restart while unlocked' });
    const tabsAfterSwUnlocked = await sw.eval('chrome.tabs.query({})');
    assert.equal(tabsAfterSwUnlocked.some((t) => (t.url || '').startsWith(lockBase)), false);

    // Remove the extra tabs so we have a clean set [url1, url2] for restart tests
    await sw.eval(`(async () => {
      const tabs = await chrome.tabs.query({});
      for (const t of tabs) {
        if (t.url !== ${JSON.stringify(url1)} && t.url !== ${JSON.stringify(url2)}) {
          await chrome.tabs.remove(t.id);
        }
      }
    })()`);

    // 6a. Browser restart while UNLOCKED + Session Restore -> must auto-lock on startup & restore URLs on unlock
    sw.close();
    await chrome.shutdownCleanly();
    await chrome.launch([url1, url2]);

    ({ client: sw } = await chrome.connectServiceWorker(extId));
    let restartTabs = [];
    await waitFor(async () => {
      const tabs = await sw.eval('chrome.tabs.query({})');
      restartTabs = tabs.map((t) => ({ id: t.id, url: t.url, pendingUrl: t.pendingUrl }));
      return tabs.length >= 2 && tabs.every(t => isLockedUrl(t.url)) && tabs.filter(t => t.url === gateUrl).length === 1;
    }, { label: 'tabs auto-locked after browser restart' }).catch((e) => {
      throw new Error(`${e.message} | tabs=${JSON.stringify(restartTabs)}`);
    });

    const restartLockTarget = await waitFor(async () => {
      const targets = await chrome.getTargets();
      return targets.find((t) => t.type === 'page' && t.url === gateUrl);
    }, { label: 'lock page after restart' });
    const restartLockPage = await chrome.connectTarget(restartLockTarget);
    await waitFor(() => restartLockPage.eval('Boolean(document.getElementById("pin-input")) && !document.getElementById("pin-input").disabled'), { label: 'restart lock input ready' });
    await restartLockPage.eval(`(() => {
      const el = document.getElementById('pin-input');
      el.value = '987654';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    restartLockPage.close();

    await waitFor(async () => {
      const tabs = await sw.eval('chrome.tabs.query({})');
      const urls = tabs.map((t) => t.url);
      return urls.includes(url1) && urls.includes(url2);
    }, { label: 'session-restored URLs preserved after restart + unlock' });

    // 6b. Browser restart while LOCKED + Session Restore -> must STILL stay locked & restore original URLs!
    await sw.eval(`chrome.tabs.create({ url: chrome.runtime.getURL('options.html') })`);
    const trigTarget = await waitFor(async () => {
      const targets = await chrome.getTargets();
      return targets.find((t) => t.type === 'page' && t.url.endsWith('/options.html'));
    }, { label: 'options trigger page' });
    const trigPage = await chrome.connectTarget(trigTarget);
    await trigPage.eval(`chrome.runtime.sendMessage({ type: 'LOCK_NOW' })`).catch(() => {});
    trigPage.close();

    await waitFor(async () => {
      const tabs = await sw.eval('chrome.tabs.query({})');
      return tabs.length >= 2 && tabs.every(t => isLockedUrl(t.url)) && tabs.filter(t => t.url === gateUrl).length === 1;
    }, { label: 'all tabs locked before locked-shutdown test' });

    const lockedSessionUrls = await sw.eval(`chrome.tabs.query({}).then(ts => ts.map(t => t.url).filter(u => !u.endsWith('?gate=1')))`);
    sw.close();
    await chrome.shutdownCleanly();
    await chrome.launch();

    ({ client: sw } = await chrome.connectServiceWorker(extId));
    // Re-open the saved lock.html?s=<slot> URLs in the fresh browser process (fresh storage.session + new tabIds).
    await sw.eval(`(async () => {
      const urls = ${JSON.stringify(lockedSessionUrls)};
      const windows = await chrome.windows.getAll({windowTypes:['normal']});
      const win = windows[0] || await chrome.windows.create({type:'normal'});
      const existing = await chrome.tabs.query({windowId:win.id});
      for (const u of urls) {
        await chrome.tabs.create({ windowId:win.id, url:u });
      }
      for (const t of existing) {
        await chrome.tabs.remove(t.id).catch(() => {});
      }
    })()`);
    await waitFor(async () => {
      const tabs = await sw.eval('chrome.tabs.query({})');
      return tabs.length >= 2 && tabs.every(t => isLockedUrl(t.url)) && tabs.filter(t => t.url === gateUrl).length === 1;
    }, { label: 'tabs still locked after locked-shutdown restart' });

    const lockedRestartTarget = await waitFor(async () => {
      const targets = await chrome.getTargets();
      return targets.find((t) => t.type === 'page' && t.url === gateUrl);
    }, { label: 'lock page after locked-shutdown restart' });
    const lockedRestartPage = await chrome.connectTarget(lockedRestartTarget);
    await waitFor(() => lockedRestartPage.eval('Boolean(document.getElementById("pin-input")) && !document.getElementById("pin-input").disabled'), { label: 'locked-restart input ready' });
    await lockedRestartPage.eval(`(() => {
      const el = document.getElementById('pin-input');
      el.value = '987654';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    lockedRestartPage.close();

    await waitFor(async () => {
      const tabs = await sw.eval('chrome.tabs.query({})');
      const urls = tabs.map((t) => t.url);
      return urls.includes(url1) && urls.includes(url2);
    }, { label: 'original URLs still restored after locked-shutdown restart + unlock' });

    sw.close();
  } finally {
    await chrome.shutdownCleanly();
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
});
