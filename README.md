# Malungs mantalslängder (1642–1654)

🔗 **Öppna den interaktiva visningen:** https://staffanbetner.github.io/mantalmalung/

## Bakgrund

Malungs prästgård och kyrkoarkiv brann 1797, vilket gör att husförhörslängder saknas före 1803 och ministerialböcker i huvudsak är bevarade först från 1775. De årliga **mantalslängderna** (från 1640-talet och framåt) utgör därför en viktig ryggrad för att följa gårdar, brukare och hushållsstrukturer i Malungs socken genom 1600- och 1700-talen.

Det här projektet är en lokal, källtrogen och källkritisk digitalisering av Malungs mantalslängder — för närvarande **1642–1654** (13 sammanhängande år, 235 gårdsenheter och över 1 950 årslänkar) — med målet att successivt bygga vidare framåt och bakåt i tid.

## Metod & arkitektur

Systemet bygger på tre principer:

1. **Stenhård separation mellan Lager 1 (källa) och Lager 2 (tolkning):**
   - **Lager 1** bevarar exakt originalstavning, kolumnordning, sid- och radföljd samt skrivarens egna räkne- och kolumnfel.
   - **Lager 2** innehåller spårbara tolkningar ovanpå källan: normaliserade namnformer, gårdsenheter (`FarmUnit`), sammanhängande brukarbanor (Gantt-linjer), tidsbunden platshierarki (t.ex. *Sillerö* utbrutet ur *Bjuråker* 1643, *Lillmon* ur *Mon* 1653, *Millesjö* 1653+) och källkritiska rättelser.
2. **Obligatoriska kontrollsummor:**
   - Varje transkriberat år valideras matematiskt mot längdens egna kolumn-, sid- och sockensummor. Eventuella avvikelser (t.ex. pappersskadan 1642, klumpsummorna 1651–1652 eller kolumnförskjutningarna 1654) flaggas och dokumenteras öppet.
3. **Tvåpass-transkribering mot konfirmeringsbias:**
   - Nya längder transkriberas först *blint* direkt från originalbilderna (Pass 1) utan att snegla på grannåren, så att riktiga brukarbyten eller nya gårdar inte "läses bort" av gammal vana. Först i Pass 2 görs kontrollsummering, detaljzoom på svårlästa partier samt korskontroll mot grannår och äldre avskrifter.

## Hur det är byggt

Transkriberingsflödet, koden (Python + FastAPI + statisk webbexport) och Lager 2-länkningen är framför allt byggda tillsammans med **Gemini Neon** (i Antigravity), med grunden lagd i ett tidigt skede tillsammans med GitHub Copilot i VS Code — kombinerat med manuell källkritik, paleografisk granskning och befintligt släktforskningsarbete för Malung.

- **Tidslinje (Gantt):** Följ gårdar och brukare över tid med filter på by-sjok, by, platshierarki (*backcastad* / *ihoprullad*) och lager (*Lager 2 korrigerad* / *Lager 1 rå källa*).
- **Årsblad:** Varje år i exakt det årets egen originalkolumnordning, inklusive underrader (t.ex. `far`, `mor`, `knekt`, `inbrukare` 1653–1654).
- **Översikt & kontrollsummor:** Samlad avstämning av kontrollsummor, skatteregimer och mantalsskrivna per by.
- **CSV-export:** Ladda ned en Excel-vänlig tidslinje (`UTF-8 BOM`, `;`).

---

*Denna webbplats är en automatgenererad, skrivskyddad statisk export utan originalbilder (av upphovsrättsliga skäl).*
