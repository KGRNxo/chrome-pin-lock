# Windows-Installation (Chrome Web Store & lokal)

Diese Anleitung beschreibt die administrative Einrichtung und Deinstallation der Chrome-Erweiterung **PIN-Sperre** unter Windows — wahlweise über die **nicht gelistete Chrome-Web-Store-ID** (empfohlen, ohne eigenen Server) oder als **lokale Installation**.

## 1. Voraussetzungen

- Windows 10 oder Windows 11 mit **Administratorrechten** (nur für Installation/Deinstallation) und **Standardbenutzerkonto** für den Alltag.
- Google Chrome installiert.

## 2. Empfohlen: Erzwungene Installation über die Chrome-Web-Store-ID (Doppelklick)

1. Nach Veröffentlichung der nicht gelisteten Erweiterung im Chrome Web Store die offizielle **32-stellige Erweiterungs-ID** aus der Store-URL kopieren.
2. Optional für echte 1-Klick-Installation: ID einmalig in `windows\store-config.txt` hinter `EXTENSION_ID=` eintragen.
3. Im Ordner `windows\` **`install-store-windows.cmd`** per Doppelklick starten (UAC mit Administratorrechten bestätigen) — falls `store-config.txt` leer ist, fragt das Skript die ID interaktiv ab.
   Alternativ per administrativer PowerShell:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\windows\install-store-windows.ps1 -ExtensionId "<32-stellige-store-id>"
   ```
4. Alle Chrome-Fenster vollständig schließen und Chrome neu starten.
5. Chrome installiert **PIN-Sperre** automatisch direkt aus dem Chrome Web Store (`https://clients2.google.com/service/update2/crx`).
6. Unter `chrome://policy` und `chrome://extensions` prüfen (Schalter sind ausgegraut und „Von Ihrer Organisation verwaltet“).

## 3. Alternative: Lokale Installation ohne Chrome Web Store

1. Im Ordner `windows\` **`install-windows.cmd`** per Doppelklick als Administrator starten.
2. Chrome vollständig schließen und neu starten.
3. Unter `chrome://extensions` den **Entwicklermodus** aktivieren, **Entpackte Erweiterung laden** wählen und den schreibgeschützten Ordner `C:\Program Files\ChromePinLock\extension` auswählen.
4. Optional für verwaltete Firmen-PCs mit eigenem internen Webserver: `install-windows.ps1 -ExtensionId "<ID>" -UpdateUrl "https://.../updates.xml"` (Vorlage: `windows\updates.xml.template`).

## 4. Wirksamkeit der Richtlinien & Absicherung des PIN-Speichers

| Richtlinie (`HKLM\SOFTWARE\Policies\Google\Chrome`) | Wert | Wirkung | Standalone-PC (ohne AD/MDM/CBCM) | Verwalteter PC (AD / Entra ID / MDM / CBCM) |
|---|---|---|---|---|
| `ExtensionInstallForcelist` | `<Store-ID>;https://clients2.google.com/service/update2/crx` | Installiert automatisch; verhindert Deaktivierung & Deinstallation durch Standardbenutzer | Kann von Chrome auf nicht-verwalteten Geräten ignoriert werden (`chrome://policy` prüfen) | **Wirksam** |
| `ExtensionDeveloperModeSettings` | `1` | Sperrt Entwicklermodus unter `chrome://extensions` | Nur im Force-Install-Modus aktiv | **Wirksam** |
| `DeveloperToolsAvailability` | `0` (`2` mit `-BlockAllDevTools`) | Sperrt DevTools, Konsole und `chrome.debugger` für erzwungene Erweiterungen → **verhindert In-Browser-Manipulation von `chrome.storage.local` (PIN-Hash & Backoff)** | Nur für per Policy erzwungene Erweiterungen wirksam | **Wirksam** |
| `IncognitoModeAvailability` | `1` | Inkognitomodus vollständig deaktiviert | **Wirksam** | **Wirksam** |
| `BrowserGuestModeEnabled` | `0` | Gastmodus vollständig deaktiviert | **Wirksam** | **Wirksam** |
| `BrowserAddPersonEnabled` | `0` | Hinzufügen neuer Profile deaktiviert | **Wirksam** | **Wirksam** |
| `ProfilePickerOnStartupAvailability` | `1` | Profilauswahl beim Start deaktiviert | **Wirksam** | **Wirksam** |

**Ehrliche technische Grenzen von Chrome:**

- **Manipulation des PIN-Speichers auf Dateiebene:** `DeveloperToolsAvailability = 0` blockiert die Manipulation von `chrome.storage.local` innerhalb von Chrome zuverlässig. Da Chrome jedoch unter dem Windows-Benutzerkonto läuft und laufend Sperrzustände (`savedUrls`, `backoff`) nach `%LocalAppData%\Google\Chrome\User Data\...\Local Extension Settings\<ID>` schreiben muss, kann dieser Profilordner technisch nicht per NTFS für den laufenden Benutzer schreibgeschützt werden. Wer direkten Dateisystemzugriff auf sein eigenes Windows-Benutzerprofil hat, kann Profildaten auf Dateiebene löschen.
- **Verwaltetes Gerät für `ExtensionInstallForcelist`:** Chrome prüft auf Windows bei sensiblen Richtlinien, ob das Gerät verwaltet ist (Active Directory, Entra ID, Intune/MDM oder kostenloses Chrome Enterprise Core / CBCM).
- **Administratorrechte & weitere Browser:** Lokale Administratoren können Registry-Richtlinien ändern; andere installierte Browser oder `--user-data-dir` erfordern OS-Maßnahmen (Standardbenutzerkonto, AppLocker/WDAC, `Win + L`).

## 5. Administrative Deinstallation (für Store- und lokale Installation)

1. Im Ordner `windows\` **`uninstall-windows.cmd`** per Doppelklick als Administrator starten (oder `powershell -ExecutionPolicy Bypass -File .\windows\uninstall-windows.ps1`).
2. Das Skript entfernt anhand von `C:\Program Files\ChromePinLock\install-state.json` ausschließlich die von `PIN-Sperre` gesetzten Richtlinien (inkl. `ExtensionInstallForcelist`-Eintrag und `DeveloperToolsAvailability`), lässt fremde Unternehmens-Richtlinien unberührt und löscht `C:\Program Files\ChromePinLock`.
3. Alle Chrome-Fenster vollständig schließen und neu starten. Bei erzwungener Store-Installation entfernt Chrome die Erweiterung automatisch; bei manueller entpackter Installation zusätzlich unter `chrome://extensions` entfernen.
