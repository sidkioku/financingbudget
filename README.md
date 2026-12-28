# Finanzplan

Eine schlanke, lokal gespeicherte Progressive Web App (PWA) für die persönliche Budgetplanung nach dem **Drei-Konten-Prinzip** im Zahlungszyklus vom 20. bis zum 20. Ohne Build-Schritt oder externe Frameworks – reines HTML, CSS und JavaScript.

## Funktionen

- **Drei-Konten-Übersicht**
  - **Gehaltskonto offen:** Zeigt, welcher Betrag für offene Fixkosten und die Jahres-Rücklage im aktiven Zyklus auf dem Gehaltskonto bleiben muss.
  - **Ausgabenkonto frei:** Zeigt das verbleibende Monatsbudget für laufende Ausgaben (manuelle Schnelleingabe oder Apple Pay).
  - **Scalable Überweisung:** Berechnet `Gehalt − Fixkosten (inkl. Jahres-Rücklage) − Monatsbudget` als verfügbaren Überschuss.
  - Eine proportionale Verteilungsleiste direkt darunter zeigt die Aufteilung auf einen Blick.

- **Flexible Fixkosten (`Fixkosten im Zyklus`)**
  - Monatliche Posten nach Tag (z. B. `01.`, `15.`), Kreditkartenabrechnung, Quartalszahlungen (z. B. `15.01.,15.04.,15.07.,15.10.`), Intervall-Buchungen (z. B. alle 14 Tage ab einem Referenzdatum) und einmalige Ausgaben mit festem Fälligkeitsdatum (außerhalb des Monatsbudgets, z. B. Studiengebühren).
  - Automatische Werktags-Verschiebung bei Fälligkeiten am Wochenende, manuelle Haken zum Überschreiben sowie Reset über `Auto-Status`.
  - Beträge können beim Bearbeiten wahlweise nur für den aktuellen Zyklus oder dauerhaft als Standard angepasst werden.
  - Ausklappbare **Jahres-Rücklage (`÷ 12`)**, die ein Zwölftel der jährlichen Kosten monatlich einplant und fällige Jahreszahlungen im aktiven Zyklus hervorhebt.

- **Ausgaben, Einnahmen & Abgleich (`Ausgabenkonto`)**
  - Einzeilige Schnelleingabe (`Betrag €` + optional Händler oder Notiz).
  - Zyklusbezogene Einnahmenliste (Basisgehalt sowie einmalige Einnahmen wie Rückerstattungen oder Boni).
  - **Konto-Abgleich / Pauschale**, um Differenzen zum realen Kontostand (z. B. nach einem Urlaub) mit einem Klick auszugleichen.

- **Apple Pay Automation & GitHub-Gist-Sync**
  - Optionaler Echtzeit-Abgleich zwischen iPhone und Mac über ein privates GitHub Gist (Personal Access Token mit `gist`-Berechtigung).
  - **iPhone-Kurzbefehl im Hintergrund (`POST`):** Nutzt die Gist-Comments-API als Posteingang (`body: "[Betrag] | [Händler]"`), sodass Apple-Pay-Automationen auch bei gesperrtem iPhone laufen.
  - **Direkt-Links (Fallback):** Unterstützt `?add=12,50&merchant=Rewe` (alternativ `amount`/`betrag` und `note`/`haendler`) sowie Setup-Links (`?gistId=...#gistToken=...`).
  - Automatischer Merge beim Synchronisieren, damit Einträge von beiden Geräten erhalten bleiben.

- **Mitteilungen, Kalender & Backups**
  - Export anstehender Fälligkeiten inkl. Werktags-Logik als `.ics`-Kalenderdatei.
  - Direkt-Mitteilungen für die iOS-Home-Screen-Web-App sowie tägliche Statusvorschau.
  - Vollständiger JSON-Export und -Import für Backups.

- **Installierbare PWA & Responsives Design**
  - Offline-Caching über [sw.js](sw.js) und Installationsmetadaten in [manifest.webmanifest](manifest.webmanifest).
  - Automatischer Hell- und Dunkelmodus (`prefers-color-scheme`) im ruhigen Mineral-Paper- und Petrol-Design.
  - Desktop-Seitenleiste und mobile Tab-Leiste mit kompakter 2+1-Kontenleiste und zweizeiligen Fixkosten-Zeilen ohne abgeschnittene Namen.

## Lokal starten

Da kein Build-Prozess nötig ist, reicht ein beliebiger statischer Webserver:

```bash
python3 -m http.server 8000
```

Anschließend `http://localhost:8000` im Browser öffnen. Für PWA-Installation, Offline-Modus und Mitteilungen über `https://` (z. B. GitHub Pages) oder `localhost` ausliefern.

## Daten & Datenschutz

- Standardmäßig bleiben alle Daten ausschließlich lokal im `localStorage` des Browsers:
  - `finanzplan_state_v1` – Einstellungen, Fixkosten, Jahresposten, Zyklus-Überschreibungen, Ausgaben und Einnahmen.
  - `finanzplan_sync_v1` – optionale GitHub-Gist-ID und Token.
- Ohne eingerichteten Gist-Sync werden keine Daten an externe Server übertragen.
- [app.js](app.js) enthält vorbelegte Beispielposten (`DEFAULT_FIXED_BILLS`, `DEFAULT_ANNUAL_BILLS`), die direkt in der Oberfläche bearbeitet oder gelöscht werden können.

## Projektstruktur

| Datei | Zweck |
| --- | --- |
| `index.html` | App-Gerüst, Navigation, Konten-Ansichten und native `<dialog>`-Fenster |
| `styles.css` | Hell-/Dunkel-Design-Tokens, Layout, responsive Tabellen und Barrierefreiheit |
| `app.js` | Zyklus- und Werktags-Logik, Rendering, Dialoge, Gist-Sync, Kurzbefehl-Parser und `.ics`-Export |
| `manifest.webmanifest` | PWA-Metadaten und App-Icons |
| `sw.js` | Service Worker für Offline-Caching und Benachrichtigungen |
| `icon.svg`, `icon-*.png`, `apple-touch-icon.png` | App-Icons |
