# Chrome Web Store Listing – Deutsch (DE)

## Name (max. 75 Zeichen)
PIN-Sperre

## Kurzbeschreibung / Summary (max. 132 Zeichen)
Sperrt alle Chrome-Fenster und Tabs lokal mit einer 6-stelligen PIN – ohne Cloud, ohne Konto und ohne Telemetrie.

## Kategorie
Produktivität (Productivity)

## Sichtbarkeit
Nicht gelistet (Unlisted)

## Ausführliche Beschreibung

PIN-Sperre schützt geöffnete Chrome-Fenster und Tabs lokal mit einer 6-stelligen numerischen PIN – schnell, zuverlässig und vollständig offline.

**Funktionen:**
- **6-stellige PIN mit Ersteinrichtung & Bestätigung:** Einfache Einrichtung direkt nach der Installation.
- **Automatische Sperrung bei jedem Browserstart:** Alle vorhandenen und wiederhergestellten Tabs werden beim Start automatisch gesperrt.
- **Schutz aller Fenster und Tabs:** Sperrt bestehende sowie neu geöffnete Fenster und Tabs durch echte Tab-Umleitung statt leicht manipulierbarer Seiten-Overlays.
- **Einmalige Freigabe mit URL-Erhalt:** Nach einmaliger korrekter PIN-Eingabe werden alle geöffneten Webseiten automatisch wiederhergestellt – auch nach Browserneustarts mit Sitzungswiederherstellung.
- **Manuelle Sperrung:** Sofortiges Sperren per Klick auf das Erweiterungssymbol.
- **PIN-geschützte Einstellungen:** PIN-Änderung und optionale automatische Sperrung bei Inaktivität oder Bildschirmsperre sind zusätzlich durch die aktuelle PIN geschützt.
- **Sichere lokale Verifikation:** Die PIN wird niemals im Klartext gespeichert, sondern lokal mit PBKDF2-HMAC-SHA256 (310.000 Iterationen und Zufalls-Salt) gehasht und zeitkonstant geprüft.
- **Progressive Wartezeiten:** Wiederholte Falscheingaben lösen schrittweise steigende Wartezeiten aus.
- **Minimalistischer Dark Mode:** Klarer Sperrbildschirm mit vollständiger Tastaturbedienung (`0–9`, Rücktaste, `Esc`, `Enter`).

**Datenschutz & Minimalismus:**
- 100 % lokal – keine Server, keine Cloud, keine Benutzerkonten, keine Telemetrie.
- Nur 3 minimale Berechtigungen (`tabs`, `storage`, `idle`) – keine Webseiten-Host-Berechtigungen.
- Unterstützt administrative Windows-Installation per Chrome-Enterprise-Richtlinie (`ExtensionInstallForcelist`).
