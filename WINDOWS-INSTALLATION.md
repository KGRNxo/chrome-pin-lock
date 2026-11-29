# Windows-Installation (administrativ abgesichert)

Diese Anleitung beschreibt die administrative Einrichtung und Deinstallation der Chrome-Erweiterung **PIN-Sperre** unter Windows inklusive der unterstützten Chrome-Enterprise-Richtlinien.

## 1. Voraussetzungen

- Windows 10 oder Windows 11 mit **Administratorrechten** (für die Installation) und **Standardbenutzerkonto** für den Alltag.
- Google Chrome installiert.
- Entpacktes ZIP-Paket `chrome-pin-lock-v1.0.0.zip`.

## 2. Standard-Installation (alle Windows-PCs, auch ohne Domäne/MDM)

1. Das ZIP-Paket entpacken.
2. Im Ordner `windows\` **`install-windows.cmd`** per Doppelklick starten (UAC-Rückfrage mit Administratorrechten bestätigen) — oder in einer administrativen PowerShell:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\windows\install-windows.ps1
   ```
3. Alle Chrome-Fenster vollständig schließen und Chrome neu starten.
4. In Chrome `chrome://extensions` öffnen, **Entwicklermodus** aktivieren, auf **Entpackte Erweiterung laden** klicken und den schreibgeschützten Ordner wählen:
   `C:\Program Files\ChromePinLock\extension`
5. Bei der automatischen Ersteinrichtung eine 6-stellige PIN vergeben und bestätigen.
6. Zur Prüfung `chrome://policy` öffnen und auf **Richtlinien neu laden** klicken.

## 3. Vollständige Enterprise-Absicherung (Verhinderung von Deaktivierung & Deinstallation)

Um zusätzlich zu verhindern, dass Standardbenutzer die Erweiterung in `chrome://extensions` deaktivieren oder entfernen können, benötigt Chrome die Richtlinie `ExtensionInstallForcelist` **auf einem verwalteten Windows-Gerät** (Active Directory, Microsoft Entra ID, Intune/MDM oder Chrome Enterprise Core / CBCM) sowie eine signierte `.crx`-Datei samt `updates.xml` über `https://` (oder internes `http://`):

1. Erweiterung in Chrome unter `chrome://extensions` → **Erweiterung packen** als `.crx` erzeugen und die 32-stellige Erweiterungs-ID notieren.
2. `.crx`-Datei und angepasste `windows\updates.xml.template` (als `updates.xml`) auf einem internen Webserver bereitstellen.
3. Administrative PowerShell ausführen:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\windows\install-windows.ps1 `
     -ExtensionId "<32-stellige-extension-id>" `
     -UpdateUrl "https://intranet.example.local/chrome-pin-lock/updates.xml"
   ```
4. Chrome vollständig neu starten und unter `chrome://policy` sowie `chrome://extensions` prüfen (Schalter sind ausgegraut und als „Von Ihrer Organisation verwaltet“ markiert).

## 4. Wirksamkeit der Richtlinien & technische Grenzen von Chrome

| Richtlinie (`HKLM\SOFTWARE\Policies\Google\Chrome`) | Wert | Wirkung | Standalone-PC (ohne AD/MDM) | Verwalteter PC (AD / Entra ID / MDM / CBCM) |
|---|---|---|---|---|
| `IncognitoModeAvailability` | `1` | Inkognitomodus vollständig deaktiviert | Wirksam | Wirksam |
| `BrowserGuestModeEnabled` | `0` | Gastmodus vollständig deaktiviert | Wirksam | Wirksam |
| `BrowserAddPersonEnabled` | `0` | Hinzufügen neuer Profile deaktiviert | Wirksam | Wirksam |
| `ProfilePickerOnStartupAvailability` | `1` | Profilauswahl beim Start deaktiviert | Wirksam | Wirksam |
| `ExtensionInstallForcelist` | `<ID>;<URL>` | Erzwingt Installation; verhindert Deaktivierung & Deinstallation | **Von Chrome blockiert/ignoriert** (Malware-Schutz für Off-Store-Erweiterungen; keine `file://`-URLs) | **Wirksam** (mit `http(s)://`-`updates.xml`) |
| `ExtensionDeveloperModeSettings` | `1` | Sperrt Entwicklermodus unter `chrome://extensions` | Nicht aktiv bei entpackter Installation | **Wirksam** (im Force-Install-Modus aktiv) |

**Ehrliche technische Grenzen:**

- **Kein Force-Install auf nicht-verwalteten Standalone-PCs:** Chrome blockiert `ExtensionInstallForcelist` für externe (Off-Store-)Erweiterungen bewusst, wenn Windows weder in Active Directory / Entra ID / MDM noch in Chrome Enterprise Core eingebunden ist. Ohne diese Einbindung kann Chrome das Deaktivieren oder Entfernen einer manuell geladenen Erweiterung durch den Benutzer technisch nicht verhindern (die Dateien unter `C:\Program Files\ChromePinLock` bleiben jedoch per NTFS-ACL vor Änderungen geschützt).
- **Administratorrechte:** Ein Benutzer mit lokalen Windows-Administratorrechten kann Registry-Richtlinien jederzeit ändern oder entfernen. Für wirksamen Schutz muss im Alltag ein Standardbenutzerkonto verwendet werden.
- **Weitere Browser / Chrome-Startparameter:** Ein Standardbenutzer könnte grundsätzlich einen anderen installierten Browser nutzen oder Chrome mit einem eigenen `--user-data-dir` starten, sofern dies nicht auf Windows-Ebene (z. B. AppLocker/WDAC) eingeschränkt ist.
- **Systemschutz:** Die Erweiterung ersetzt keine Windows-Benutzerkontentrennung, Bildschirmsperre (`Win + L`) oder BitLocker-Verschlüsselung.

## 5. Administrative Deinstallation

1. Im Ordner `windows\` **`uninstall-windows.cmd`** per Doppelklick starten (als Administrator) — oder per PowerShell:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\windows\uninstall-windows.ps1
   ```
2. Das Skript entfernt ausschließlich die von `PIN-Sperre` gesetzten Richtlinienwerte (fremde Einträge in `ExtensionInstallForcelist` bleiben unberührt) sowie den Ordner `C:\Program Files\ChromePinLock`.
3. Alle Chrome-Fenster vollständig schließen und neu starten. Falls die Erweiterung zuvor manuell entpackt geladen wurde, zusätzlich unter `chrome://extensions` entfernen.
