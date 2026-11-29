# Datenschutzerklärung / Privacy Policy – PIN-Sperre

Stand / Effective Date: 2026-11-29

---

## Deutsch

**PIN-Sperre** ist eine rein lokal arbeitende Chrome-Erweiterung. Der Schutz Ihrer Privatsphäre steht im Mittelpunkt:

1. **Keine Datenerhebung und keine Übertragung:**
   Die Erweiterung erhebt, sammelt, überträgt, verkauft oder teilt **keinerlei** personenbezogene Daten, Browserverläufe, Webseiteninhalte, Nutzungsstatistiken oder Telemetrie. Es existieren keine Server, Cloud-Dienste, Benutzerkonten oder Drittanbieter-Skripte.
2. **Ausschließlich lokale Speicherung im Browser:**
   Alle für die Funktion erforderlichen Daten verbleiben ausschließlich lokal in Ihrem Chrome-Profil (`chrome.storage.local` und `chrome.storage.session`):
   - Ein kryptografischer PBKDF2-HMAC-SHA256-Hash Ihrer 6-stelligen PIN samt zufälligem Salt (niemals im Klartext)
   - Lokaler Zähler und Wartezeit bei Falscheingaben
   - Ihre lokal gewählten Einstellungen (z. B. automatische Sperrzeit)
   - Vorübergehend während der Sperrung die URLs der gesperrten Tabs, um diese nach dem Entsperren wiederherzustellen (werden nach dem Entsperren automatisch geleert)
3. **Berechtigungen:**
   - `tabs`: Zum Umleiten geöffneter Tabs auf den Sperrbildschirm und zum Wiederherstellen der ursprünglichen Webseiten nach dem Entsperren.
   - `storage`: Zur ausschließlich lokalen Speicherung von PIN-Hash, Einstellungen und gesperrten Tab-URLs.
   - `idle`: Zur optionalen automatischen Sperrung bei Inaktivität oder Bildschirmsperre.
4. **Löschung der Daten:**
   Mit dem Entfernen der Erweiterung werden alle lokal gespeicherten Daten durch Chrome vollständig gelöscht.

---

## English

**PIN-Sperre** is a strictly local Chrome extension designed with privacy by default:

1. **No Data Collection or Transmission:**
   This extension does **not** collect, transmit, sell, or share any personal data, browsing history, webpage content, analytics, or telemetry. There are no external servers, cloud services, user accounts, or third-party scripts.
2. **Strictly Local Browser Storage:**
   All operational data remains strictly inside your local Chrome profile (`chrome.storage.local` and `chrome.storage.session`):
   - A cryptographic PBKDF2-HMAC-SHA256 hash of your 6-digit PIN with a random salt (never stored in plaintext)
   - Local failed-attempt counter and progressive cooldown timestamp
   - Your local configuration settings (e.g., inactivity auto-lock duration)
   - Temporarily while locked, the URLs of locked tabs so they can be restored upon unlocking (cleared automatically after unlocking)
3. **Permissions:**
   - `tabs`: Used solely to redirect open tabs to the local lock screen while locked and restore their original URLs once unlocked.
   - `storage`: Used solely for local storage of the PIN hash, settings, and temporarily saved tab URLs.
   - `idle`: Used solely for optional automatic locking after inactivity or OS screen lock.
4. **Data Deletion:**
   Uninstalling the extension removes all locally stored extension data from Chrome.
