# KONZERTRADAR

Persönlicher Konzert-Feed auf Basis der eigenen Apple-Music-Mediathek. Läuft komplett auf GitHub: Pages zeigt die App, eine Action sucht täglich nach Konzerten und schickt Push-Nachrichten.

## So funktioniert es

- `data/artists.json` enthält alle Artists der Mediathek mit Ranking. Score = 65 % Plays + 35 % Songanzahl (beides logarithmisch), plus bis zu 5 Punkte für Favoriten. Kollaborationen wie „Mine & Fatoni“ werden auf die Einzel-Artists verteilt.
- Hauptquellen ohne Schlüssel: die Programmseiten von zehn Hamburger Venues (Mojo, Große Freiheit 36, Uebel & Gefährlich, Knust, Logo, Markthalle, Gruenspan, Fabrik, Barclays Arena, Stadtpark Open Air) und Resident Advisor für alle Städte aus `config.json`. Die Leser stehen in `scripts/sources.mjs`. Baut eine Venue ihre Website um, liefert sie 0 Termine, bis der Leser angepasst ist; das steht dann im Log der Action.
- `scripts/fetch-concerts.mjs` läuft täglich um 07:23 UTC. Die Top 300 werden jeden Tag geprüft, der Rest rotierend in 7 Tagen. Quellen: Ticketmaster Discovery API und optional Bandsintown.
- Neue Konzerte gehen als Push raus, wenn sie im Radius einer Stadt aus `config.json` liegen oder ein Top-25-Artist irgendwo spielt. Am Vortag eines Konzerts im Radius kommt eine Erinnerung.
- Preise und Ticketstatus kommen von Ticketmaster (Preisspanne, Vorverkaufsstart) und Bandsintown (ausverkauft). Ist der Key für die Ticketmaster Inventory Status API freigeschaltet, kommen „wenige Tickets“ und „ausverkauft“ täglich aktuell dazu. Wechselt ein Konzert in deiner Region auf „wenige Tickets“ oder „ausverkauft“, gibt es einen Push.
- `data/radar.ics` ist ein abonnierbarer Kalender mit Erinnerung am Vortag.
- Beim ersten Prüfen eines Artists werden bestehende Termine still übernommen, damit kein Push-Spam entsteht.

## Einrichtung (ca. 10 Minuten)

1. Neues **öffentliches** Repo `konzertradar` anlegen und den Inhalt dieses Ordners hochladen. (GitHub Pages ist für private Repos nur mit Pro-Account kostenlos. Das Artist-Ranking inklusive Plays ist damit öffentlich sichtbar.)
2. **Settings › Pages › Source: GitHub Actions** wählen.
3. Ticketmaster-Key holen: auf developer.ticketmaster.com registrieren, „Consumer Key“ kopieren.
4. **Settings › Secrets and variables › Actions › New repository secret**:
   - `TM_API_KEY`: Ticketmaster Consumer Key
   - `NTFY_TOPIC`: ein schwer zu erratender Name, z. B. `konzertradar-7f2k9q`
   - `BIT_APP_ID` (optional): Bandsintown app_id, falls vorhanden
5. In `config.json` bei `appUrl` deinen GitHub-Namen eintragen.
6. ntfy-App aufs iPhone, den Kanal aus `NTFY_TOPIC` abonnieren.
7. **Actions › Konzerte aktualisieren › Run workflow** einmal manuell starten. Danach läuft es täglich.

## Anpassen

`config.json`:

| Feld | Bedeutung |
|---|---|
| `watch` | Städte für Push und Kalender, je mit `lat`, `lon`, `radiusKm`. Mehrere möglich. |
| `countries` | Länder, deren Konzerte gespeichert werden |
| `notify.newMinScore` | Mindest-Score für Push bei neuen Konzerten im Radius |
| `notify.anywhereMaxRank` | Top-N-Artists, die auch außerhalb des Radius gemeldet werden |
| `notify.reminderMinScore` | Mindest-Score für die Vortags-Erinnerung |
| `notify.availability` | Push bei „wenige Tickets“ oder „ausverkauft“ |
| `scan.dailyTop` | So viele Top-Artists werden jeden Tag geprüft |
| `scan.rotationDays` | Der Rest wird über so viele Tage verteilt |

Stadt und Radius in der App gelten nur für die Anzeige im Browser.

## Mediathek aktualisieren

Musik-App am Mac: Ablage › Mediathek › Mediathek exportieren. Dann entweder

- in der App unter SETUP die Datei ablegen und die erzeugte `artists.json` nach `data/` hochladen, oder
- lokal `node scripts/import-library.mjs Mediathek.xml` ausführen und `data/artists.json` committen.

## Grenzen

- Ticketmaster deckt nicht alles ab. Viele deutsche Konzerte laufen nur über Eventim, und dafür gibt es keine offene Schnittstelle. Bandsintown schließt einen Teil der Lücke, vergibt app_ids aber nicht mehr automatisch.
- Treffer werden nur bei exakt gleichem Artist-Namen übernommen. Das verhindert Fehltreffer, kann aber Schreibvarianten verpassen.
- Die Startdaten in `data/concerts.json` (Quelle „web“) stammen aus einer manuellen Websuche vom 22.12.2026, inklusive drei offizieller Preise.
- Preise sind die Ticketmaster-Angaben ohne Gebühren. Eventim-Preise und Resale-Preise fließen nicht ein. Ohne freigeschaltete Inventory Status API bleibt „wenige Tickets“ leer; „ausverkauft“ kommt dann nur über Bandsintown.

## Testen ohne Internet

```
MOCK=1 DRY_RUN=1 TM_API_KEY=x BIT_APP_ID=y node scripts/fetch-concerts.mjs
```
