# Chrome Web Store Listing – English (EN)

## Name (max. 75 characters)
PIN-Sperre

## Summary (max. 132 characters)
Lock all Chrome windows and tabs locally with a 6-digit PIN – no cloud, no accounts, and no telemetry.

## Category
Productivity

## Visibility
Unlisted

## Detailed Description

PIN-Sperre protects your open Chrome windows and tabs locally with a 6-digit numeric PIN — simple, reliable, and completely offline.

**Features:**
- **6-digit PIN setup & confirmation:** Quick first-run setup with confirmation.
- **Automatic lock on browser startup:** Every existing and session-restored tab is locked automatically when Chrome starts.
- **Full window & tab coverage:** Locks existing and newly opened windows and tabs via real tab redirection to an isolated extension page rather than easily bypassed DOM overlays.
- **Single unlock with full tab restoration:** Enter your PIN once to restore all previously open webpages across all windows — including across browser restarts with session restore.
- **One-click manual lock:** Click the extension toolbar icon to lock the browser immediately.
- **PIN-protected settings:** Changing the PIN or configuring optional inactivity / OS screen-lock auto-locking requires verifying the current PIN.
- **Secure local verification:** Your PIN is never stored in plaintext. It is hashed locally using PBKDF2-HMAC-SHA256 (310,000 iterations with a random 16-byte salt) and verified in constant time.
- **Progressive cooldowns:** Repeated incorrect PIN attempts trigger escalating wait times stored locally.
- **Minimalist Dark Mode:** Clean, distraction-free lock screen with full keyboard support (`0–9`, Backspace, `Esc`, `Enter`).

**Privacy & Simplicity:**
- 100% local — no servers, no cloud services, no user accounts, and no telemetry.
- Minimal permissions (`tabs`, `storage`, `idle`) — no host permissions and no content scripts.
- Supports enterprise deployment on Windows via Chrome Enterprise Policy (`ExtensionInstallForcelist`).
