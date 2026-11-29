# Chrome Web Store – Richtlinienprüfung & Einreichungs-Checkliste

Alle Punkte wurden gegen den aktuellen Quellcode geprüft.

## 1. Richtlinienprüfung (Chrome Web Store Developer Program Policies)

| Prüfpunkt | Status | Nachweis |
|---|---|---|
| **Manifest V3** | Erfüllt | `manifest_version: 3`, ES-Module Service Worker (`background.js`) |
| **Single Purpose Policy** | Erfüllt | Genau ein klarer Zweck: Lokale 6-stellige PIN-Sperre für Chrome-Fenster und Tabs |
| **Minimum Permissions** | Erfüllt | Nur `tabs`, `storage`, `idle`. Keine `host_permissions`, kein `<all_urls>`, keine Content-Scripts |
| **No Remote Code** | Erfüllt | Strikte CSP (`script-src 'self'; object-src 'self'`), kein `eval`, keine externen Skripte/Fonts/CDNs |
| **User Data Privacy / Limited Use** | Erfüllt | Keine Datenerhebung, keine Übertragung, keine Telemetrie, kein Tracking (`PRIVACY.md`) |
| **Store-Paket bereinigt** | Erfüllt | `dist/chrome-pin-lock-cws-v1.0.0.zip` enthält ausschließlich Laufzeitdateien der Erweiterung (keine Windows-Skripte, keine Tests, keine Doku) |
| **Store-Grafiken** | Erfüllt | `store/assets/store-icon-128.png` (128×128 PNG, 96×96 Motiv + 16px Rand) + 3 echte Screenshots (`1280×800`, 24-Bit-RGB-PNG ohne Alpha) |
| **Sichtbarkeit „Nicht gelistet“** | Bereit | Im Developer Dashboard unter *Distribution → Visibility → Unlisted* auswählen |

## 2. Texte für das Formular „Datenschutz“ (Privacy Tab) im Chrome Web Store

### Einzelzweckbeschreibung (Single purpose description)
> Locks all open Chrome windows and tabs locally behind a 6-digit PIN screen on browser startup, manual trigger, or inactivity, and restores the original tabs once unlocked.

### Begründung der Berechtigungen (Permission justifications)
- **`tabs`:**
  > Required to redirect open and newly created tabs to the extension's local lock screen (`lock.html`) while the browser is locked, and to restore each tab's original URL across all windows after the user enters the correct PIN.
- **`storage`:**
  > Required to locally store the salted PBKDF2-SHA256 PIN hash, progressive wrong-PIN cooldown state, user auto-lock settings, and temporarily saved tab URLs while locked (`chrome.storage.local`), as well as the ephemeral unlocked state that resets on every browser restart (`chrome.storage.session`).
- **`idle`:**
  > Required to support the optional user-configured automatic locking after a chosen period of inactivity or when the operating system screen is locked.
- **Verwendung von Remote-Code (Are you using remote code?):**
  > **No** – all JavaScript, HTML, and CSS is bundled locally inside the extension package.

### Datennutzung (Data usage)
- Alle Datenerhebungs-Checkboxen **abwählen** (keine personenbezogenen Daten, keine Webseiteninhalte, kein Verlauf, keine Telemetrie).
- Alle 3 Zertifizierungen unter *Data usage* bestätigen.
- **Datenschutzerklärung (Privacy Policy URL):** Link zu `PRIVACY.md` (z. B. öffentlich gehostete URL oder Raw-/Pages-Link Ihres Repositories).

## 3. Schritte nach der Veröffentlichung im Chrome Web Store

1. Hochladen von `dist/chrome-pin-lock-cws-v1.0.0.zip` im Chrome Web Store Developer Dashboard.
2. Texte aus `store/LISTING-DE.md` (und optional `store/LISTING-EN.md`), Icon `store/assets/store-icon-128.png` und Screenshots `store/assets/screenshot-*.png` hinterlegen.
3. Sichtbarkeit auf **Nicht gelistet (Unlisted)** setzen und einreichen.
4. Nach Freigabe die offizielle **32-stellige Erweiterungs-ID** aus der Chrome-Web-Store-URL kopieren und in `windows/store-config.txt` eintragen (oder beim Start von `windows/install-store-windows.cmd` eingeben).
