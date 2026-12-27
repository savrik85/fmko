# Zaměstnanci podruhé: SMS všem, masér vybírá sám, kondiční trenér varuje

Stav: návrh ke schválení (27. 12. 2026). Směr schválil uživatel ve výběru funkcí 26. 12. („zaměstnancům půjde psát SMS
a odpoví podle skutečných dat“, „masér si ráno sám vybere nejunavenější“, „kondiční trenér předem varuje, když hráč
nechodí na tréninky“). Navazuje na vedoucího mužstva (`2026-12-27-team-manager-design.md`).

## Co ukázala data (kopie produkce z 22. 12., 39 lidských klubů)

- **Zprávy:** za 30 dní přišlo od zaměstnanců přes 600 zpráv. Odpovědět nejde na žádnou.
- **Masáž:** 76 dokončených, 31 bez jakéhokoli efektu, protože vybraní hráči měli kondici 100 %. Každý pátý vybraný
  hráč navíc nenastoupil v základu (167 z 207 nastoupilo).
- **Únava před zápasem:** v klubech s masérem je ve 42 % ligových zápasů celý základ na 100 %. Tam masáž nemá co zlepšit.
- **Masér sám proti trenérovi** (65 stejných zápasů): 12,0 bodu kondice celkem proti 11,2. Lepší výběr tedy skoro nic
  nepřidá. Přínos je v tom, že trenér nemusí vybírat a neplatí za nic.
- **Plán hubnutí** (30 plánů): kdo během něj trénoval aspoň čtyřikrát, zhubl v 17 případech ze 17. Kdo míň, v 1 ze 13.
- **Dá se to poznat předem?** Jen zčásti. Docházka pod 60 % by chytila 8 z 13 neúspěšných, zbytečně by varovala u 2 z 18
  (docházka měřená až dnes, proto spíš horní odhad). Po prvním týdnu je to jasnější: nejvýš jeden trénink chytí 7 z 12,
  planý poplach 3 z 18.

## Co se změní

### 1. SMS každému zaměstnanci
- Každý má vlastní vlákno s obličejem jako vedoucí mužstva. Jeho hlášení chodí tam, ne do vlákna podle role.
- Vlákno vznikne prvním hlášením nebo tlačítkem „Napsat SMS“ na stránce Zaměstnanci. Žádná hromada představovacích zpráv.
- Pod zprávou jsou hotové otázky. Odpovídá na ně kód z dat a jsou zdarma. Na jiné řeči odpovídá model za běžný kredit
  a jen z faktů, která dostane; na co data nemá, to řekne.
- Kdo z klubu odejde, tomu už psát nejde, vlákno zůstane ke čtení.

| Role | Na co odpoví | Úkol na jedno klepnutí |
|---|---|---|
| Lékař | kdo je zraněný a na jak dlouho | péče o zraněného, prohlídka |
| Masér | kdo je před zápasem unavený | masáž před zápasem |
| Kondiční trenér | kdo má nadváhu nebo podváhu a jestli chodí trénovat | plán hubnutí, nabírání |
| Asistent trenéra | kdo se na tréninku zlepšuje a kdo stojí | nácvik standardek |
| Trenér mládeže | kdo z mladých roste | individuální plán |
| Trenér brankářů | jak jsou na tom brankáři | individuální trénink |
| Psycholog | kdo má špatnou náladu a kdo chce pryč (slovy) | sezení s hráčem |
| Správce hřiště | stav trávníku a co je rozbité | příprava trávníku |
| Obsluha | co dochází na skladě | grilovačka |
| Šéf fanklubu | jak jsou fanoušci spokojení a proč | choreo |
| Ekonom | jak dopadl týden a kterým sponzorům končí smlouva | péče o sponzory |
| Skaut | na čem dělá a kolik mu zbývá | jen odkaz na stránku úkolů |

Odpovědi říkají jen to, co trenér vidí na stránkách hry. Skryté hodnoty (talent, náchylnost ke zranění) ne.

### 2. Úkol rovnou z SMS (navíc proti výběru)
Pod odpovědí, ze které úkol plyne, je tlačítko s cenou: „Promasíruj je (300 Kč)“. Platí stejná pravidla, ceny a oddech
jako na stránce Zaměstnanci (`createStaffTask`). Psaný text úkol nezadá, jen klepnutí na tlačítko.

### 3. Masér vybírá sám
- Při zadání je předvolené „Ať vybere masér“. Ruční výběr zůstává.
- Ráno v den zápasu vezme až pět nejunavenějších z těch, kdo mají nastoupit (uložená sestava, jinak nejlepší dostupní),
  potom z lavičky. Omluvené, zraněné a hráče se stopkou vynechá.
- Když jsou všichni na 100 %, napíše to, vrátí celých 300 Kč a nemá týden oddechu. Platí i při ručním výběru.

### 4. Kondiční trenér varuje
- Při výběru hráče na plán hubnutí nebo nabírání je u jména docházka („na trénink chodí 4krát z 10“), pod 60 % červeně
  s jednou větou, že se plán nejspíš mine účinkem. Zadat ho jde i tak.
- Totéž u plánů pro mladé a brankáře, i tam se hráč zlepšuje jen na tréninku.
- Po prvním týdnu plánu napíše jednu SMS, když hráč trénoval nejvýš jednou. Trenér pak může hráči napsat; slib, že bude
  chodit, už dnes docházku zvedá (`messaging/attendance-pledge.ts`).

### 5. Zranění z tréninku hlásí lékař
Dnes chodí pod jménem Zdravotník do vlákna „Správce hřiště“ (`season/league-round.ts:1112`). Půjdou do vlákna lékaře,
bez lékaře do vlákna „Zdravotník“.

## Co se nemění
Ceny úkolů, síla masáže, oddech po zápasovém úkolu, rychlost hubnutí ani denní bonusy. AI kluby se netýká. Nic nenutí být online.

## Možnosti, které jsem zvažoval

| Varianta | Pro | Proti |
|---|---|---|
| **Vlastní vlákno pro každého** (doporučuji) | stejné jako vedoucí, je jasné, kdo píše | až 13 vláken, dnes jich ale podle rolí je skoro stejně |
| Jedno společné vlákno „Realizační tým“ | v telefonu jeden řádek | hra musí hádat, komu otázka patří, hotových otázek by byly dva tucty |
| Odpovídání ve starých vláknech podle role | zůstane historie | po výměně lékaře by nový člověk pokračoval v cizím rozhovoru |

## Technicky
- Bez migrace. Volba „ať vybere masér“ a „už jsem varoval“ patří do `staff_tasks.params` (JSON).
- Společný základ z `staff/team-manager-sms.ts` (fakta → téma → složená odpověď → model na zbytek) rozdělit na obecnou část
  a jeden malý soubor na roli. `sendStaffSystemMessage` u konkrétního člověka nahradit vláknem ze `staff-conversation.ts`.
- Docházka z `teams.training_attendance`, aspoň 8 tréninků, jinak se neukazuje nic.
- Peníze zpět za masáž přes stávající `cancelTask` s novým důvodem, jednou na úkol.

## Ověření
Testy: masér bere jen nastupující, při 100 % vrací peníze jednou a neodpočívá, opakovaný ranní běh nic nezdvojí; úkol
z SMS strhne stejnou cenu a při obsazeném zaměstnanci vrátí srozumitelnou větu; varování přijde jednou; odpověď každé role
sedí s daty; lékař po výhozu neodpovídá. Celý průchod na localhostu a v Chromu na počítači i 375 px, každá role zvlášť.
