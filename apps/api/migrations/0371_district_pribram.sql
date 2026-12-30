-- Okres Příbram: obce se zajímavostmi, příjmení a místní sponzoři pro novou okresní ligu.
--  * Obce: Wikidata a Wikipedie, 30. 12. 2026
--  * Příjmení: prijmeni.cz
--  * Firmy: ARES a firmy.cz
--  * Fotbalové kluby: fotbalunas.cz
-- Idempotentní: INSERT OR IGNORE / WHERE NOT EXISTS. Okres se tím neotevírá, to dělá administrace.

-- ═══ OBCE (120) ═══
INSERT OR IGNORE INTO villages (id, name, district, region, population, size, lat, lng, flavor_facts) VALUES
('pb-pribram', 'Příbram', 'Příbram', 'Středočeský kraj', 32773, 'city', 49.6900, 14.0105, '["Na dole Vojtěch tu v roce 1875 jako první na světě dosáhli hloubky tisíc metrů", "Nad městem stojí barokní poutní areál Svatá Hora", "Hornické muzeum vozí návštěvníky štolou v důlním vláčku", "Meteorit z roku 1959 byl první, kterému díky fotografiím spočítali dráhu", "Od poloviny 20. století se tu těžil uran"]'),
('pb-dobris', 'Dobříš', 'Příbram', 'Středočeský kraj', 8870, 'town', 49.7812, 14.1672, '["Město rukavic: první rukavičkářská živnost tu začala v roce 1865", "Rokokový zámek má francouzskou i anglickou zahradu a po válce sloužil spisovatelům", "Bývalá synagoga je dnes kulturní dům", "Rybníky ve městě se jmenují Papež a Koryto"]'),
('pb-sedlcany', 'Sedlčany', 'Příbram', 'Středočeský kraj', 6767, 'town', 49.6606, 14.4267, '["Odtud pochází sýr Hermelín z místních mlékáren", "Na Cihelném vrchu stojí hvězdárna Josefa Sadila", "V roce 1580 získal město Jakub Krčín, stavitel jihočeských rybníků", "Ve znaku je rožmberská pětilistá růže", "Za války se museli místní vystěhovat"]'),
('pb-rozmital-pod-tremsinem', 'Rožmitál pod Třemšínem', 'Příbram', 'Středočeský kraj', 4244, 'town', 49.6020, 13.8643, '["Učil tu Jakub Jan Ryba, autor nejznámější české vánoční mše", "K vidění je model chrámu svatého Víta ze slámy", "První hodiny dostala městská brána v roce 1649", "Vrch Třemšín měří 827 metrů", "Městu se říkalo také Rosenthal"]'),
('pb-breznice', 'Březnice', 'Příbram', 'Středočeský kraj', 3577, 'town', 49.5577, 13.9507, '["Renesanční zámek nechali postavit Lokšanové", "Každý rok na přelomu července a srpna je na náměstí pouť", "Synagogu po požáru v roce 1821 přestavěli", "Jméno má město nejspíš po potoku Březná", "Zdejší sportovní klub má v názvu rok 1918"]'),
('pb-sedlec-prcice', 'Sedlec-Prčice', 'Příbram', 'Středočeský kraj', 2979, 'village', 49.5719, 14.5326, '["Cíl slavného pochodu Praha-Prčice, který zná celá republika", "Kraji kolem se říká Český Meran", "Odtud byl Vítek z Prčice, předek rodu Vítkovců", "Sedlec a Prčice se spojily v roce 1957", "K městu se počítají desítky vesnic a osad"]'),
('pb-jince', 'Jince', 'Příbram', 'Středočeský kraj', 2524, 'village', 49.7863, 13.9787, '["Ve znaku je trilobit, na stráni Vinice jich tu našli nejvíc", "Trilobity tu zkoumal Joachim Barrande", "Narodil se tu houslista Josef Slavík", "Kasárna stojí od roku 1924, kdy v Brdech vznikala dělostřelecká střelnice", "O zdejších železných hutích se píše už za Václava IV. v roce 1390"]'),
('pb-milin', 'Milín', 'Příbram', 'Středočeský kraj', 2209, 'village', 49.6320, 14.0460, '["U Slivice nedaleko odtud skončila jedna z posledních bitev druhé světové války v Evropě", "Bitvu u Slivice tu každý rok znovu předvádějí", "Pomník u Slivice je z roku 1970", "Partnerské město je italské Ledro", "Okolím vedla Zlatá stezka"]'),
('pb-novy-knin', 'Nový Knín', 'Příbram', 'Středočeský kraj', 2154, 'village', 49.7881, 14.2936, '["Na Kocábě se tu rýžovalo zlato a v bývalé Mincovně je o něm expozice", "V roce 2014 se tu konalo mistrovství České a Slovenské republiky v rýžování zlata", "Ve štolách pod Chvojnou má laboratoř Akademie věd", "Odtud byla Anna Holinová, láska Jana Nerudy", "Kníže Bedřich tu pobýval v roce 1186"]'),
('pb-bohutin', 'Bohutín', 'Příbram', 'Středočeský kraj', 2063, 'village', 49.6556, 13.9439, '["V dolech Štefánik, Řimbaba a Štěpánka se tu těžilo stříbro a olovo", "O historii vypráví Muzeum Bohutínska", "V roce 1932 tu měl Sokol vlastní biograf", "Kaple s křížem stojí v Havírně"]'),
('pb-stara-hut', 'Stará Huť', 'Příbram', 'Středočeský kraj', 1650, 'village', 49.7823, 14.1974, '["Karel Čapek tu nad rybníkem Strž trávil léta 1933 až 1938", "Čapkův dům je od roku 1961 památníkem", "Hraje se tu národní házená", "Na návrší Králova stolice se u altánu sbíhá šest cest", "Železo se tu tavilo už v roce 1674"]'),
('pb-nova-ves-pod-plesi', 'Nová Ves pod Pleší', 'Příbram', 'Středočeský kraj', 1562, 'village', 49.8318, 14.2753, '["Najdete tu Muzeum trabantů", "Na Pleši vzniklo první lůžkové sanatorium pro nemocné tuberkulózou v Čechách", "Kdysi se tu těžilo zlato", "V kronikách je ves od roku 1304"]'),
('pb-kosova-hora', 'Kosova Hora', 'Příbram', 'Středočeský kraj', 1373, 'village', 49.6542, 14.4718, '["Místní jí říkají Kosovka", "Na zámku jsou sgrafita s kruhovými terči", "Synagoga připomíná jednu z největších židovských obcí v Čechách", "Roste tu vzácná kručinka křídlatá"]'),
('pb-petrovice', 'Petrovice', 'Příbram', 'Středočeský kraj', 1324, 'village', 49.5543, 14.3374, '["Obří kámen Husova kazatelna je viklan, dá se rozhoupat", "Rozhledna Kuníček je šedesátimetrová ocelová věž z roku 2003", "Hasiči tu mají sbor od roku 1878", "Ve 12. století tu žil vladyka Petr s bratrem Obidenem"]'),
('pb-obecnice', 'Obecnice', 'Příbram', 'Středočeský kraj', 1261, 'village', 49.7162, 13.9474, '["Vodní nádrži u vsi se říká Octárna, hráz je dlouhá 365 metrů", "Vesnici se přezdívalo Bečánov", "Albrechtický potok pramení pod Tokem, nejvyšším vrchem Brd", "Octárnu stavěli v letech 1962 až 1964"]'),
('pb-mala-hrastice', 'Malá Hraštice', 'Příbram', 'Středočeský kraj', 1175, 'village', 49.8076, 14.2799, '["Na zdejším železničním přejezdu se točil seriál 30 případů majora Zemana", "Na trati tu vznikaly i záběry pro film Obecná škola", "Cukrárna Stáňa byla několikrát vyhlášená jako nejlepší", "V roce 2019 tu natáčeli Poldové a nemluvně"]'),
('pb-krasna-hora-nad-vltavou', 'Krásná Hora nad Vltavou', 'Příbram', 'Středočeský kraj', 1143, 'village', 49.6047, 14.2775, '["Ve 13. a 14. století se tu dolovalo zlato", "Antimon se tu těžil až do začátku devadesátých let", "První výsady dala městu královna Eliška Přemyslovna", "Pomník z roku 1930 připomíná leteckou tragédii z předchozího roku", "Dnešní kostel stavěli v letech 1850 až 1855"]'),
('pb-podlesi', 'Podlesí', 'Příbram', 'Středočeský kraj', 1126, 'village', 49.6904, 13.9819, '["Přírodní divadlo mají v bývalém lomu a hrají v něm ochotníci ze Skalky", "Dolovalo se tu stříbro", "Ke zdejším osobnostem patří designér Jaroslav Ježek, který navrhoval porcelán", "Vaří se tu pivo v pivovaru Podlesí"]'),
('pb-dublovice', 'Dublovice', 'Příbram', 'Středočeský kraj', 1070, 'village', 49.6719, 14.3609, '["V roce 2004 vyhrály titul Vesnice Středočeského kraje", "Největší rybník v okolí se jmenuje Musík", "Zelenou stuhu za péči o zeleň dostaly v roce 1999", "V říjnu 1943 se museli místní vystěhovat"]'),
('pb-kamyk-nad-vltavou', 'Kamýk nad Vltavou', 'Příbram', 'Středočeský kraj', 990, 'hamlet', 49.6391, 14.2535, '["Nad řekou jsou zbytky hradu Vrškamýk", "Volejbalový turnaj se tu hraje od roku 1986", "Vltavu tu zadržuje vodní nádrž Kamýk", "V roce 1932 tu byl poštovní, telefonní i telegrafní úřad"]'),
('pb-dolni-hbity', 'Dolní Hbity', 'Příbram', 'Středočeský kraj', 919, 'hamlet', 49.6575, 14.1699, '["Podle pověsti tu na lovu zabloudil Karel IV.", "Dolnohbitský maďal patří k památným stromům", "Rodák Karel Vopička byl americkým vyslancem na Balkáně", "Narodil se tu filmový režisér Antonín Máša"]'),
('pb-rosovice', 'Rosovice', 'Příbram', 'Středočeský kraj', 897, 'hamlet', 49.7567, 14.1090, '["Nejmenší zvon Pavel tu má přezdívku umíráček a váží 58 kilo", "Kostel z roku 1913 stál 13 000 zlatých", "Odtud byl plzeňský purkmistr Václav Peták", "V kronikách je ves od roku 1491"]'),
('pb-mokrovraty', 'Mokrovraty', 'Příbram', 'Středočeský kraj', 804, 'hamlet', 49.7973, 14.2555, '["Čtyřicet let se omylem jmenovaly Mokrá Vrata", "Jméno mají podle větru, který se tu otáčel a vracel mokro", "Správný název se vrátil v roce 1993", "Škola tu stojí od roku 1900"]'),
('pb-vysoky-chlumec', 'Vysoký Chlumec', 'Příbram', 'Středočeský kraj', 803, 'hamlet', 49.6177, 14.3898, '["Pivo se tu vařilo už v roce 1466 a pivovar tu stojí dodnes", "Ve skanzenu stojí lidové stavby ze středního Povltaví", "Hrad nad vsí se prohlédnout nedá", "V kronikách je ves od roku 1235"]'),
('pb-hvozdany', 'Hvožďany', 'Příbram', 'Středočeský kraj', 796, 'hamlet', 49.5283, 13.8052, '["Ve znaku mají uťatou kančí hlavu s červeným jazykem", "Z tvrze se v 17. století stala sýpka", "V zámečku nad Roželovem drželi komunisté Jana Šrámka, Františka Hálu a Josefa Berana", "V kronikách je ves od roku 1352"]'),
('pb-necin', 'Nečín', 'Příbram', 'Středočeský kraj', 779, 'hamlet', 49.6985, 14.2341, '["Láme se tu šedobílá nečínská žula, staré lomy zalila voda", "Kopec nad vsí se jmenuje Žebrácká Besídka a měří 508 metrů", "K obci patří osady Vaječník a Žebrák", "V kronikách je ves od roku 1570"]'),
('pb-trhove-dusniky', 'Trhové Dušníky', 'Příbram', 'Středočeský kraj', 726, 'hamlet', 49.7139, 14.0123, '["Litavka tu dělá meandry, za kterými se chodí na výlety", "Ústí tu dědičná štola Josefa II.", "V roce 1932 tu klapaly čtyři mlýny a vařil pivovar", "Zámek zbourali v roce 1973", "Vlastní obcí jsou znovu od listopadu 1990"]'),
('pb-oboriste', 'Obořiště', 'Příbram', 'Středočeský kraj', 723, 'hamlet', 49.7423, 14.1519, '["V bývalém klášteře paulínů se dochovala knihovna s malovanými stropy", "Klášter tu založil Tomáš Pešina z Čechorodu", "Mniši museli odejít v roce 1786", "Starou tvrz zničili husité v roce 1425"]'),
('pb-voznice', 'Voznice', 'Příbram', 'Středočeský kraj', 715, 'hamlet', 49.8172, 14.2166, '["Měl tu vilku herec Oldřich Nový", "Spisovatel Edvard Valenta tu za války ukrýval sovětskou partyzánku", "Jméno má podle vozů, které tudy projížděly", "Vrch Aglaia měří 491 metrů"]'),
('pb-visnova', 'Višňová', 'Příbram', 'Středočeský kraj', 711, 'hamlet', 49.7059, 14.1455, '["Točil se tu seriál Chalupáři, ve kterém se vesnice jmenovala Třešňová", "Fara v seriálu hrála starou školu", "Na hrázi rybníka rostou tři památné duby", "Kostel svaté Kateřiny je ze začátku 14. století", "Pivovar se jmenuje Piviš"]'),
('pb-hlubos', 'Hluboš', 'Příbram', 'Středočeský kraj', 699, 'hamlet', 49.7463, 14.0202, '["Zdejší botanická zahrada byla první v Čechách a rostlo v ní první ginkgo", "Hugo Haas tu v roce 1937 točil film Děvčata, nedejte se", "Místu, kde se bojovalo, se říká V zabitých", "V kronikách je ves od roku 1355"]'),
('pb-vesin', 'Věšín', 'Příbram', 'Středočeský kraj', 684, 'hamlet', 49.6153, 13.8243, '["V Teslínech stojí myslivna v tyrolském stylu", "Kaple má hodiny na všech čtyřech stranách věže", "Při požáru v září 1929 lehlo za hodinu a půl popelem 29 čísel", "V kronikách je ves od roku 1349"]'),
('pb-nechvalice', 'Nechvalice', 'Příbram', 'Středočeský kraj', 660, 'hamlet', 49.5766, 14.3966, '["Románský kostel z poloviny 13. století má ještě původní věž", "Jedna z osad se jmenuje Huštilář", "V roce 1932 tu byly dvě cihelny a tři mlýny", "V kronikách je ves od roku 1352"]'),
('pb-picin', 'Pičín', 'Příbram', 'Středočeský kraj', 658, 'hamlet', 49.7455, 14.0579, '["Muzeum strašidel tu založila výtvarnice Vítězslava Klimtová", "Jméno je buď z latinského slova pro rybník, nebo z pěčiny, hezkého místa", "Z tvrze se po roce 1740 stala sýpka", "Pomník letcům je z roku 1924"]'),
('pb-tochovice', 'Tochovice', 'Příbram', 'Středočeský kraj', 654, 'hamlet', 49.5956, 13.9924, '["Ve znaku mají koně, jezdí se tu a chovají se tu koně", "Škola tu byla už v 16. století", "Zámek vznikl z gotické tvrze", "V kronikách je ves od roku 1331"]'),
('pb-svaty-jan', 'Svatý Jan', 'Příbram', 'Středočeský kraj', 651, 'hamlet', 49.6369, 14.3110, '["Voda ze zdejší studánky měla podle pověsti dělat zázraky", "Kaple u studánky je z roku 1705", "Kostel stavěli v letech 1760 až 1764", "Zámek Skrýšov je z roku 1762"]'),
('pb-laz', 'Láz', 'Příbram', 'Středočeský kraj', 630, 'hamlet', 49.6521, 13.9167, '["Stoka Struhy odtud vedla vodu 17,5 kilometru až k příbramským dolům", "Rybník je v nadmořské výšce 643 metrů", "Uhlíři tu v milířích pálili dřevěné uhlí", "Koupat se chodí do požární nádrže"]'),
('pb-nalzovice', 'Nalžovice', 'Příbram', 'Středočeský kraj', 622, 'hamlet', 49.6987, 14.3708, '["Vltavu odtud hlídají Albertovy skály s rezervací Drbákov", "Zámek stavěli v letech 1750 až 1760", "Hradiště nad řekou se jmenuje Malé kolo", "V říjnu 1943 se museli místní vystěhovat"]'),
('pb-chotilsko', 'Chotilsko', 'Příbram', 'Středočeský kraj', 602, 'hamlet', 49.7706, 14.3525, '["Pod Veselým vrchem je největší známé ložisko zlata ve střední Evropě", "Na Veselém vrchu stojí rozhledna", "Čestným občanem byl i autor Krtečka Zdeněk Miler", "Stezka kolem vsi se jmenuje Vymyšlenská pěšina"]'),
('pb-haje', 'Háje', 'Příbram', 'Středočeský kraj', 599, 'hamlet', 49.6727, 14.0474, '["Hluboko pod zemí je tu zásobník plynu", "V letech 1975 až 1990 byly Háje částí Příbrami", "V roce 1932 tu měli tři hostince", "Vedou tudy staré cesty na Svatou Horu"]'),
('pb-drahlin', 'Drahlín', 'Příbram', 'Středočeský kraj', 573, 'hamlet', 49.7323, 13.9689, '["Na loukách kolem vsi žijí vzácní modrásci", "Jméno má po Drahlovi, který ves založil", "Vysílač Malý Drahlín je ve výšce 695 metrů", "Heřman z Drahlína tu měl tvrz v roce 1324"]'),
('pb-jesenice', 'Jesenice', 'Příbram', 'Středočeský kraj', 562, 'hamlet', 49.6078, 14.4782, '["Lípa v obci je stará asi 350 let", "V kostele je náhrobek Diviše Černína, popraveného v roce 1621", "Barokní fara je z roku 1754", "V kronikách je ves od roku 1400"]'),
('pb-pocepice', 'Počepice', 'Příbram', 'Středočeský kraj', 552, 'hamlet', 49.5961, 14.3809, '["Zdejší vladykové měli ve znaku čápa", "Kostel z doby kolem roku 1300 má věž s cibulovou bání", "Křížová cesta vznikla v letech 1861 až 1878", "V kronikách je ves od roku 1219"]'),
('pb-svate-pole', 'Svaté Pole', 'Příbram', 'Středočeský kraj', 545, 'hamlet', 49.7514, 14.1690, '["Na hřbitov prý kdysi přivezli prsť ze Svaté země", "Naproti kostelu stojí roubený dům", "Kostel je zasvěcený svaté Alžbětě Durynské", "V kronikách je ves od roku 1352"]'),
('pb-prosenicka-lhota', 'Prosenická Lhota', 'Příbram', 'Středočeský kraj', 542, 'hamlet', 49.6897, 14.4827, '["Na zdejším zámku žil politik František Ladislav Rieger s Marií Palackou", "Kaple z roku 1711 má osm stran", "V říjnu 1943 se museli místní vystěhovat", "V kronikách je ves od roku 1561"]'),
('pb-lhota-u-pribrame', 'Lhota u Příbramě', 'Příbram', 'Středočeský kraj', 495, 'hamlet', 49.7142, 13.9806, '["Až do roku 1947 se jmenovala Německá Lhota", "V roce 1932 tu bylo šest obchodů a tři hostince", "Z Příbrami sem jezdí městská doprava", "Vsí vede cyklotrasa 302"]'),
('pb-klucenice', 'Klučenice', 'Příbram', 'Středočeský kraj', 480, 'hamlet', 49.5532, 14.2121, '["Jméno mají od klučení, tedy kopání půdy po vykáceném lese", "Dřevěný kostel vyhořel v roce 1720, nový stál o tři roky později", "V lese Na Hrobcích je staré pohřebiště", "V kronikách je ves od roku 1334"]'),
('pb-rybniky', 'Rybníky', 'Příbram', 'Středočeský kraj', 476, 'hamlet', 49.7527, 14.2060, '["Taví se tu hliník", "Vsí protéká říčka Kocába", "Bývalý evangelický kostel je z poloviny 19. století", "V kronikách je ves od roku 1603"]'),
('pb-nedrahovice', 'Nedrahovice', 'Příbram', 'Středočeský kraj', 469, 'hamlet', 49.6090, 14.4558, '["Na zámku se narodil Diviš Černín, popravený na Staroměstském náměstí", "Zámek vyhořel v roce 1795 a zbyly z něj zdi ve dvoře", "V roce 1932 tu byly čtyři hostince a dvě pily", "V kronikách je ves od roku 1366"]'),
('pb-dlouha-lhota', 'Dlouhá Lhota', 'Příbram', 'Středočeský kraj', 464, 'hamlet', 49.7212, 14.1206, '["V kostele mají vzácný skládací oltář z konce 14. století", "Kdysi se jmenovala Bavorova Lhota", "Zámek vznikl z tvrze ze 16. století", "Na hřbitově stojí barokní márnice"]'),
('pb-bukova-u-pribrame', 'Buková u Příbramě', 'Příbram', 'Středočeský kraj', 457, 'hamlet', 49.7552, 14.0666, '["Adam Mucha odtud byl v roce 1571 hejtmanem Nového Města pražského", "Ve vsi stojí barokní zámek", "Kaplička svatého Zikmunda je z roku 1888", "V kronikách je ves od roku 1336"]'),
('pb-daleke-dusniky', 'Daleké Dušníky', 'Příbram', 'Středočeský kraj', 442, 'hamlet', 49.7275, 14.1866, '["Ze vsi je vidět Druhlický a Tuškovský vrch, oba měří přes 440 metrů", "Fotbalisté mají vlastní hřiště", "Škola skončila, protože nebylo dost žáků", "Vsí teče Kocába"]'),
('pb-drasov', 'Drásov', 'Příbram', 'Středočeský kraj', 432, 'hamlet', 49.7022, 14.1178, '["Za vsí je letiště a vlaková zastávka Skalka", "Kolem vede dálnice D4", "V kronikách je ves už od roku 1057", "V roce 1932 tu byly tři hostince a cihelna"]'),
('pb-suchodol', 'Suchodol', 'Příbram', 'Středočeský kraj', 426, 'hamlet', 49.7241, 14.0825, '["V roce 1972 slavil tisíc let, historici o tom ale pochybují", "Osadě Liha se říká Bavorsko", "Hospoda se jmenuje U Kšandů", "Kostel je zasvěcený svatému Lukášovi"]'),
('pb-jablonna', 'Jablonná', 'Příbram', 'Středočeský kraj', 419, 'hamlet', 49.6611, 14.1385, '["Přírodní památkou je tu mokřad přímo u vsi", "V roce 1932 tu byly tři obchody se smíšeným zbožím", "Horní Hbity bývaly vlastní obcí", "V kronikách je ves od roku 1603"]'),
('pb-borotice', 'Borotice', 'Příbram', 'Středočeský kraj', 417, 'hamlet', 49.7350, 14.2798, '["Farář František Hoppe tu v roce 1883 našel ve staré knize hlaholské písmo", "Jméno mají po Borutovi", "Vrchy kolem se jmenují Rohatec a Skála", "V kronikách je ves od roku 1207"]'),
('pb-drevniky', 'Drevníky', 'Příbram', 'Středočeský kraj', 402, 'hamlet', 49.7202, 14.2741, '["Na návsi roste památný strom", "Ve vsi stojí litinový kříž", "K obci patří Slovanská Lhota", "V kronikách je ves od roku 1379"]'),
('pb-kozarovice', 'Kozárovice', 'Příbram', 'Středočeský kraj', 400, 'hamlet', 49.5556, 14.1065, '["Vesnice kameníků: v roce 1932 tu bylo sedm lomů a v některých se láme dodnes", "Kaple je z roku 1817", "V kronikách je ves už od roku 1152"]'),
('pb-pecice', 'Pečice', 'Příbram', 'Středočeský kraj', 397, 'hamlet', 49.6005, 14.1055, '["Ve vsi stojí rokokový zámeček", "V roce 1932 tu měli drůbežárnu", "Vlečka tudy vozila materiál na stavbu Orlíku", "Kostel je zasvěcený svatému Vavřinci"]'),
('pb-cim', 'Čím', 'Příbram', 'Středočeský kraj', 391, 'hamlet', 49.7786, 14.3779, '["Jednomu místu ve vsi se říká V Ráji", "V roce 1932 tu bylo kino a čtyři mlýny", "Jméno má po Čámovi", "V kronikách je ves od roku 1318"]'),
('pb-hrimezdice', 'Hřiměždice', 'Příbram', 'Středočeský kraj', 390, 'hamlet', 49.6869, 14.2750, '["Do zatopeného lomu se tu skáče z výšky na závodech High Jump", "Jméno je ze starého slova pro hlemýždě", "Sochy ve vsi pocházejí z kláštera v Obořišti", "Jezdíval se tu motokros"]'),
('pb-cenkov', 'Čenkov', 'Příbram', 'Středočeský kraj', 379, 'hamlet', 49.7778, 14.0008, '["Ve zdejších železárnách pracoval Josip Broz Tito, pozdější jugoslávský prezident", "V roce 1932 tu bylo pět hostinců a fotoateliér", "V kronikách je ves od roku 1454"]'),
('pb-volenice', 'Volenice', 'Příbram', 'Středočeský kraj', 374, 'hamlet', 49.5479, 13.8837, '["Děti v Nouzově kdysi učil švec Václav Cibulka", "V roce 1911 ves skoro celá vyhořela", "V kronikách je ves od roku 1484"]'),
('pb-dubenec', 'Dubenec', 'Příbram', 'Středočeský kraj', 366, 'hamlet', 49.6958, 14.0793, '["Po těžbě uranu tu zůstaly vysoké haldy", "Zámek je z doby po roce 1755", "V letech 1930 až 1979 k obci patřil Bytíz", "V kronikách je ves od roku 1321"]'),
('pb-dubno', 'Dubno', 'Příbram', 'Středočeský kraj', 366, 'hamlet', 49.6959, 14.0518, '["Ves mívala ohrazení s bránou, kterou vedla Zlatá stezka", "O desátky z Dubna se jednalo už v roce 1298", "Do Příbrami je to kilometr"]'),
('pb-vysoka-u-pribrame', 'Vysoká u Příbramě', 'Příbram', 'Středočeský kraj', 361, 'hamlet', 49.6343, 13.9484, '["Antonín Dvořák tu strávil léta posledních dvacet let života a složil tu Rusalku", "Dvořákova vila Rusalka vznikla z bývalého špýcharu", "Ve znaku je lyra", "Vlak staví na zastávce Rusalka", "Dvořákův památník je tu od roku 1963"]'),
('pb-solenice', 'Solenice', 'Příbram', 'Středočeský kraj', 357, 'hamlet', 49.6176, 14.1958, '["Kilometr nad vsí stojí hráz Orlické přehrady", "Plavecká hospoda je z roku 1650", "Na Vltavě se tu překládala sůl", "V kronikách je ves od roku 1430"]'),
('pb-pricovy', 'Příčovy', 'Příbram', 'Středočeský kraj', 353, 'hamlet', 49.6728, 14.3896, '["Stojí tu zřícenina větrného mlýna holandského typu", "Ve vsi je barokní zámek", "Za války se museli místní vystěhovat", "V kronikách je ves od roku 1365"]'),
('pb-stetkovice', 'Štětkovice', 'Příbram', 'Středočeský kraj', 351, 'hamlet', 49.6708, 14.5063, '["U rybníka stojí kamenná zvonice", "Zámek je ze 17. století", "V dubnu 1944 se museli místní vystěhovat", "V kronikách je ves od roku 1521"]'),
('pb-knovice', 'Kňovice', 'Příbram', 'Středočeský kraj', 335, 'hamlet', 49.6884, 14.4004, '["Zámeček přestavěli do novogotické podoby", "V roce 1932 tu měli obchod se zvěřinou a drůbeží", "Kaple je zasvěcená svatému Josefovi", "V kronikách je ves od roku 1333"]'),
('pb-vranovice', 'Vranovice', 'Příbram', 'Středočeský kraj', 331, 'hamlet', 49.6227, 13.8990, '["Místům kolem vsi se říká Mučírna a Na Urale", "Stály tu dvě tvrze a jejich páni měli v erbu sviní hlavu", "Kaple svaté Anny z roku 1888 má osm stran", "V kronikách je ves od roku 1318"]'),
('pb-milesov', 'Milešov', 'Příbram', 'Středočeský kraj', 330, 'hamlet', 49.5893, 14.2214, '["Dětství tu prožila operní pěvkyně Ema Destinnová", "Z milešovského zlata je řetěz pražských primátorů", "Antimon se tu těžil do sedmdesátých let", "V kronikách je ves od roku 1323"]'),
('pb-zaluzany', 'Zalužany', 'Příbram', 'Středočeský kraj', 328, 'hamlet', 49.5423, 14.0859, '["V roce 1922 se tu našla stříbrná mince římského císaře Hadriána", "Zámek měli v letech 1804 až 1922 Schwarzenbergové", "Jméno znamená za luhem", "V kronikách je ves od roku 1291"]'),
('pb-bratkovice', 'Bratkovice', 'Příbram', 'Středočeský kraj', 321, 'hamlet', 49.7405, 13.9990, '["O zdejší mlýn se soudili už v roce 1394", "U Litavky se tu dolovala železná ruda", "V roce 1932 tu byla továrna na dřevitou vlnu"]'),
('pb-zduchovice', 'Zduchovice', 'Příbram', 'Středočeský kraj', 316, 'hamlet', 49.6387, 14.2090, '["U zámku je jezdecký areál", "V kronikách je ves už od roku 1045", "Jedna z osad se jmenuje Žebrákov"]'),
('pb-drhovy', 'Drhovy', 'Příbram', 'Středočeský kraj', 302, 'hamlet', 49.7391, 14.2324, '["V roce 1932 tu bylo pět hostinců a šily se rukavice", "Jednomu místu ve vsi se říká Homole", "V kronikách je ves od roku 1653"]'),
('pb-ohrazenice', 'Ohrazenice', 'Příbram', 'Středočeský kraj', 301, 'hamlet', 49.7871, 13.9598, '["Nejezdí sem žádný autobus, zato tu vaří pivovar Fenik", "Za vsí je přírodní rezervace Koníček", "V kronikách je ves od roku 1370"]'),
('pb-smolotely', 'Smolotely', 'Příbram', 'Středočeský kraj', 298, 'hamlet', 49.6207, 14.1356, '["Už v 9. století se tu prý obchodovalo se smolou", "Kostel na vrchu Maková stavěli v letech 1719 až 1722", "Kostel vymaloval Josef Bosáček, přítel Mikoláše Alše", "Jméno vrchu Maková se vykládá jako má kovy"]'),
('pb-obory', 'Obory', 'Příbram', 'Středočeský kraj', 283, 'hamlet', 49.6805, 14.2164, '["V roce 1932 tu bylo šest mlýnů", "U cesty stojí boží muka", "Jedné z částí obce se říká Vápenice", "V kronikách je ves od roku 1572"]'),
('pb-trebsko', 'Třebsko', 'Příbram', 'Středočeský kraj', 280, 'hamlet', 49.6257, 13.9676, '["Na varhany v kostele hrával Antonín Dvořák a v roce 1894 vsi daroval nové", "V roce 1952 do kostela uhodil blesk a vyhořel", "Dnešní varhany jsou z Kostelce nad Orlicí", "V kronikách je ves od roku 1352"]'),
('pb-nove-dvory', 'Nové Dvory', 'Příbram', 'Středočeský kraj', 280, 'hamlet', 49.8033, 14.3570, '["Jedné osadě se tu říká V Nevadě", "Autobus staví na zastávkách Nová Hospoda a Krámy", "Vedla tudy cesta ze Štěchovic", "V kronikách je ves od roku 1432"]'),
('pb-sedlice', 'Sedlice', 'Příbram', 'Středočeský kraj', 275, 'hamlet', 49.6219, 13.8808, '["Ve znaku mají mlýnské kolo, lipový list a zvon", "Hasiči tu mají sbor od roku 1896", "Zvonek si ves pořídila v roce 1791", "Kaplička na návsi je z roku 1840"]'),
('pb-narysov', 'Narysov', 'Příbram', 'Středočeský kraj', 274, 'hamlet', 49.6409, 13.9709, '["Autobusová zastávka se tu jmenuje Na Výfuku", "V letech 1980 až 1990 byl Narysov částí Příbrami", "Německy se mu říkalo Nahorschan", "V kronikách je ves od roku 1379"]'),
('pb-osecany', 'Osečany', 'Příbram', 'Středočeský kraj', 273, 'hamlet', 49.6978, 14.4377, '["Jméno mají podle oseče, opevnění z osekaných stromů", "Zámek má tři křídla", "Dřív se jim říkalo Vosečany", "V kronikách je ves od roku 1352"]'),
('pb-hudcice', 'Hudčice', 'Příbram', 'Středočeský kraj', 265, 'hamlet', 49.5318, 13.9225, '["Koupat se chodí do zatopených lomů", "V roce 1932 tu byly čtyři žulové lomy", "Ve vsi jsou dvě hospody", "V kronikách je ves od roku 1379"]'),
('pb-chrastice', 'Chraštice', 'Příbram', 'Středočeský kraj', 255, 'hamlet', 49.5769, 14.0719, '["Náhrobku z roku 1789 se říká Chraštická plačka", "Bývalý hostinec v tvrzi ze 14. století má černou kuchyni", "V kronikách je ves od roku 1260"]'),
('pb-oubenice', 'Ouběnice', 'Příbram', 'Středočeský kraj', 252, 'hamlet', 49.7177, 14.1599, '["V Kocábě se tu dalo najít zlato", "U Chaloupek bývalo keltské hradiště", "V kronikách je ves od roku 1325"]'),
('pb-sadek', 'Sádek', 'Příbram', 'Středočeský kraj', 247, 'hamlet', 49.7333, 13.9832, '["K obci patří i kus Brd, kam se dřív kvůli armádě nesmělo", "Samotě v lesích se říká Hůrky", "Vsí vede cyklotrasa 302", "V kronikách je ves od roku 1390"]'),
('pb-radic', 'Radíč', 'Příbram', 'Středočeský kraj', 237, 'hamlet', 49.7147, 14.4174, '["Na barokním zámku žil matematik Bernard Bolzano", "Jedna z osad se jmenuje Bačkory", "V kronikách je ves od roku 1333"]'),
('pb-nepomuk', 'Nepomuk', 'Příbram', 'Středočeský kraj', 233, 'hamlet', 49.6429, 13.8373, '["Osadníky sem v roce 1727 pozval pražský arcibiskup Khüenburg", "Dřevěná škola má věžičku", "Do roku 1870 se tu učilo jen německy", "Práci se dřevem si první osadníci přinesli ze Šumavy"]'),
('pb-lesetice', 'Lešetice', 'Příbram', 'Středočeský kraj', 231, 'hamlet', 49.6473, 14.0211, '["Po uranových šachtách číslo 4 a 15 tu zůstaly haldy", "Vsí protéká potok Vojna", "Kousek odtud býval vězeňský tábor Vojna", "V kronikách je ves od roku 1349"]'),
('pb-chrast', 'Chrást', 'Příbram', 'Středočeský kraj', 223, 'hamlet', 49.5948, 13.9559, '["Dvě kapličky tu stojí u staré poutní cesty z Březnice na Svatou Horu", "Jedna z osad se jmenuje Oslí", "V roce 1932 tu žil košíkář", "V kronikách je ves od roku 1379"]'),
('pb-kotencice', 'Kotenčice', 'Příbram', 'Středočeský kraj', 218, 'hamlet', 49.7364, 14.0939, '["Ve znaku mají potápku roháče, sedmicípou hvězdu a tři hřeby", "Znak s potápkou dostaly v roce 2016", "Do Příbrami je to asi osm kilometrů"]'),
('pb-lazsko', 'Lazsko', 'Příbram', 'Středočeský kraj', 213, 'hamlet', 49.6236, 14.0039, '["Větší část památníku Vojna stojí na zdejších pozemcích", "V roce 2001 si místní svépomocí postavili pamětní kapli", "Kaple na návsi je z roku 1921", "V kronikách je ves od roku 1336"]'),
('pb-krepenice', 'Křepenice', 'Příbram', 'Středočeský kraj', 212, 'hamlet', 49.7030, 14.3476, '["Vodní tvrz si tu v roce 1584 postavil Jakub Krčín, stavitel jihočeských rybníků", "Krčín na tvrzi žil v letech 1590 až 1597", "Jednomu místu se tu říká V Pekle", "V kronikách je ves už od roku 1045"]'),
('pb-bohostice', 'Bohostice', 'Příbram', 'Středočeský kraj', 212, 'hamlet', 49.6022, 14.1382, '["Místům kolem vsi se říká V Kocouru a Šturmovky", "V roce 1932 tu žil bednář a košíkář", "V kronikách je ves od roku 1386"]'),
('pb-obcov', 'Občov', 'Příbram', 'Středočeský kraj', 210, 'hamlet', 49.7132, 14.0669, '["Autobus sem jezdí až z pražského Smíchova", "U cesty stojí sloup s obrazem Panny Marie Svatohorské", "Na návsi je kaplička Panny Marie", "V kronikách je ves od roku 1357"]'),
('pb-velka-lecice', 'Velká Lečice', 'Příbram', 'Středočeský kraj', 201, 'hamlet', 49.8148, 14.3235, '["V roce 1999 se tu jelo mistrovství světa v rýžování zlata", "V roce 1932 tu byly tři mlýny a tři hostince", "Vede tudy stezka Okolím Nového Knína", "V kronikách je ves od roku 1412"]'),
('pb-radetice', 'Radětice', 'Příbram', 'Středočeský kraj', 183, 'hamlet', 49.6399, 14.0788, '["Na vrchu Stráž se našel bronzový poklad, který vážil 7,5 kilogramu", "Slovanské pohřebiště u vsi je z 9. století", "Na křižovatce stojí ozdobná studna", "V kronikách je ves od roku 1298"]'),
('pb-vrancice', 'Vrančice', 'Příbram', 'Středočeský kraj', 176, 'hamlet', 49.6107, 14.0418, '["V Životicích se moštují jablka a pálí ovoce", "Turisté tudy chodí z Milína do Chraštic", "Jednomu místu se tu říká Na Čmíně", "V kronikách je ves od roku 1253"]'),
('pb-bezdekov-pod-tremsinem', 'Bezděkov pod Třemšínem', 'Příbram', 'Středočeský kraj', 163, 'hamlet', 49.5772, 13.8785, '["Hospodu na návsi koupila v roce 2020 obec v dražbě", "Kaplička je z roku 1844", "V roce 1919 se sem přestěhoval úřad z Pňovic", "V kronikách je ves od roku 1544"]'),
('pb-ostrov', 'Ostrov', 'Příbram', 'Středočeský kraj', 160, 'hamlet', 49.6112, 14.0145, '["V srpnu 2009 tudy prošla velká povodeň", "V roce 1932 tu měli dva hostince", "V kronikách je ves od roku 1333"]'),
('pb-drahenice', 'Drahenice', 'Příbram', 'Středočeský kraj', 156, 'hamlet', 49.5209, 13.9584, '["Vesnice je od roku 1995 památkovou rezervací", "Barokní zámeček s věží se prohlédnout nedá", "Odtud byl kronikář Bartošek z Drahonic", "V kronikách je ves od roku 1227"]'),
('pb-cetyne', 'Cetyně', 'Příbram', 'Středočeský kraj', 150, 'hamlet', 49.5997, 14.1214, '["První telefon měli od roku 1950 v prodejně Jednoty", "Elektřina sem přišla v letech 1946 až 1947", "Pamětní knihu si založili v roce 1935", "V kronikách je ves od roku 1336"]'),
('pb-starosedlsky-hradek', 'Starosedlský Hrádek', 'Příbram', 'Středočeský kraj', 148, 'hamlet', 49.5763, 14.0083, '["V lese Hrůbky jsou stopy po rýžování zlata", "Zámek zdobí sgrafita", "U rybníka Kundratec se v roce 2008 našlo keltské ohrazení", "Do 16. století se jmenoval Staré Sedlo"]'),
('pb-kresin', 'Křešín', 'Příbram', 'Středočeský kraj', 147, 'hamlet', 49.7995, 13.9481, '["K obci patří kus Brd, kam se dřív kvůli armádě nesmělo", "Kaplička na návsi je z roku 1855", "Přírodní památka u vsi se jmenuje Na horách", "V kronikách je ves od roku 1370"]'),
('pb-hlubyne', 'Hlubyně', 'Příbram', 'Středočeský kraj', 144, 'hamlet', 49.5597, 13.9233, '["Stála tu poslední veřejná telefonní budka, demontovali ji v červnu 2021", "Samota u vsi se jmenuje Drahýšov", "Stezka tudy vede z Březnice do Třebska", "V kronikách je ves od roku 1419"]'),
('pb-zbenice', 'Zbenice', 'Příbram', 'Středočeský kraj', 143, 'hamlet', 49.5924, 14.0887, '["V zámku z roku 1626 je restaurátorská dílna", "Kaplička u vsi má tři strany", "Na zámku se konají kulturní akce", "V kronikách je ves od roku 1293"]'),
('pb-korkyne', 'Korkyně', 'Příbram', 'Středočeský kraj', 141, 'hamlet', 49.7805, 14.3514, '["Paměti Pavla Korky z Korkyně byly pro historiky cenným pramenem", "Ve vsi je dětský domov", "V kronikách je ves od roku 1318"]'),
('pb-vsevily', 'Vševily', 'Příbram', 'Středočeský kraj', 141, 'hamlet', 49.5653, 13.8826, '["Jméno prý znamená všichni blázni", "V sousedním Bezděkově se jim přezdívá obydlená zatáčka", "Ves je kolem šesti set metrů nad mořem", "V kronikách je ves od roku 1349"]'),
('pb-koupe', 'Koupě', 'Příbram', 'Středočeský kraj', 119, 'hamlet', 49.5149, 13.9184, '["U rybníka na kraji vsi žije vzácná kuňka obecná", "V roce 1913 chodilo do školy 90 dětí", "Tvrz tu měl v roce 1509 Jindřich Koupský z Břízy", "V kronikách je ves od roku 1367"]'),
('pb-svojsice', 'Svojšice', 'Příbram', 'Středočeský kraj', 114, 'hamlet', 49.5728, 14.0429, '["Kolem roku 1030 ves daroval kníže Oldřich klášteru Ostrov", "V roce 1932 tu žili dva truhláři a dva koláři", "V kronikách je ves už od roku 1012"]'),
('pb-modrovice', 'Modřovice', 'Příbram', 'Středočeský kraj', 105, 'hamlet', 49.6174, 13.9564, '["Stojí tu sedmá kaple poutní cesty na Svatou Horu", "Kapli opravili v roce 2014", "V roce 1932 tu byl velkostatek", "V kronikách je ves od roku 1367"]'),
('pb-tusovice', 'Tušovice', 'Příbram', 'Středočeský kraj', 100, 'hamlet', 49.5757, 14.0306, '["Hned vedle Tušovic jsou Tušovičky", "Od roku 2003 jsou ve svazku obcí Březnicko", "V kronikách je ves od roku 1359"]'),
('pb-pocaply', 'Počaply', 'Příbram', 'Středočeský kraj', 96, 'hamlet', 49.5388, 13.9835, '["Velkostatek tu v roce 1932 vedl Palffy", "V roce 1932 tu byl bednář i cihelna", "V kronikách je ves od roku 1380"]'),
('pb-bukovany', 'Bukovany', 'Příbram', 'Středočeský kraj', 95, 'hamlet', 49.5746, 14.1026, '["V zámku je dětská léčebna pojmenovaná po Charlottě Masarykové", "Ve znaku mají stříbrnou konvici", "Od roku 1808 tu žil Christian Brentano, bratr německého básníka", "V kronikách je ves od roku 1318"]'),
('pb-horcapsko', 'Horčápsko', 'Příbram', 'Středočeský kraj', 86, 'hamlet', 49.5845, 13.9845, '["V roce 1313 ves směnil král Jan Lucemburský s ostrovským klášterem", "Dřív se jmenovalo Hořečavsko", "Stojí tu kaple poutní cesty na Svatou Horu"]'),
('pb-zupanovice', 'Županovice', 'Příbram', 'Středočeský kraj', 80, 'hamlet', 49.7079, 14.2988, '["První plavební komora v Čechách tu začala sloužit v roce 1729", "Závodí se tu v triatlonu Malý županovický železný muž", "Královna Konstancie ves darovala dceři Anežce"]'),
('pb-nestrasovice', 'Nestrašovice', 'Příbram', 'Středočeský kraj', 58, 'hamlet', 49.5604, 14.0261, '["Narodil se tu taneční kritik Emanuel Siblík", "Pod vsí stojí Podnestrašovický Mlýn", "V roce 1932 tu měli obchod s cukrovinkami", "V kronikách je ves od roku 1359"]'),
('pb-techarovice', 'Těchařovice', 'Příbram', 'Středočeský kraj', 40, 'hamlet', 49.5995, 14.0488, '["Vlečka tudy vozila materiál na stavbu Orlické přehrady, pak ji používala armáda", "Samota u vsi se jmenuje Zahájí", "Autobusová zastávka se jmenuje Na Čmíně", "V kronikách je ves od roku 1356"]');

-- ═══ PŘÍJMENÍ (500) ═══
INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Příbram', 'Černý', 414), ('Příbram', 'Dvořák', 363), ('Příbram', 'Novák', 344), ('Příbram', 'Novotný', 333),
  ('Příbram', 'Svoboda', 266), ('Příbram', 'Procházka', 260), ('Příbram', 'Hájek', 220), ('Příbram', 'Kadlec', 214),
  ('Příbram', 'Mašek', 196), ('Příbram', 'Soukup', 186), ('Příbram', 'Kříž', 173), ('Příbram', 'Veselý', 171),
  ('Příbram', 'Polák', 164), ('Příbram', 'Sirotek', 161), ('Příbram', 'Vacek', 150), ('Příbram', 'Kolář', 144),
  ('Příbram', 'Fiala', 142), ('Příbram', 'Matějka', 140), ('Příbram', 'Bartoš', 140), ('Příbram', 'Němec', 137),
  ('Příbram', 'Bláha', 134), ('Příbram', 'Krejčí', 130), ('Příbram', 'Ježek', 128), ('Příbram', 'Růžička', 125),
  ('Příbram', 'Dušek', 123), ('Příbram', 'Havelka', 121), ('Příbram', 'Šimek', 118), ('Příbram', 'Hrubý', 117),
  ('Příbram', 'Kočí', 114), ('Příbram', 'Šedivý', 112), ('Příbram', 'Kučera', 112), ('Příbram', 'Beran', 111),
  ('Příbram', 'Říha', 110), ('Příbram', 'Pokorný', 108), ('Příbram', 'Sedláček', 107), ('Příbram', 'Čížek', 106),
  ('Příbram', 'Beneš', 105), ('Příbram', 'Tůma', 102), ('Příbram', 'Sýkora', 100), ('Příbram', 'Burian', 97),
  ('Příbram', 'Marek', 94), ('Příbram', 'Čermák', 92), ('Příbram', 'Kubát', 91), ('Příbram', 'Zelenka', 91),
  ('Příbram', 'Malý', 91), ('Příbram', 'Král', 89), ('Příbram', 'Kopecký', 88), ('Příbram', 'Červenka', 88),
  ('Příbram', 'Mrázek', 88), ('Příbram', 'Karas', 87), ('Příbram', 'Stehlík', 87), ('Příbram', 'Šmejkal', 87),
  ('Příbram', 'Vršecký', 87), ('Příbram', 'Souček', 87), ('Příbram', 'Stibor', 87), ('Příbram', 'Vávra', 85),
  ('Příbram', 'Volf', 85), ('Příbram', 'Kratochvíl', 83), ('Příbram', 'Doležal', 83), ('Příbram', 'Liška', 83),
  ('Příbram', 'Peták', 82), ('Příbram', 'Skalický', 82), ('Příbram', 'Janoušek', 81), ('Příbram', 'Hošek', 81),
  ('Příbram', 'Havel', 81), ('Příbram', 'Melichar', 80), ('Příbram', 'Ptáček', 79), ('Příbram', 'Černohorský', 78),
  ('Příbram', 'Blažek', 77), ('Příbram', 'Spilka', 77), ('Příbram', 'Mácha', 76), ('Příbram', 'Míka', 75),
  ('Příbram', 'Mařík', 75), ('Příbram', 'Jarolímek', 75), ('Příbram', 'Peterka', 75), ('Příbram', 'Máša', 74),
  ('Příbram', 'Šťastný', 73), ('Příbram', 'Pech', 73), ('Příbram', 'Pospíšil', 72), ('Příbram', 'Staněk', 70),
  ('Příbram', 'Pešta', 70), ('Příbram', 'Pešek', 70), ('Příbram', 'Moravec', 69), ('Příbram', 'Fišer', 69),
  ('Příbram', 'Štemberk', 68), ('Příbram', 'Průša', 66), ('Příbram', 'Dlouhý', 66), ('Příbram', 'Štefan', 65),
  ('Příbram', 'Holý', 65), ('Příbram', 'Zeman', 65), ('Příbram', 'Hlaváček', 65), ('Příbram', 'Jelínek', 65),
  ('Příbram', 'Macháček', 65), ('Příbram', 'Kuba', 64), ('Příbram', 'Sláma', 64), ('Příbram', 'Plavec', 64),
  ('Příbram', 'Štěpánek', 64), ('Příbram', 'Mareš', 62), ('Příbram', 'Hovorka', 62), ('Příbram', 'Švec', 62);

INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Příbram', 'Vácha', 61), ('Příbram', 'Vopička', 60), ('Příbram', 'Brož', 60), ('Příbram', 'Havlíček', 60),
  ('Příbram', 'Pecka', 60), ('Příbram', 'Bílek', 60), ('Příbram', 'Švehla', 59), ('Příbram', 'Kadeřábek', 59),
  ('Příbram', 'Žák', 59), ('Příbram', 'Holan', 59), ('Příbram', 'Tomášek', 58), ('Příbram', 'Hejhal', 58),
  ('Příbram', 'Zemek', 56), ('Příbram', 'Zajíček', 56), ('Příbram', 'Synek', 56), ('Příbram', 'Matoušek', 56),
  ('Příbram', 'Kuchař', 56), ('Příbram', 'Burda', 56), ('Příbram', 'Vlček', 56), ('Příbram', 'Pilecký', 56),
  ('Příbram', 'Janda', 56), ('Příbram', 'Petřík', 55), ('Příbram', 'Hron', 55), ('Příbram', 'Čanda', 55),
  ('Příbram', 'Krůta', 54), ('Příbram', 'Dragoun', 54), ('Příbram', 'Cihelka', 54), ('Příbram', 'Valta', 53),
  ('Příbram', 'Benda', 53), ('Příbram', 'Kohout', 53), ('Příbram', 'Vondra', 53), ('Příbram', 'Sadílek', 52),
  ('Příbram', 'Drechsler', 52), ('Příbram', 'Horák', 52), ('Příbram', 'Jaroš', 52), ('Příbram', 'Krása', 52),
  ('Příbram', 'Váňa', 52), ('Příbram', 'Huml', 51), ('Příbram', 'Horký', 51), ('Příbram', 'Holub', 51),
  ('Příbram', 'Strnad', 51), ('Příbram', 'Jeníček', 50), ('Příbram', 'Sobotka', 50), ('Příbram', 'Linhart', 50),
  ('Příbram', 'Pištěk', 50), ('Příbram', 'Vítek', 49), ('Příbram', 'Šrámek', 49), ('Příbram', 'Kvapil', 49),
  ('Příbram', 'Přibyl', 49), ('Příbram', 'Valenta', 49), ('Příbram', 'Urban', 49), ('Příbram', 'Bureš', 49),
  ('Příbram', 'Tuháček', 48), ('Příbram', 'Trčka', 48), ('Příbram', 'Lukeš', 48), ('Příbram', 'Skuhrovec', 48),
  ('Příbram', 'Štěpán', 48), ('Příbram', 'Klíma', 48), ('Příbram', 'Lukáš', 48), ('Příbram', 'Poslušný', 48),
  ('Příbram', 'Navrátil', 48), ('Příbram', 'Michálek', 48), ('Příbram', 'Švagr', 48), ('Příbram', 'Kabíček', 48),
  ('Příbram', 'Bartůněk', 47), ('Příbram', 'Němeček', 47), ('Příbram', 'Hořejší', 47), ('Příbram', 'Křížek', 47),
  ('Příbram', 'Dubský', 46), ('Příbram', 'Vrba', 46), ('Příbram', 'Čapek', 46), ('Příbram', 'Žáček', 46),
  ('Příbram', 'Kaiser', 46), ('Příbram', 'Matějů', 46), ('Příbram', 'Čihák', 46), ('Příbram', 'Pudil', 46),
  ('Příbram', 'Musil', 45), ('Příbram', 'Kašpar', 45), ('Příbram', 'Maršík', 44), ('Příbram', 'Šmíd', 44),
  ('Příbram', 'Kubík', 44), ('Příbram', 'Větrovský', 44), ('Příbram', 'Holeček', 44), ('Příbram', 'Pinc', 44),
  ('Příbram', 'Krotil', 44), ('Příbram', 'Vondrášek', 43), ('Příbram', 'Sládek', 43), ('Příbram', 'Kroupa', 43),
  ('Příbram', 'Vaněk', 43), ('Příbram', 'Vlk', 43), ('Příbram', 'Sklenář', 43), ('Příbram', 'Kozohorský', 43),
  ('Příbram', 'Dražan', 42), ('Příbram', 'Suchý', 42), ('Příbram', 'Fiřt', 42), ('Příbram', 'Lojín', 42),
  ('Příbram', 'Rambousek', 42), ('Příbram', 'Jiráček', 42), ('Příbram', 'Čech', 41), ('Příbram', 'Doubrava', 41);

INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Příbram', 'Nový', 40), ('Příbram', 'Rys', 40), ('Příbram', 'Tesárek', 40), ('Příbram', 'Houska', 40),
  ('Příbram', 'Mach', 39), ('Příbram', 'Pekárek', 39), ('Příbram', 'Pilík', 39), ('Příbram', 'Šindelář', 38),
  ('Příbram', 'Turek', 38), ('Příbram', 'Hrabák', 38), ('Příbram', 'Vandas', 38), ('Příbram', 'Pazderník', 37),
  ('Příbram', 'Majer', 37), ('Příbram', 'Hudeček', 37), ('Příbram', 'Stočes', 37), ('Příbram', 'Straka', 37),
  ('Příbram', 'Řezáč', 37), ('Příbram', 'Dvořáček', 37), ('Příbram', 'Jindra', 37), ('Příbram', 'Šebek', 37),
  ('Příbram', 'Chýle', 37), ('Příbram', 'Flachs', 36), ('Příbram', 'Vašek', 36), ('Příbram', 'Smetana', 36),
  ('Příbram', 'Vaněček', 36), ('Příbram', 'Polívka', 36), ('Příbram', 'Hůla', 36), ('Příbram', 'Mráz', 35),
  ('Příbram', 'Mezera', 35), ('Příbram', 'Hrdina', 35), ('Příbram', 'Bambas', 35), ('Příbram', 'Nekolný', 35),
  ('Příbram', 'Kozák', 35), ('Příbram', 'Pečený', 35), ('Příbram', 'Vojíř', 35), ('Příbram', 'Hrbek', 35),
  ('Příbram', 'Růzha', 35), ('Příbram', 'Fous', 34), ('Příbram', 'Hlinka', 34), ('Příbram', 'Doubek', 34),
  ('Příbram', 'Pechar', 34), ('Příbram', 'Havlík', 34), ('Příbram', 'Řehák', 34), ('Příbram', 'Lomoz', 34),
  ('Příbram', 'Lachout', 34), ('Příbram', 'Kymla', 34), ('Příbram', 'Vošahlík', 33), ('Příbram', 'Štěrba', 33),
  ('Příbram', 'Oktábec', 33), ('Příbram', 'Brynda', 33), ('Příbram', 'Trnka', 33), ('Příbram', 'Roušal', 33),
  ('Příbram', 'Janota', 33), ('Příbram', 'Dědina', 33), ('Příbram', 'Pánek', 33), ('Příbram', 'Poláček', 33),
  ('Příbram', 'Vyskočil', 33), ('Příbram', 'Vokrouhlík', 33), ('Příbram', 'Ševčík', 32), ('Příbram', 'Plecitý', 32),
  ('Příbram', 'Bělka', 32), ('Příbram', 'Krákora', 32), ('Příbram', 'Čedík', 32), ('Příbram', 'Krátký', 32),
  ('Příbram', 'Martínek', 32), ('Příbram', 'Kofroň', 32), ('Příbram', 'Trefný', 31), ('Příbram', 'Toman', 31),
  ('Příbram', 'Švarc', 31), ('Příbram', 'Brabec', 31), ('Příbram', 'Patera', 31), ('Příbram', 'Bouška', 31),
  ('Příbram', 'Hruška', 31), ('Příbram', 'Skála', 31), ('Příbram', 'Budka', 31), ('Příbram', 'Kolín', 31),
  ('Příbram', 'Šourek', 30), ('Příbram', 'Šmatlák', 30), ('Příbram', 'Šimánek', 30), ('Příbram', 'Bárta', 30),
  ('Příbram', 'Švejnoha', 30), ('Příbram', 'Suchopár', 30), ('Příbram', 'Stejskal', 30), ('Příbram', 'Průcha', 30),
  ('Příbram', 'Janů', 30), ('Příbram', 'Müller', 30), ('Příbram', 'Lorenc', 30), ('Příbram', 'Petrák', 30),
  ('Příbram', 'Hejna', 30), ('Příbram', 'Zoul', 30), ('Příbram', 'Pechač', 30), ('Příbram', 'Pejša', 30),
  ('Příbram', 'Jindrák', 30), ('Příbram', 'Šnajdr', 29), ('Příbram', 'Kott', 29), ('Příbram', 'Slepička', 29),
  ('Příbram', 'Kraus', 29), ('Příbram', 'Králíček', 29), ('Příbram', 'Formánek', 29), ('Příbram', 'Malík', 29);

INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Příbram', 'Dolejší', 29), ('Příbram', 'Květ', 29), ('Příbram', 'Jankovský', 29), ('Příbram', 'Hulan', 29),
  ('Příbram', 'Herma', 29), ('Příbram', 'Kovář', 28), ('Příbram', 'Tomek', 28), ('Příbram', 'Hanzlík', 28),
  ('Příbram', 'Tichý', 28), ('Příbram', 'Slavík', 28), ('Příbram', 'Záruba', 28), ('Příbram', 'Kubín', 28),
  ('Příbram', 'Kopáček', 28), ('Příbram', 'Lundák', 28), ('Příbram', 'Vodenka', 28), ('Příbram', 'Barták', 28),
  ('Příbram', 'Moulík', 28), ('Příbram', 'Chlasták', 28), ('Příbram', 'Calta', 28), ('Příbram', 'Vinš', 27),
  ('Příbram', 'Viktora', 27), ('Příbram', 'Teska', 27), ('Příbram', 'Převrátil', 27), ('Příbram', 'Bejček', 27),
  ('Příbram', 'Vlas', 27), ('Příbram', 'Vlach', 27), ('Příbram', 'Berka', 27), ('Příbram', 'Vokurka', 27),
  ('Příbram', 'Vlasák', 27), ('Příbram', 'Krejča', 27), ('Příbram', 'Červený', 27), ('Příbram', 'Fára', 27),
  ('Příbram', 'Dohnal', 27), ('Příbram', 'Kudrna', 27), ('Příbram', 'Pšenička', 27), ('Příbram', 'Papež', 27),
  ('Příbram', 'Chocholoušek', 27), ('Příbram', 'Voříšek', 26), ('Příbram', 'Štván', 26), ('Příbram', 'Šefrna', 26),
  ('Příbram', 'Stoklasa', 26), ('Příbram', 'Petráň', 26), ('Příbram', 'Šinágl', 26), ('Příbram', 'Koudela', 26),
  ('Příbram', 'Jech', 26), ('Příbram', 'Petrášek', 26), ('Příbram', 'Suchan', 26), ('Příbram', 'Špaček', 26),
  ('Příbram', 'Havránek', 26), ('Příbram', 'Filip', 26), ('Příbram', 'Faktor', 26), ('Příbram', 'Vaniš', 26),
  ('Příbram', 'Jirásek', 26), ('Příbram', 'Hrma', 26), ('Příbram', 'Zárybnický', 25), ('Příbram', 'Klimeš', 25),
  ('Příbram', 'Horváth', 25), ('Příbram', 'Vejvoda', 25), ('Příbram', 'Kůrka', 25), ('Příbram', 'Hanus', 25),
  ('Příbram', 'Heřman', 25), ('Příbram', 'Podzimek', 25), ('Příbram', 'Pavlík', 25), ('Příbram', 'Kováč', 25),
  ('Příbram', 'Šimonovský', 25), ('Příbram', 'Šimeček', 25), ('Příbram', 'Dolejš', 25), ('Příbram', 'Petřina', 25),
  ('Příbram', 'Kopka', 25), ('Příbram', 'Štětina', 24), ('Příbram', 'Mikeš', 24), ('Příbram', 'Jonák', 24),
  ('Příbram', 'Danda', 24), ('Příbram', 'Kulovaný', 24), ('Příbram', 'Holec', 24), ('Příbram', 'Fořt', 24),
  ('Příbram', 'Čáp', 24), ('Příbram', 'Bauer', 24), ('Příbram', 'Kocourek', 24), ('Příbram', 'Lacina', 24),
  ('Příbram', 'Bouček', 24), ('Příbram', 'Šťovíček', 24), ('Příbram', 'Sůsa', 24), ('Příbram', 'Habart', 24),
  ('Příbram', 'Čejda', 24), ('Příbram', 'Nusl', 23), ('Příbram', 'Mora', 23), ('Příbram', 'Hlaváč', 23),
  ('Příbram', 'Havrlík', 23), ('Příbram', 'Buch', 23), ('Příbram', 'Vrátný', 23), ('Příbram', 'Hampejs', 23),
  ('Příbram', 'Jeřábek', 23), ('Příbram', 'Fencl', 23), ('Příbram', 'Slezák', 23), ('Příbram', 'Pelikán', 23),
  ('Příbram', 'Hofman', 23), ('Příbram', 'Bálek', 23), ('Příbram', 'Matys', 23), ('Příbram', 'Kraft', 23);

INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Příbram', 'Velebil', 23), ('Příbram', 'Šika', 23), ('Příbram', 'Vošmik', 22), ('Příbram', 'Vostarek', 22),
  ('Příbram', 'Palivec', 22), ('Příbram', 'Duchoň', 22), ('Příbram', 'Brettl', 22), ('Příbram', 'Anděl', 22),
  ('Příbram', 'Šíp', 22), ('Příbram', 'Sedlák', 22), ('Příbram', 'Krejčík', 22), ('Příbram', 'Kos', 22),
  ('Příbram', 'Částka', 22), ('Příbram', 'Nerad', 22), ('Příbram', 'Pinkas', 22), ('Příbram', 'Kubíček', 22),
  ('Příbram', 'Šerák', 22), ('Příbram', 'Davídek', 22), ('Příbram', 'Bursík', 22), ('Příbram', 'Vachata', 21),
  ('Příbram', 'Šlapák', 21), ('Příbram', 'Srch', 21), ('Příbram', 'Řánek', 21), ('Příbram', 'Minařík', 21),
  ('Příbram', 'Milec', 21), ('Příbram', 'Málek', 21), ('Příbram', 'Květoň', 21), ('Příbram', 'Krotký', 21),
  ('Příbram', 'Kovařík', 21), ('Příbram', 'Nosek', 21), ('Příbram', 'Košťál', 21), ('Příbram', 'Pavlíček', 21),
  ('Příbram', 'Kunc', 21), ('Příbram', 'Charvát', 21), ('Příbram', 'Kobík', 21), ('Příbram', 'Foukner', 21),
  ('Příbram', 'Šach', 21), ('Příbram', 'Kožmín', 21), ('Příbram', 'Zoubek', 20), ('Příbram', 'Týr', 20),
  ('Příbram', 'Štochl', 20), ('Příbram', 'Pour', 20), ('Příbram', 'Kostka', 20), ('Příbram', 'Kala', 20),
  ('Příbram', 'Hejduk', 20), ('Příbram', 'Hála', 20), ('Příbram', 'Brůček', 20), ('Příbram', 'Zíka', 20),
  ('Příbram', 'Vondruška', 20), ('Příbram', 'Paul', 20), ('Příbram', 'Šefl', 20), ('Příbram', 'Chmelík', 20),
  ('Příbram', 'Balík', 20), ('Příbram', 'Kodet', 20), ('Příbram', 'Chomát', 20), ('Příbram', 'Barhoň', 20),
  ('Příbram', 'Bareš', 20), ('Příbram', 'Vogeltanz', 19), ('Příbram', 'Velas', 19), ('Příbram', 'Švejda', 19),
  ('Příbram', 'Šíma', 19), ('Příbram', 'Šimůnek', 19), ('Příbram', 'Skala', 19), ('Příbram', 'Severa', 19),
  ('Příbram', 'Řehoř', 19), ('Příbram', 'Rom', 19), ('Příbram', 'Neliba', 19), ('Příbram', 'Muzikář', 19),
  ('Příbram', 'Krejzar', 19), ('Příbram', 'Hrubec', 19), ('Příbram', 'Horáček', 19), ('Příbram', 'Fürst', 19),
  ('Příbram', 'Bernášek', 19), ('Příbram', 'Svojtka', 19), ('Příbram', 'Stránský', 19), ('Příbram', 'Rampa', 19),
  ('Příbram', 'Gruber', 19), ('Příbram', 'Kafka', 19), ('Příbram', 'Janeček', 19), ('Příbram', 'Hadraba', 19),
  ('Příbram', 'Diviš', 19), ('Příbram', 'Vodrážka', 19), ('Příbram', 'Mandovec', 19), ('Příbram', 'Hodík', 19),
  ('Příbram', 'Vohradský', 18), ('Příbram', 'Sloup', 18), ('Příbram', 'Schořovský', 18), ('Příbram', 'Prokeš', 18),
  ('Příbram', 'Michal', 18), ('Příbram', 'Korecký', 18), ('Příbram', 'Kárász', 18), ('Příbram', 'Hnízdil', 18),
  ('Příbram', 'Hampl', 18), ('Příbram', 'Eisenreich', 18), ('Příbram', 'Čejdík', 18), ('Příbram', 'Cibulka', 18),
  ('Příbram', 'Bučil', 18), ('Příbram', 'Boháč', 18), ('Příbram', 'Schneider', 18), ('Příbram', 'Rákosník', 18);

-- ═══ SPONZOŘI (30; prvních 15 na úrovni hlavního sponzora) ═══
-- RAVAK a.s., Příbram (vany a sprchové kouty)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Ravak', 'industry', 5500, 9000, 700, 1250
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Ravak');

-- ZAT a.s., Příbram (řídicí systémy)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'ZAT', 'electro', 5200, 8500, 650, 1150
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'ZAT');

-- Kovohutě Příbram nástupnická, a.s. (olovo a recyklace)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Kovohutě', 'industry', 5200, 8500, 650, 1150
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Kovohutě');

-- HALEX-SCHAUENBERG, ocelové stavby s.r.o., Příbram
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Halex', 'construction', 5000, 8200, 650, 1150
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Halex');

-- DIAMO, státní podnik, odštěpný závod Příbram
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Diamo', 'company', 5000, 8200, 650, 1150
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Diamo');

-- ALUHUT, Rybníky (tavení hliníku)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Aluhut', 'industry', 4800, 7800, 600, 1100
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Aluhut');

-- KDS Sedlčany, výrobní družstvo (nože)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'KDS', 'industry', 4800, 7800, 600, 1100
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'KDS');

-- ZRUP Příbram a.s.
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'ZRUP', 'company', 4800, 7800, 600, 1100
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'ZRUP');

-- Pila Brdy, Hvožďany
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Pila Brdy', 'woodwork', 4800, 7800, 600, 1100
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Pila Brdy');

-- Equitana, Březnice-Martinice (hotel a koně)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Equitana', 'hospitality', 4500, 7400, 600, 1050
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Equitana');

-- Pivovar Malý Janek, Jince
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Malý Janek', 'brewery', 4500, 7200, 600, 1050
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Malý Janek');

-- NAPA, Dobříš
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Napa', 'industry', 4500, 7200, 600, 1050
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Napa');

-- CVP Galvanika s.r.o., Příbram
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Galvanika', 'industry', 4400, 7000, 550, 1000
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Galvanika');

-- ENERGON Dobříš
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Energon', 'construction', 4200, 6600, 550, 1000
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Energon');

-- TESORT, Příbram
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Tesort', 'company', 4000, 6400, 550, 1000
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Tesort');

-- SENCO Příbram, spol. s r.o.
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Senco', 'company', 3500, 5600, 450, 850
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Senco');

-- Strojírny Rožmitál
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Strojírny', 'industry', 3400, 5400, 450, 850
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Strojírny');

-- Anbremetall, Rybníky (kovový odpad)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Anbremetall', 'industry', 3400, 5400, 450, 850
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Anbremetall');

-- Pivovar Vítek z Prčice, Sedlec-Prčice
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Vítek z Prčice', 'brewery', 3300, 5200, 450, 800
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Vítek z Prčice');

-- Farma Hutě, Rožmitál pod Třemšínem
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Farma Hutě', 'farm', 3200, 5000, 400, 800
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Farma Hutě');

-- Pivovar Fenik, Ohrazenice
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Fenik', 'brewery', 3200, 5000, 400, 800
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Fenik');

-- Pivovar Piviš, Višňová
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Piviš', 'brewery', 3000, 4800, 400, 750
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Piviš');

-- Hospoda U Heroldů, Kamýk nad Vltavou
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'U Heroldů', 'pub', 3000, 4800, 400, 750
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'U Heroldů');

-- Knedlíkárna Sedlčany, Kosova Hora
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Knedlíkárna', 'services', 2800, 4400, 350, 700
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Knedlíkárna');

-- Restaurace U Milína, Milín
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'U Milína', 'restaurant', 2600, 4200, 350, 650
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'U Milína');

-- Mauricius, Příbram
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Mauricius', 'restaurant', 2600, 4200, 350, 650
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Mauricius');

-- Hospoda U Krůtů, Kamýk nad Vltavou
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'U Krůtů', 'pub', 2500, 4000, 350, 650
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'U Krůtů');

-- Hospoda U Pardála, Lazsko
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'U Pardála', 'pub', 2400, 3800, 300, 600
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'U Pardála');

-- Hospoda U Kocoura, Bohutín
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'U Kocoura', 'pub', 2400, 3800, 300, 600
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'U Kocoura');

-- Hospoda Na Františku, Sedlec-Prčice
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Příbram', 'Na Františku', 'pub', 2400, 3800, 300, 600
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Příbram' AND name = 'Na Františku');
