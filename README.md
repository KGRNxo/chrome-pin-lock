# PIN-Sperre (Chrome-Erweiterung, Manifest V3)

Eine schlanke, rein lokale Chrome-Erweiterung (HTML, CSS, JavaScript ohne Frameworks oder externe Abhängigkeiten), die alle Browser-Fenster und Tabs beim Start, manuell oder bei Inaktivität mit einer 6-stelligen PIN sperrt.

## Funktionsumfang

- **6-stellige numerische PIN** mit Ersteinrichtung und Bestätigung
- **Automatische Sperrung bei jedem Browserstart** (Sitzungsstatus in `chrome.storage.session`, das bei Browserneustarts automatisch geleert wird)
- **Sperrung aller vorhandenen und neu geöffneten Fenster und Tabs** durch echte Tab-Umleitung auf `lock.html` statt leicht manipulierbarer Seiten-Overlays
- **Einmalige Freigabe** aller gesperrten Tabs inklusive Wiederherstellung der ursprünglichen URLs (auch über Browserneustarts mit Sitzungswiederherstellung hinweg)
- **Manuelle Sperrung** per Klick auf das Erweiterungssymbol
- **PIN-geschützte Einstellungen** (Rechtsklick auf das Erweiterungssymbol → *Optionen*) inkl. PIN-Änderung und optionaler Inaktivitäts-Sperre (`chrome.idle`)
- **Sichere lokale PIN-Verifikation**: PBKDF2-HMAC-SHA256 (310.000 Iterationen, 16-Byte-Zufalls-Salt, zeitkonstanter Vergleich) – keine Klartextspeicherung
- **Progressive Wartezeiten** bei Falscheingaben (0 s, 0 s, 5 s, 15 s, 30 s, 60 s, 5 Min., 15 Min.), persistent in `chrome.storage.local`
- **Minimalistischer Dark-Mode-Sperrbildschirm** mit vollständiger Tastaturbedienung (`0–9`, `Backspace`, `Escape`, `Enter`, Einfügen)

## Lokale Installation unter Windows (`chrome://extensions`)

Für eine administrativ abgesicherte Windows-Installation mit Chrome-Enterprise-Richtlinien (gegen Inkognitomodus, Gastmodus, zusätzliche Profile sowie optional `ExtensionInstallForcelist`) und Deinstallation siehe **[WINDOWS-INSTALLATION.md](WINDOWS-INSTALLATION.md)** sowie die Skripte im Ordner `windows/`.

Für eine einfache manuelle Installation im Entwicklermodus:

1. Die ZIP-Datei `dist/chrome-pin-lock-v1.0.0.zip` in einen festen lokalen Ordner entpacken (z. B. `C:\Tools\chrome-pin-lock`).
2. In Chrome `chrome://extensions` öffnen.
3. Oben rechts den **Entwicklermodus** aktivieren.
4. Auf **Entpackte Erweiterung laden** klicken und den entpackten Ordner auswählen.
5. Beim ersten Start öffnet sich automatisch die PIN-Ersteinrichtung.
6. Optional unter *Details* der Erweiterung **Im Inkognitomodus zulassen** aktivieren.

## Berechtigungen

Die Erweiterung benötigt ausschließlich drei Manifest-V3-Berechtigungen (keine Host-Berechtigungen, keine Content-Scripts, keine Netzwerkzugriffe):

- `tabs`: Umleitung gesperrter Tabs auf `lock.html` und Wiederherstellung der ursprünglichen URLs nach Entsperrung
- `storage`: Lokale Speicherung von PIN-Hash, Fehlversuchs-Zähler, Einstellungen und gesicherten Tab-URLs sowie flüchtigem Sitzungsstatus (`storage.session`)
- `idle`: Optionale automatische Sperrung bei Inaktivität oder Windows-Bildschirmsperre

## Technische Grenzen von Chrome

Chrome-Erweiterungen laufen innerhalb der Browser-Sandbox. Daraus ergeben sich unvermeidbare technische Grenzen:

- **Inkognito-Fenster** werden nur geschützt, wenn *Im Inkognitomodus zulassen* manuell aktiviert wurde.
- **OS- und Profilzugriff**: Wer lokalen Dateisystemzugriff auf das Windows-Benutzerkonto oder den Chrome-Profilordner hat, kann Chrome mit `--disable-extensions` starten, Erweiterungsdateien entfernen oder Profildaten direkt auslesen.
- **Spezialfenster**: Abgetrennte Chrome-DevTools-Fenster (`devtools://`) werden nicht umgeleitet.

Die Erweiterung schützt zuverlässig gegen spontane und alltägliche Zugriffe auf geöffnete Browser-Sitzungen, ersetzt aber keine Betriebssystem-Kontosperre (`Win + L`) oder Festplattenverschlüsselung.

## Tests & Paketierung

```bash
# Unit-Tests (Crypto, Backoff, URL-Policy)
node --test tests/unit.test.mjs

# End-to-End-Tests in echtem Chromium (inkl. Neustart, Sitzungswiederherstellung,
# Multi-Window, neue Tabs, Falscheingaben-Backoff, Service-Worker-Neustart)
node --test tests/e2e.test.mjs

# ZIP-Paket erstellen
bash scripts/package.sh
```
