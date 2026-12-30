# Monetarisierung & Partner-Übersicht

Diese Datei fasst die vorbereiteten Einnahmequellen und die wichtigsten deutschen Partnernetzwerke für **Finanzplan** zusammen. Alle IDs, Preise und Affiliate-Links werden zentral in [monetization.js](monetization.js) gepflegt.

## Option A – Google AdSense (Banner-Werbung)

- **Voraussetzungen vor der Anmeldung:**
  1. Eigene Domain (z. B. `dreikonto.de` oder `dreikonto.app`)
  2. Öffentliche Startseite mit echtem Inhalt (bereits in [index.html](index.html) integriert)
  3. [impressum.html](impressum.html) und [datenschutz.html](datenschutz.html) mit echten Kontaktdaten ausfüllen
  4. DSGVO-Cookie-Consent-Banner (bereits integriert – lädt AdSense erst nach Opt-in)
  5. `ads.txt` im Root-Verzeichnis ablegen, sobald Google die Publisher-ID vergibt
- **Aktivieren:** In [monetization.js](monetization.js) `adsense.enabled = true`, `clientId` und `slotId` eintragen.

## Option B – Affiliate-Partnernetzwerke (Deutschland)

| Netzwerk | Stärken / Programme | Website |
| --- | --- | --- |
| **financeAds** | Marktführer DACH für Banken, Girokonten, Depots, Versicherungen, Fintechs | https://www.financeads.net |
| **FinanceQuality** | Stark bei Girokonten & Depots (z. B. DKB, Traders Place, Smartbroker+) | https://www.financequality.net |
| **AWIN** | Großes Netzwerk für Banken, Versicherungen & Finanz-Tools | https://www.awin.com |
| **ADCELL** | Deutsches Netzwerk für Fintech, Versicherungen & Verträge | https://www.adcell.de |
| **CHECK24 Partnerprogramm** | Girokonten, Tagesgeld, Strom, Internet, Mobilfunk | https://partnerprogramm.check24.de |
| **Tarifcheck.de** | Versicherungen (Haftpflicht, Hausrat, Rechtsschutz), Strom, Gas, Internet | https://www.tarifcheck.de |

### Beste Platzierungen in der App

1. **Öffentliche Startseite** – Sektion *„Passende Konten für dein Drei-Konten-System“* (3 Karten: Gehaltskonto, Ausgabenkonto, Depot/Tagesgeld).
2. **In der App unter „Einstellungen → Partner-Empfehlungen“** – dezenter Link/Bereich ohne den Budget-Workflow zu stören.
3. **Kontextbezogen (optional später):**
   - Unter der Kennzahl **„Scalable Überweisung“** → dezenter Link zum Depot-/Tagesgeld-Vergleich
   - Bei den Fixkosten (**Strom, Internet, Mobilfunk, Versicherungen**) → kleiner Link *„Tarif prüfen*“*
   - Bei der **Jahres-Rücklage** (Haftpflicht, Hausrat, Rechtsschutz) → Versicherungsvergleich

*(Alle Affiliate-Links immer klar mit `*Werbung / Affiliate-Link` kennzeichnen.)*

## Pro-Version (Werbefrei)

- Geplanter Preis: **1,99 €/Monat** oder **14,99 €/Jahr** (deaktiviert alle Werbebanner).
- Zahlungsanbieter-Links (z. B. **Stripe Payment Links**) in [monetization.js](monetization.js) unter `pro.checkoutUrlMonthly` / `pro.checkoutUrlYearly` eintragen.
- Für die sichere Freischaltung nach Zahlung empfiehlt sich später ein Stripe-Webhook (z. B. Firebase Cloud Function), der das Pro-Flag verifiziert im Backend setzt.
