# StockRatio – Aktien-Screener

### 👉 [**StockRatio öffnen**](https://ventrox9.github.io/StockRatio/) · [**CryptoRatio (Krypto) öffnen**](https://ventrox9.github.io/StockRatio/crypto/)

> Das Tool läuft unter **https://ventrox9.github.io/StockRatio/** – diese Seite hier ist nur die Beschreibung.
> Tipp: Im Handy-Browser über *⋮ → „Zum Startbildschirm hinzufügen“* als App speichern, dann landest du immer direkt im Tool.

Webseite zum Sortieren und Filtern von rund **1.300 Aktien** (S&P 500, MSCI World und eigene Watchlist)
nach **KGV, Forward-KGV, PEG** und weiteren Kennzahlen – mit Analysten-Konsens, Kursziel-Potenzial,
Performance gegenüber dem S&P 500 und einem eigenen **StockRatio-Score** (0–100) samt Signal
(*Kaufkandidat · Positiv · Neutral · Negativ · Meiden*).

Die Daten kommen kostenlos von Yahoo Finance und werden per GitHub Actions automatisch aktualisiert:
**Kurse und Charts alle 15 Minuten** während der Handelszeiten, Kennzahlen und Score **werktags einmal täglich**.
Veröffentlicht wird alles auf **GitHub Pages**. Es gibt keinen Server und keine Kosten.

## Funktionen

| Bereich | Inhalt |
|---|---|
| **Bewertung** | KGV, Forward-KGV, PEG, KBV, KUV, EV/EBITDA, Free-Cashflow-Rendite, Dividendenrendite – farbig markiert im Vergleich zum Branchen-Median |
| **Qualität & Wachstum** | Eigenkapitalrendite, operative & Netto-Marge, Verschuldung, Umsatz- und Gewinnwachstum, erwartetes EPS-Wachstum |
| **Analysten** | Konsens (Starker Kauf … Verkaufen), Anteil Kaufempfehlungen, Verteilung, Kursziel und Potenzial, Gewinnrevisionen der letzten 90 Tage |
| **Momentum** | 52-Wochen-Performance, **Performance vs. S&P 500**, Abstand zur 200-Tage-Linie und zum 52-W-Hoch, Beta |
| **Score** | Gewichtete Kombination aus Bewertung (30 %), Analysten (25 %), Qualität (20 %), Wachstum (15 %), Momentum (10 %) |
| **Bedienung** | Suche, Schnellfilter („Günstig & stark“, „Wachstum fair bewertet“, „Value“, „Analysten-Lieblinge“, „Dividende“, „Vorsicht: teuer“), Filter als Tipp-Chips (Signal, Bewertung, Analysten, Index) plus Land/Region, Sektor und Kennzahlen-Grenzen, aktive Filter als entfernbare Chips, ein Sortiermenü („Bester Score“, „Höchstes Kurspotenzial“ …), vier Ansichten, Detailansicht mit Begründung, Favoriten ★, CSV-Export, teilbare Links (Filter stehen in der URL), Handy-tauglich |
| **Kurse & Chart** | Aktuelle Kurse (alle 15 Min. während der Handelszeiten, mit Uhrzeit des Kurses). In der Detailansicht ein **Kurs-Chart** mit den Zeiträumen **1 T · 5 T · 1 M · 6 M · YTD · 1 J · 5 J · Max**, Fadenkreuz zum Ablesen einzelner Kurse und der Vortagesschluss als Linie |
| **Quartalszahlen** | Nächster Termin der Quartalszahlen in der Detailansicht; in den letzten 7 Tagen davor ein Hinweis „Zahlen in X Tagen“ auf der Karte – Kurse springen an diesen Tagen oft stark |
| **Darstellung** | Drei Farbschemata – **Dunkel**, **Hell**, **Beige** – oder automatisch nach Gerät (Knopf ◐ oben rechts oder Einstellungen). **Firmenlogos** von financialmodelingprep.com (ersatzweise das Website-Symbol, sonst Initialen); abschaltbar in den Einstellungen |

### So funktioniert der Score

1. Jede Kennzahl wird in ein **Perzentil** umgerechnet (100 = bester Wert aller Aktien).
2. Bewertungskennzahlen und Verschuldung werden zu 70 % **innerhalb der eigenen Branche** verglichen
   (ein KGV von 25 ist für Software günstig, für eine Bank teuer) und zu 30 % gegen alle Aktien.
3. Negative Gewinne (KGV „neg.“) zählen als teuerst mögliche Bewertung.
4. Der Analysten-Konsens wird bei wenigen Analysten Richtung „neutral“ gedämpft.
5. Die fünf Säulen werden gewichtet und das Ergebnis erneut in ein Perzentil umgerechnet:
   **Score 80 = attraktiver als 80 % aller Aktien im Screener.**
   Signal: ≥ 90 Kaufkandidat · ≥ 70 Positiv · ≥ 30 Neutral · ≥ 10 Negativ · darunter Meiden. ETFs erhalten keinen Score.

Der Score ist eine **relative, rein quantitative Einordnung** – keine Kursprognose und keine Anlageberatung.

## Einrichtung (einmalig)

1. **GitHub Pages aktivieren:** Repository → *Settings* → *Pages* → *Build and deployment* → Source: **GitHub Actions**.
   ⚠ **Nicht** „Deploy from a branch“ – sonst veröffentlicht GitHub die README als Startseite statt des Tools.
2. **Workflow starten:** *Actions* → „Daten aktualisieren & Seite veröffentlichen“ → *Run workflow*.
   Nach ca. 3–5 Minuten ist die Seite erreichbar unter
   `https://<dein-github-name>.github.io/<repo-name>/` (der Link steht auch im Workflow-Lauf).
3. Danach läuft die Aktualisierung automatisch **Mo–Fr um 22:17 UTC** (nach US-Börsenschluss).
4. **Kurse & Charts:** *Actions* → „Kurse & Charts aktualisieren“ → *Run workflow* (einmal von Hand, danach automatisch).

## Signale: Wie gut waren die Kaufsignale? (Tab „Signale“)

Eine Art **Paper-Trading ohne Geld**: Jede Aktie wird ab dem Tag erfasst, an dem sie ein Kaufsignal bekommt, und ihre
Kursentwicklung seitdem verfolgt. Drei Signal-Arten (umschaltbar):

| Signal | Regel |
|---|---|
| **Score ≥ 95** | StockRatio-Score mindestens 95 |
| **Analysten: Starker Kauf** | Konsens Ø ≤ 1,5 bei mindestens 3 Analysten |
| **Starkes Kaufsignal** | Score ≥ 90, Analysten mind. „Kaufen“ (≥ 5 Analysten), Bewertung nicht teuer – wie bei den Benachrichtigungen |

- Je Signal: **Startdatum**, Einstiegskurs (Schlusskurs am Signal-Tag), aktueller Kurs, **Entwicklung seit Signal**,
  **Max. ↑ / Max. ↓** (höchster/tiefster Schlusskurs seitdem), **vs. S&P 500** im selben Zeitraum, Status **aktiv** oder
  **beendet am …** (mit Entwicklung bis dahin), Score damals und heute. Gemessen wird auch nach dem Ende weiter.
- **Auswertung nach Haltedauer** – ältere Signale sind aussagekräftiger: Nach **1 Woche, 1 Monat, 3 und 6 Monaten** wie viele
  Signale im Plus lagen, Ø Entwicklung, Ø gegenüber dem S&P 500 und wie oft der Index geschlagen wurde. Es zählen nur Signale,
  die die jeweilige Haltedauer schon erreicht haben.
- **Aussagekraft:** Neben dem Durchschnitt steht der **Median** und aus wie vielen verschiedenen Starttagen die Signale
  stammen. Kommen sie aus weniger als 10 Starttagen, ist die Kachel gestrichelt und mit „noch wenig aussagekräftig“
  markiert – dann spiegeln die Zahlen eher eine einzelne Marktphase als die Qualität des Signals.
- **Tagesarchiv:** Jeder Tageslauf legt zusätzlich einen Schnappschuss aller Scores, Teilnoten und Kennzahlen unter
  `archive/JJJJ-MM-TT.json` im Branch `signals` ab – Grundlage für spätere Backtests („Was hätte Score ≥ 90 vor einem Jahr
  gebracht?“).
- Aktive Signale stehen auch in der Detailansicht einer Aktie („Signal Starker Kauf seit …“).
- **Gegenprobe** (aufklappbar ganz unten im Tab): **alle Aktien**, nicht nur die Signale – einsortiert nach dem Score, den sie
  an einem früheren Archivtag hatten (Kaufkandidat … Meiden), und wie sich der Kurs seitdem entwickelt hat: Anzahl, Median,
  Ø, Anteil im Plus, S&P 500 zum Vergleich, dazu jede Aktie einzeln. Damit lässt sich prüfen, ob schlechte Scores vielleicht
  genauso Plus gebracht hätten. Grundlage ist das Tagesarchiv (Start 7. Dezember 2026), Startpunkte: erster Archivtag und
  ca. 1 Woche, 1/3/6 Monate und 1 Jahr zurück – die Aussagekraft wächst mit jedem Tag. Berechnet in `signals.py`
  (`data/cohorts.json`).
- **So entsteht es:** Nach jedem Tageslauf schreibt `stockratio/signals.py` den Verlauf fort und speichert ihn im Branch
  **`signals`** (ein Commit pro Lauf, die Historie bleibt erhalten); die Seite zeigt ihn als `data/signals.json`.
  Beim allerersten Lauf werden die „Starker Kauf“-Signale der **letzten 3 Monate rückwirkend** aus Yahoos monatlicher
  Analysten-Historie ermittelt (Startdatum auf den Monat genau, markiert mit „rückwirkend“). Score-Signale lassen sich nicht
  rekonstruieren und werden ab dem Start erfasst.

## CryptoRatio – Krypto-Analyse (eigene Seite)

Über den Umschalter ganz oben (**StockRatio · Aktien ⇄ CryptoRatio · Krypto**) wechselst du auf eine komplett eigene Seite
(`/crypto/`) für Kryptowährungen – gleiche Farbschemata, eigene Daten. Drei Tabs: **Übersicht · Signale · Analyse**.

**Übersicht**
- **Marktüberblick:** gesamte Marktkapitalisierung (24 h), Bitcoin-Dominanz, **Fear & Greed Index** mit 30-Tage-Verlauf und
  **Altcoin-Saison-Index** (wie viele der 50 größten Coins Bitcoin in 90 Tagen geschlagen haben).
- **Die Großen:** Bitcoin, Ethereum, Solana und XRP als eigene Karten mit Live-Kurs, Krypto-Score, 7-Tage-Verlauf, Trend,
  RSI, Abstand zur 200-Tage-Linie, Momentum-Rang und 30 Tagen.
- **Alle Coins (Top 250):** Suche, Schnellfilter (Favoriten, Kaufkandidaten, Aufwärtstrend, überverkauft, Top 20),
  Sortierung (u. a. Score, Momentum, vs. Bitcoin, Allzeithoch, Volatilität), Favoriten ★. Stablecoins und Wrapped-Token
  sind ausgeblendet (zuschaltbar).

**Signale** – Paper-Trading wie bei den Aktien
- Zwei Signale: **Krypto-Score ≥ 75** (Kaufkandidat) und **Aufwärtstrend** (Kurs und 50-Tage-Linie über der 200-Tage-Linie).
  Entschieden wird einmal täglich mit dem Tagesschluss (UTC); Einstieg = Schlusskurs des Signal-Tags. Neue Coins kommen
  automatisch dazu, ein Signal endet am ersten Tag ohne Signal (kommt es binnen 7 Tagen zurück, läuft es weiter).
- Je Signal: Startdatum, **wie lange der Coin schon dabei ist**, Einstieg → Live-Kurs, **Entwicklung seit Signal in %**,
  Max. ↑/↓, **vs. Bitcoin**, Entwicklung nach 1 W/1 M/3 M/6 M, Score damals und heute. Oben die Auswertung nach Haltedauer
  (im Plus, Ø, Median, vs. Bitcoin, Anzahl Starttage) – wie bei den Aktien.
- Weil der Score nur Tageskurse braucht, wurden die **90 Tage vor dem Start rückwirkend** berechnet („rückwirkend“
  markiert; nur Coins, die heute zu den Top 250 gehören – diese Werte sind daher eher zu gut). Coins, die schon vor diesen
  90 Tagen im Signal waren, zählen erst ab ihrem nächsten Einstieg.
- **Gegenprobe** (aufklappbar ganz unten): **alle Coins** nach ihrem Score vor 1 Woche, 1/3/6 Monaten und 1 Jahr und ihre
  Entwicklung seitdem (Median mit Balken, Ø, Anteil im Plus, Bitcoin zum Vergleich, jeder Coin einzeln) – plus ein
  **Langzeit-Test**: jede Woche seit 2023 alle Coins nach Score einsortiert und 30 bzw. 90 Tage gehalten. Ergebnis bisher:
  über 30/90 Tage lagen gute und schlechte Scores nah beieinander – der Score wirkt vor allem kurzfristig (1 Woche).
- Gespeichert im Branch **`crypto-signals`** (`signals.json` mit Verlauf, `cohorts.json`; ein Commit pro neuem Tag),
  berechnet von `stockratio/crypto_signals.py` im Workflow „Krypto-Kennzahlen aktualisieren“.

**Analyse**
- **Marktlage:** Bitcoin-Zyklus (Mayer-Multiple, 200-Wochen-Linie, Pi-Cycle), **Marktbreite** (Anteil der Top 100 über
  ihrer 200-Tage-Linie) und Zahl der Kaufkandidaten.
- **Krypto-Score 0–100** (Kaufkandidat · Positiv · Neutral · Negativ · Meiden) = 70 % kurzfristiger Momentum-Rang
  (Entwicklung über 14/21/30 Tage im Vergleich zu allen Coins) + 30 % Trend (200-Tage-Linie). Genau diese Kombination wird
  bei jedem Lauf an der Kurshistorie aller Coins mit Binance-Daten getestet.
- **„Was hat sich bewährt?“** (Tab Analyse) – Auswertungen statt Meinungen, jeweils neu berechnet:
  - *Score-Test:* jede Woche alle Coins nach Score sortiert – stärkste 20 % gegen schwächste 20 % (seit 2019/2023).
  - *Trendfolge:* nur investiert über der 200-Tage-Linie gegen „immer halten“ – je Coin seit Handelsbeginn auf Binance (ab 2017).
  - *Klassische Kaufsignale* (RSI unter 30, Kurs über 200-Tage-Linie, Golden Cross, Mayer-Multiple unter 0,8): wie oft
    lag ein Coin 90 Tage / 1 Jahr später im Plus – im Vergleich zu einem beliebigen Tag.
  - *Fear & Greed:* Bitcoins Entwicklung nach jeder Stimmungslage seit 2018.
  - Ehrlich gekennzeichnet: ohne Gebühren und nur mit Coins, die heute noch unter den Top 250 sind – die absoluten Zahlen
    sind deshalb zu hoch, aussagekräftig ist der Abstand.
- Erklärungen zu Trend, RSI, Score, Mayer-Multiple, Fear & Greed und den Datenquellen.
- **Detailansicht:** Chart (1 T · 7 T · 1 M · 3 M · 1 J · Max) mit 50- und 200-Tage-Linie, Fadenkreuz, regelbasierte
  **Einordnung** (Trend, RSI, Momentum, Stärke gegenüber Bitcoin, Allzeithoch, Schwankung, noch nicht freigegebene Coins,
  Handelsvolumen), aktive Signale des Coins, aufklappbar der **Test an der eigenen Kurshistorie** (Trendfolge gegen Halten
  mit Verlaufskurve, was nach den Kaufsignalen bei genau diesem Coin passierte, Mayer-Multiple) und **alle Kennzahlen**
  (Kursentwicklung, Technik, Markt). Preise in **$ oder €** (Knopf oben).
- **Daten:** Kurse live im Browser von **Binance** (alle 15 s) und **CoinGecko** (alle 2 Min.), Stimmung von alternative.me.
  Trend, RSI, Volatilität, Momentum und Altcoin-Saison berechnet `stockratio/crypto.py` alle 2 Stunden (Workflow
  „Krypto-Kennzahlen aktualisieren“) aus bis zu 1.000 Tageskursen und legt sie im Branch **`crypto-data`** ab; die Seite
  rechnet RSI und Trend mit dem Live-Kurs weiter.
- **Warum nicht CoinMarketCap?** Die CoinMarketCap-API braucht einen persönlichen API-Schlüssel, der in einer öffentlichen
  Webseite für jeden sichtbar wäre, und die kostenlose Stufe erlaubt keine Kurs-Historie. CoinGecko liefert dieselben
  Marktdaten ohne Schlüssel; in der Detailansicht gibt es trotzdem einen Link zu CoinMarketCap.

## Aktuelle Kurse & Charts

Kennzahlen und Score werden einmal am Tag berechnet – der **Kurs** dagegen wird laufend nachgeladen:

- Der Workflow „Kurse & Charts aktualisieren“ läuft Mo–Fr während der Handelszeit in einer Schleife: **alle 10 Minuten
  von 06:00 bis 22:25 UTC** (Europa + USA), nachts alle 30 Minuten für Asien/Pazifik. GitHub führt geplante Läufe im
  15-Minuten-Takt nur unzuverlässig aus – deshalb startet sich der Job vor dem 6-Stunden-Limit selbst neu; die Zeitpläne
  wecken ihn nur, falls die Kette abreißt. Er lädt für alle Aktien Kurs, Tagesänderung
  und Chartdaten und legt sie im Branch **`live-data`** ab (nur ein Commit, der jedes Mal ersetzt wird).
- Die Webseite liest diese Daten direkt (raw.githubusercontent.com) und lädt sie alle 5 Minuten neu, solange sie offen ist.
- Mit dem Kurs werden auch die **kursabhängigen Kennzahlen** angepasst: KGV, Forward-KGV, PEG, KBV, KUV, Marktkapitalisierung,
  Dividenden- und FCF-Rendite, Kursziel-Potenzial, Abstand zu 200-Tage-Linie und 52-W-Hoch, 52-Wochen-Performance und
  „vs. S&P 500“. **Score und Signal** bleiben auf dem Stand der täglichen Berechnung.
- In der Detailansicht steht die **Uhrzeit des Kurses** (z. B. „Kurs von heute 21:00 Uhr · NasdaqGS“), ein grüner Punkt
  zeigt einen Kurs jünger als 30 Minuten. US-Kurse von Yahoo sind Echtzeit-Kurse, europäische meist 15 Minuten verzögert.
- **Wechselkurse** für die €/$-Umrechnung im Portfolio kommen mit jedem Kurs-Lauf frisch mit (nicht nur einmal am Tag).
- Ein Kurs ist damit meist höchstens ca. 10–15 Minuten alt.
  Für Kurse auf die Sekunde bräuchte es einen eigenen Server bzw. einen kostenpflichtigen Kursdienst.

> Der Workflow veröffentlicht nur vom **Standard-Branch** des Repositories.

## Favoriten, Portfolio & Watchlist

- **Favoriten (★):** Mit dem Stern an jeder Aktie an- und abwählen; „★ Favoriten“ zeigt nur diese.
  Beim allerersten Besuch sind die Werte aus [`watchlist.txt`](watchlist.txt) vorausgewählt.
- **Mein Portfolio:** Positionen mit Kaufbetrag (oder Stückzahl), **Kaufdatum** und **Kaufkurs** erfassen
  (ohne Kaufkurs zählt der aktuelle Kurs). Zwei Ansichten, Anzeige umschaltbar zwischen **€ und $**:
  - **Wertentwicklung:** aktueller Wert, Kaufdatum und Entwicklung je Position seit Kauf (in % und €), dazu die
    Entwicklung des ganzen Portfolios seit Kauf und heute. Nachkäufe aus dem Kaufplan ergeben einen Durchschnittskurs.
  - **Analyse:** die Positionen wie im Screener (Karten bzw. Tabelle mit allen Kennzahlen-Ansichten) plus
    **Warnsignale** – z. B. Score seit Kauf um ≥ 15 Punkte gefallen, Signal „Negativ“/„Meiden“, Analysten nur „Halten“,
    Gewinnschätzungen gesenkt, Kurs unter der 200-Tage-Linie oder über dem Kursziel. Standardmäßig nach den
    meisten Warnsignalen sortiert.
- Favoriten und Portfolio werden **nur im Browser** gespeichert (nicht im Repository). Mit
  „Auf anderes Gerät übertragen“ entsteht ein Link, der beides auf ein anderes Gerät kopiert.
- **watchlist.txt** legt fest, welche Werte *zusätzlich* zu S&P 500 und MSCI World geladen werden
  (z. B. ETFs oder Nebenwerte). Nur geladene Werte können ins Portfolio aufgenommen werden.
  ETFs werden angezeigt (Kurs, Performance), erhalten aber keinen Score.

Ticker-Endungen: `.DE` Xetra · `.L` London · `.PA` Paris · `.AS` Amsterdam · `.SW` Schweiz ·
`.MI` Mailand · `.MC` Madrid · `.CO` Kopenhagen · `.ST` Stockholm · `.T` Tokio · `.HK` Hongkong ·
`.TO` Toronto · US-Aktien ohne Endung.

### Take Profit & Stop Loss im Portfolio

Im Portfolio erzeugt **„🎯 TP & SL generieren“** für jede Position ein Kursziel und eine Verlustgrenze (gleiche Methode
wie im Kaufplan, ausgehend vom aktuellen Kurs). Die Werte werden **festgehalten**, bis du sie neu generierst
(alle oder einzeln mit ↻), und zeigen den möglichen Gewinn/Verlust in €/$, Summen fürs ganze Portfolio und einen
Hinweis, sobald ein Ziel erreicht ist. „Liste kopieren“ liefert alle Werte als Text, z. B. zum Eintragen beim Broker.
Käufe aus dem Kaufplan übernehmen automatisch dessen TP/SL. Gespeichert getrennt vom Portfolio.

**Broker-Grenze:** Standard ist **Revolut** – Take Profits liegen dann höchstens **+45 %** über dem Kurs
(Revolut lehnt Verkaufs-Limits über 150 % des aktuellen Kurses ab; 5 % Puffer für Kursbewegungen bis zur Order).
Ältere, zu hohe Werte werden markiert und auf den erlaubten Wert angepasst. Umschaltbar auf „Ohne Broker-Grenze“.

## Kaufplan (+)

- Mit **+** an jeder Aktie (Tabelle, Karte, Detailansicht) landet sie im **Kaufplan** (Knopf oben rechts).
- Betrag in € eingeben → automatische Aufteilung: **Intelligent** (Gewicht ∝ Score², hohe Schwankung −max. 10 %,
  max. 40 % / min. 5 % je Position) oder **gleichmäßig**.
- Je Position **Take Profit** (Analysten-Kursziel, sonst Chance/Risiko 2,5 : 1), **Stop Loss** (8 % × Beta, 6–20 %)
  und Chance/Risiko-Verhältnis.
- **Gekauft / Auslassen** markieren. Beim ersten Markieren wird die Aufteilung **eingefroren** (❄) – ausgelassenes
  Geld bleibt uninvestiert, die übrigen Beträge verschieben sich nicht. „Auftauen“ verteilt den Rest neu.
- **OK** überträgt die gekauften Positionen ins Portfolio (bestehende Positionen werden ergänzt, nie überschrieben).

## Benachrichtigungen (🔔 oben rechts)

Einstellbar (jeweils an/aus):
- **Portfolio: starke Verschlechterung** – z. B. Analysten von „Kaufen“ auf „Verkaufen“ oder Signal fällt um zwei Stufen
- **Portfolio: deutliche Verbesserung** · **Favoriten mit überwachen**
- **Take Profit / Stop Loss erreicht** (für im Portfolio generierte Werte)
- **Markt: neue starke Kaufsignale** – Aktien außerhalb des Portfolios, die neu auf Score ≥ 90, Analysten „Kaufen“ und faire Bewertung steigen
- **Handelstage Mittwoch & Freitag** – morgens Übersicht über Portfolio, Warnungen, Top-Kaufsignale und Kaufplan

**So funktioniert es:** Der Workflow „Benachrichtigungen senden“ schickt Mo–Fr um 05:31 UTC (≈ 6:30 / 7:30 Uhr)
einen Web-Push ohne persönliche Daten. Der Service Worker auf dem Handy lädt die neuen Daten, vergleicht sie mit
dem letzten Stand und deinem Portfolio (das das Gerät nie verlässt) und zeigt nur relevante Hinweise.
Ohne Push (oder wenn die App vor dem Push geöffnet wird) prüft die Seite beim Öffnen und zeigt die Hinweise als
Benachrichtigung an; im Verlauf steht jeweils „per Push“ oder „beim Öffnen der App“. Ein Tipp auf einen Hinweis öffnet
genau die genannten Aktien im Screener (z. B. alle neuen Kaufsignale zusammen). Fehlen die Secrets, wird der
Workflow rot statt still nichts zu senden.

**Einmalige Einrichtung** (in der App unter 🔔 → „Push auch bei geschlossener App“):
1. „Benachrichtigungen aktivieren“ und erlauben
2. „🔑 Schlüssel erzeugen“ – das Schlüsselpaar entsteht auf dem Gerät; den privaten Schlüssel (wird nur einmal
   angezeigt) als Repository-Secret `VAPID_PRIVATE_KEY` speichern (Settings → Secrets and variables → Actions)
3. „Abo-Code kopieren“ → Secret `PUSH_SUBSCRIPTIONS` (mehrere Geräte als JSON-Liste; weitere Geräte über den
   „Übertragen“-Link einrichten, damit sie denselben Schlüssel nutzen)
4. Actions → „Benachrichtigungen senden“ → Run workflow mit Typ `test`

## Lokal ausführen

```bash
pip install -r requirements.txt
python -m stockratio.universe     # Aktienliste aktualisieren (optional)
python -m stockratio.build        # Kennzahlen laden -> site/data/stocks.json (ca. 1 Minute)
python -m http.server -d site 8000
# Browser: http://localhost:8000
```

Tests: `pip install pytest && python -m pytest`

## Aufbau

```
stockratio/
  yahoo.py      Yahoo-Finance-Client (eine Anfrage pro Aktie, Retry/Backoff)
  universe.py   Aktienliste: S&P 500 (Wikipedia), MSCI World (SPDR-ETF-Bestand, ISIN -> Ticker), Watchlist
  metrics.py    Kennzahlen aus den Rohdaten (inkl. Währungsumrechnung, PEG-Berechnung)
  scoring.py    StockRatio-Score und Branchen-Mediane
  build.py      Lädt alles, berechnet Score, schreibt site/data/stocks.json
  live.py       Kurse, Charts und Wechselkurse (Branch live-data)
  signals.py    Signal-Verlauf und Tagesarchiv (Branch signals)
  crypto.py     CryptoRatio-Kennzahlen (Branch crypto-data)
  crypto_analysis.py  Backtests und Signal-Statistiken für CryptoRatio
  crypto_signals.py   Krypto-Signal-Tracking und Gegenprobe (Branch crypto-signals)
data/
  universe.csv  Aktuelle Aktienliste (Fallback, falls eine Quelle ausfällt)
  isin_map.json Cache ISIN -> Yahoo-Ticker
site/           Statische Webseite (HTML/CSS/JS ohne Build-Schritt), site/crypto/ = CryptoRatio
watchlist.txt   Eigene Zusatz-Aktien
```

**Robustheit:** Fällt eine Indexquelle aus, bleibt die bisherige Liste erhalten. Aktien, die an einem Tag
nicht geladen werden können, werden aus dem letzten veröffentlichten Stand übernommen und mit ⚠ markiert.
Gelingt weniger als die Hälfte, bricht der Lauf ab und die alte Seite bleibt online.

**Hinweise zu den Daten:** Die MSCI-World-Liste stammt aus dem Bestand des SPDR MSCI World UCITS ETF und
kann vom offiziellen Index leicht abweichen. Performancewerte sind in Heimatwährung der Aktie.
Yahoo-Daten sind inoffiziell und können Lücken oder Fehler enthalten.
