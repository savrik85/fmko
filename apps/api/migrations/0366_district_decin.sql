-- Okres Děčín: obce se zajímavostmi, příjmení a místní sponzoři pro novou okresní ligu.
--  * Obce: všech 52 obcí okresu, počet obyvatel a souřadnice z Wikidat (staženo 2026-12-28).
--  *   Velikost: <1000 hamlet, <3000 village, <10000 town, <20000 small_city, jinak city (jako u dosavadních řádků).
--  *   Město Děčín už v databázi je od 0002, proto se jen doplní.
--  * Zajímavosti obcí: články obcí na cs.wikipedia.org. První věta je ta, kterou ukazuje úvodní stránka.
--  * Příjmení: prijmeni.cz, oblasti 3502-decin, 3530-rumburk a 3531-varnsdorf, jen mužské tvary, četnosti sečtené, 500 nejčastějších.
--  * Sponzoři: skutečné firmy z okresu (ARES) a hospody (firmy.cz). Názvy krátké a bez města, protože se dávají do názvu klubu (FK Kocour Mikulášovice).
-- Idempotentní: INSERT OR IGNORE / WHERE NOT EXISTS. Okres se tím neotevírá, to dělá administrace.

-- ═══ OBCE (52) ═══
INSERT OR IGNORE INTO villages (id, name, district, region, population, size, lat, lng, flavor_facts) VALUES
('dc-varnsdorf', 'Varnsdorf', 'Děčín', 'Ústecký kraj', 14704, 'small_city', 50.9116, 14.6184, '["Ve městě a ve Studánce stojí přes tři sta podstávkových domů, ve kterých bydleli tkalci a řemeslníci", "Strojírna TOS tu vyrábí obráběcí stroje, založil ji v roce 1903 Arno Plauert", "Pivovar Kocour vaří od roku 2007", "Místní divadlo je jediné kamenné divadlo ve Šluknovském výběžku", "Ze tří stran město obklopuje Německo"]'),
('dc-rumburk', 'Rumburk', 'Děčín', 'Ústecký kraj', 10815, 'small_city', 50.9516, 14.5571, '["V květnu 1918 tu vypukla Rumburská vzpoura vojáků, trvala od šesti ráno do devíti večer", "Šmilovského ulička je památková rezervace tkalcovských podstávkových domů", "Dům kultury Střelnice postavili pro místní ostrostřelce, otevřel se v roce 1864", "K výletům láká rozhledna Dymník", "Vlaky sem jezdí od roku 1869"]'),
('dc-sluknov', 'Šluknov', 'Děčín', 'Ústecký kraj', 5629, 'town', 51.0038, 14.4527, '["Šluknov je nejsevernější město České republiky", "Na Stříbrné louce se od roku 1960 jezdí motokros", "Fotbalový stadion s tribunou otevřeli v roce 1983", "Mezi památnými stromy ve městě je jedle nikkoská, líska turecká i jedlovec kanadský", "Městem je od roku 1359"]'),
('dc-ceska-kamenice', 'Česká Kamenice', 'Děčín', 'Ústecký kraj', 5037, 'town', 50.7979, 14.4178, '["Na varhany v kostele svatého Jakuba tu hrával Antonín Dvořák", "Zámek s kostelem spojuje barokní krytá chodba z roku 1792", "Po bývalé trati směrem na Českou Lípu vede cyklostezka Varhany", "Radnici město koupilo v roce 1493 za 44 kop grošů a 4 groše", "Dům číslo 73 má původní podloubí a gotický stupňovitý štít"]'),
('dc-jilove', 'Jílové', 'Děčín', 'Ústecký kraj', 4932, 'town', 50.7609, 14.1039, '["Nad městem je stolová hora Děčínský Sněžník s kamennou rozhlednou z roku 1864", "Na skalnatých stráních za městem rostou Jílovské tisy", "Zámek zažil přádelnu, armádu i dětský domov, od roku 2015 jsou v něm muzejní expozice", "Každý rok se tu koná jarmark, kterému se říká Jílovské slavnosti"]'),
('dc-benesov-nad-ploucnici', 'Benešov nad Ploučnicí', 'Děčín', 'Ústecký kraj', 3526, 'town', 50.7417, 14.3125, '["Zámecký komplex tvoří hned pět zámků ve stylu saské renesance", "Mariánský sloup z roku 1745 měří 14,5 metru", "V roce 1426 velkou část města zničili husité", "Památný tis tu roste přímo v chodníku poblíž parku", "Nádraží otevřeli v roce 1869"]'),
('dc-jirikov', 'Jiříkov', 'Děčín', 'Ústecký kraj', 3507, 'town', 50.9952, 14.5692, '["Ve městě se vyráběly klavíry značky August Förster", "Pod městem je štola z konce druhé světové války, původně dlouhá asi 140 metrů", "Hodiny ve věži bývalé spořitelny dostaly v roce 2014 elektrický stroj", "Švédský sloup tu stojí od roku 1704", "Na začátku 20. století tu žilo až 10 tisíc lidí, dnes je to asi třetina"]'),
('dc-krasna-lipa', 'Krásná Lípa', 'Děčín', 'Ústecký kraj', 3341, 'town', 50.9131, 14.5101, '["Sídlí tu správa Národního parku České Švýcarsko", "Pivovar Falkenštejn vaří v historické barokní budově", "Od 19. století se tu pletly punčochy a pletárna ve městě funguje dodnes", "V nejstarším domě ve městě, čísle 254, je kavárna", "Kdysi tu rostla Tisíciletá lípa"]'),
('dc-mikulasovice', 'Mikulášovice', 'Děčín', 'Ústecký kraj', 2092, 'village', 50.9651, 14.3638, '["Nože se tu vyrábějí od roku 1794", "Císař Josef II. přespal v září 1779 v domě, kterému se dodnes říká Císařský", "Město se táhne podél potoka skoro sedm kilometrů", "O Velikonocích tu vyjížděli křižáci na koních, zvyk ve městě obnovili v roce 2011", "K nejstarší zástavbě patří dvojdům lékárny a hvězdárny"]'),
('dc-velky-senov', 'Velký Šenov', 'Děčín', 'Ústecký kraj', 2013, 'village', 50.9909, 14.3744, '["Kostel svatého Bartoloměje je nejstarší ve Šluknovském výběžku", "Ve městě se vyrábějí umělé květiny", "Na Křížovém vrchu je křížová cesta z roku 1866", "Nad městem se zvedá Hrazený, měří 608 metrů", "Městem je Šenov od roku 1907"]'),
('dc-dolni-poustevna', 'Dolní Poustevna', 'Děčín', 'Ústecký kraj', 1668, 'village', 50.9826, 14.2870, '["Jméno má město po poustevníkovi, o kterém píše královská listina z roku 1241", "Zástavba tu navazuje rovnou na německé město Sebnitz", "Evangelický kostel se začal stavět v roce 1936 a dokončili ho až v roce 2009", "Na město ji v roce 1918 povýšil císař Karel I."]'),
('dc-chribska', 'Chřibská', 'Děčín', 'Ústecký kraj', 1333, 'village', 50.8633, 14.4831, '["Sklo se tu foukalo už v roce 1414, zdejší huť bývala nejstarší ve střední Evropě", "Narodil se tu Tadeáš Haenke, objevitel největšího leknínu světa", "Proslavila se i výrobou skleněných harmonik", "V Dolní Chřibské je vodní náhon s akvaduktem z roku 1888"]'),
('dc-stare-krecany', 'Staré Křečany', 'Děčín', 'Ústecký kraj', 1228, 'village', 50.9505, 14.4963, '["Vedla tudy solná stezka od Baltu na jih", "Lidé se tu živili domácí výrobou věcí ze dřeva a lýka", "V obci je několik hrázděných chalup ze 17. a 18. století", "Pamětní desku tu má stíhací pilot RAF František Antonín Bernard"]'),
('dc-vernerice', 'Verneřice', 'Děčín', 'Ústecký kraj', 1171, 'village', 50.6612, 14.3012, '["V roce 1797 tu rozjeli mechanickou přádelnu bavlny s anglickými stroji", "Kostel svaté Anny s mohutnou cibulovou kupolí je vidět zdaleka", "Místní lučištníci dostali vlastní privilegium v roce 1537", "Vlak sem jezdil z Velkého Března v letech 1890 až 1978"]'),
('dc-dolni-podluzi', 'Dolní Podluží', 'Děčín', 'Ústecký kraj', 1153, 'village', 50.8800, 14.5952, '["V obci hraje vlastní kino, jmenuje se Bio Luž", "Nad obcí je Pěnkavčí vrch, se 792 metry nejvyšší hora okresu", "Středověké sklárny u Lesného patří k nejstarším v Čechách", "Každý rok se tu koná Pohádkový les pro děti", "Obecní knihovna má 15 tisíc svazků"]'),
('dc-malsovice', 'Malšovice', 'Děčín', 'Ústecký kraj', 1034, 'village', 50.7352, 14.1698, '["Jedno mužstvo tu nestačí, místní fotbalový klub má áčko i béčko", "Jméno má obec po Malešovi, poprvé je zapsané v roce 1515", "K obci patří i osady Stará Bohyně a Nová Bohyně"]'),
('dc-ludvikovice', 'Ludvíkovice', 'Děčín', 'Ústecký kraj', 934, 'hamlet', 50.7941, 14.2565, '["Na Sokolím vrchu nad obcí stojí rozhledna", "Pomník tu má doktor Kudlich, který prosadil zrušení roboty", "Přes Ludvíkovický potok vede kamenný most", "Další pomník připomíná polské osvoboditele"]'),
('dc-vilemov', 'Vilémov', 'Děčín', 'Ústecký kraj', 859, 'hamlet', 50.9906, 14.3354, '["Na hlavním oltáři v kostele je poutní černá madona mezi anděly", "Kostel dal postavit hrabě Leopold, protože to slíbil", "Sídlí tu textilní firma Stap", "Obcí projíždí vlak z Rumburku do německého Sebnitz"]'),
('dc-horni-podluzi', 'Horní Podluží', 'Děčín', 'Ústecký kraj', 825, 'hamlet', 50.8815, 14.5457, '["Na Šibeničním vrchu je sjezdovka se dvěma vleky a večerním lyžováním", "Zvonička dřív vyzváněla v poledne k obědu a večer dětem, že mají jít domů", "V obci je veteránský klub Jawa", "Hasiči tu mají sbor od roku 1879", "Rybáři chodí na rybník Světlík"]'),
('dc-huntirov', 'Huntířov', 'Děčín', 'Ústecký kraj', 815, 'hamlet', 50.7895, 14.3035, '["K památkám tu patří větrný mlýn Františkův vrch", "Kostel svatého Jiří odstřelili koncem roku 1968", "Obec založili němečtí kolonisté ve 13. až 14. století"]'),
('dc-markvartice', 'Markvartice', 'Děčín', 'Ústecký kraj', 742, 'hamlet', 50.7756, 14.3554, '["Na jižním okraji obce stojí renesanční tvrz z roku 1568", "V 19. století se tu zkoušelo těžit hnědé uhlí, spolku ale došly peníze", "Vlak tu staví na trati z Děčína do Rumburka", "Poprvé se o obci píše v roce 1281"]'),
('dc-rybniste', 'Rybniště', 'Děčín', 'Ústecký kraj', 721, 'hamlet', 50.8800, 14.5152, '["Velký rybník za obcí je největší vodní plocha v okrese", "Secesní kaple svatého Josefa stojí od roku 1912", "Na školu se v roce 1769 složili sami občané", "V roce 1757 vypálilo střed obce pruské vojsko", "Z místního nádraží odbočuje trať do Varnsdorfu"]'),
('dc-jiretin-pod-jedlovou', 'Jiřetín pod Jedlovou', 'Děčín', 'Ústecký kraj', 659, 'hamlet', 50.8745, 14.5752, '["Nad obcí je zřícenina hradu Tolštejn, jeho staré jméno znamenalo Kavčí skála", "Každé září se tu koná Svatojiřetínská pouť", "V roce 1983 se tu na zahradě našla mince římského císaře Claudia II.", "Na Jedlové se lyžuje a v obci je osmnáctijamkový minigolf", "Založil ji v roce 1539 Jiří ze Šlejnic a pojmenoval po svatém Jiří"]'),
('dc-dobkovice', 'Dobkovice', 'Děčín', 'Ústecký kraj', 647, 'hamlet', 50.7149, 14.1933, '["Kulturní sál má jeviště, dvě stě míst a průchod rovnou do hospody", "Hlediště na místním fotbalovém hřišti pojme 380 diváků", "V roce 2014 tu vznikla Talk show Dobkovice s živou kapelou", "Fotbalový oddíl založili hned po válce, v letech 1945 až 1946"]'),
('dc-dolni-habartice', 'Dolní Habartice', 'Děčín', 'Ústecký kraj', 614, 'hamlet', 50.7473, 14.3334, '["Tenisové kurty tu mají asfaltový povrch, fotbalové hřiště je travnaté", "Obcí prochází trať z Děčína do Rumburka", "Poprvé se o obci píše v roce 1281"]'),
('dc-ruzova', 'Růžová', 'Děčín', 'Ústecký kraj', 588, 'hamlet', 50.8422, 14.2939, '["Nad obcí se zvedá Růžovský vrch, kterému se přezdívá Děčínská Fudžijama", "Zvonice je ze 16. století, její zvon býval v kostele v Praze", "U Kamenice je zřícenina Dolského mlýna", "V evangelickém kostele se v šedesátých letech promítaly filmy", "Stojí tu i zděný větrný mlýn z 19. století"]'),
('dc-lipova', 'Lipová', 'Děčín', 'Ústecký kraj', 564, 'hamlet', 51.0111, 14.3603, '["Narodil se tu František Ržiha, vynálezce a stavitel tunelů a železnic", "K zámku vede lipová alej vysázená v roce 1726", "Barokní zámek postavili v letech 1737 až 1739", "Dříve se obec jmenovala Hanšpach", "Nad obcí je Ječný vrch, měří 503 metrů"]'),
('dc-velka-bukovina', 'Velká Bukovina', 'Děčín', 'Ústecký kraj', 515, 'hamlet', 50.7305, 14.3969, '["Bratři Týnští z Týna si tu v 17. století postavili vlastní tvrz", "Obec tvoří Velká Bukovina, Malá Bukovina a Karlovka", "Poprvé se o ní píše v roce 1454"]'),
('dc-techlovice', 'Těchlovice', 'Děčín', 'Ústecký kraj', 497, 'hamlet', 50.6964, 14.2050, '["Skále nad obcí se říká Jahodářka podle dívky, kterou babička proklela, že šla místo do kostela na jahody", "Na Vrabinci jsou zbytky hradu ze začátku 14. století", "K památkám patří i místní pivovar", "Hornina gauteit dostala jméno podle osady Kout, německy Gaute"]'),
('dc-hermanov', 'Heřmanov', 'Děčín', 'Ústecký kraj', 487, 'hamlet', 50.7266, 14.2913, '["Vlastní fotbalový klub tu mají, i když v obci žije necelá pětistovka lidí", "K obci patří Fojtovice a Blankartice", "V místní škole se v roce 2009 učilo jen 11 žáků"]'),
('dc-kytlice', 'Kytlice', 'Děčín', 'Ústecký kraj', 470, 'hamlet', 50.8127, 14.5355, '["Chalupu tu měl herec Miroslav Horníček a je tu i pohřbený", "Dřív to byla obec sklářů, dnes sem jezdí hlavně chataři", "Do roku 1950 se jmenovala Falknov", "U domu číslo 98 roste památný Dub u Svobodů", "Vlak tu má dvě zastávky, Mlýny a Kytlice"]'),
('dc-horni-habartice', 'Horní Habartice', 'Děčín', 'Ústecký kraj', 453, 'hamlet', 50.7621, 14.3407, '["Kostel svatého Jana Křtitele stojí od roku 1787, v roce 2008 ho opravili", "Obec je v údolí říčky Bystrá v Českém středohoří", "Poprvé se o ní píše v roce 1281"]'),
('dc-dobrna', 'Dobrná', 'Děčín', 'Ústecký kraj', 441, 'hamlet', 50.7696, 14.2934, '["Rozhledna na Sokolím vrchu měla být původně jen stanice mobilního operátora", "Nad obcí se zvedá hora Dobrná, měří 535 metrů", "K památkám patří sedm venkovských usedlostí", "Osada tu stála už kolem roku 1230"]'),
('dc-mala-velen', 'Malá Veleň', 'Děčín', 'Ústecký kraj', 439, 'hamlet', 50.7416, 14.2707, '["V Soutěskách pod kopcem Hlídka je čedičový lom", "V Jedlce stojí kostel svaté Anny", "Vlak tu staví na trati z Děčína do České Lípy"]'),
('dc-arnoltice', 'Arnoltice', 'Děčín', 'Ústecký kraj', 421, 'hamlet', 50.8371, 14.2639, '["K vidění je tu bývalý větrný mlýn, smírčí kámen a památná Wornerova lípa", "Narodil se tu dirigent a skladatel Willi Papert", "Obec založili němečtí kolonisté, k německé hranici jsou to čtyři kilometry"]'),
('dc-valkerice', 'Valkeřice', 'Děčín', 'Ústecký kraj', 405, 'hamlet', 50.7019, 14.3220, '["Barokní kostel tu dal postavit hrabě Špork, dnes už nestojí", "Obec je tak dlouhá, že v ní autobus staví šestkrát", "Vznikla spojením dvou obcí, Pertoltic a Erkeřic"]'),
('dc-frantiskov-nad-ploucnici', 'Františkov nad Ploučnicí', 'Děčín', 'Ústecký kraj', 401, 'hamlet', 50.7258, 14.3270, '["Nad řekou je zřícenina hradu Ostrý, založili ho kolem roku 1250", "Jméno má po hraběti Josefu Františku Thunovi, v roce 1708 tu stálo prvních pět domů", "K památkám patří i dělnická kolonie"]'),
('dc-jetrichovice', 'Jetřichovice', 'Děčín', 'Ústecký kraj', 395, 'hamlet', 50.8525, 14.3940, '["Do Trpasličí skály vytesali otec a syn Sněhurku a sedm trpaslíků", "Za obcí je zřícenina skalního hradu Falkenštejn", "Hostince pro výletníky tu vznikaly už v 19. století", "Z okolních lesů se dřív získávala pryskyřice a kolomaz"]'),
('dc-vesele', 'Veselé', 'Děčín', 'Ústecký kraj', 387, 'hamlet', 50.7848, 14.3738, '["Německy se obec jmenovala Freudenberg, doslova hora radosti", "Vlak tu staví na zastávce Veselé pod Rabštejnem", "Druhá část obce se úředně jmenuje Veselíčko 1. díl"]'),
('dc-bynovec', 'Bynovec', 'Děčín', 'Ústecký kraj', 339, 'hamlet', 50.8209, 14.2643, '["V lese za obcí je rašeliniště Čabel", "Zámek už tu nestojí, jméno po něm má aspoň Zámecký hostinec", "Do roku 1946 se obec jmenovala Binsdorf"]'),
('dc-janov', 'Janov', 'Děčín', 'Ústecký kraj', 338, 'hamlet', 50.8603, 14.2654, '["Větrný mlýn z roku 1844 má dodnes mlýnské kameny, jsou uložené v podlaze", "Bydleli tu voraři, kteří plavili dříví po Kamenici", "Roste tu památný dub"]'),
('dc-srbska-kamenice', 'Srbská Kamenice', 'Děčín', 'Ústecký kraj', 278, 'hamlet', 50.8204, 14.3528, '["Místní muzeum ukazuje opevnění z druhé světové války", "V údolí Kamenice roste památný Královský smrk", "Památník připomíná pád letadla v roce 1972, přežila ho jen letuška Vesna Vulović", "Chřibská Kamenice tu teče v přirozených meandrech"]'),
('dc-kunratice', 'Kunratice', 'Děčín', 'Ústecký kraj', 265, 'hamlet', 50.8189, 14.4200, '["Nad osadou Studený je hora Studenec s rozhlednou z roku 1888, druhou nejstarší železnou v Česku", "V červenci 1757 se pod Studencem tři dny bojovalo", "K obci patří osady Lipnice a Studený", "Znak a vlajku má obec od roku 2017"]'),
('dc-lobendava', 'Lobendava', 'Děčín', 'Ústecký kraj', 259, 'hamlet', 51.0195, 14.3144, '["Na Anenský vrch vede křížová cesta ke kapli svaté Anny z roku 1777", "Jméno obce se vykládá i jako chválená louka", "Narodil se tu lékař Anton von Drasche, znalec tyfu a moru", "Je v nejsevernější části České republiky"]'),
('dc-kamen', 'Kámen', 'Děčín', 'Ústecký kraj', 253, 'hamlet', 50.8103, 14.2685, '["Ve skalách u obce je Slunečná brána, mohutné skalní okno", "Hned vedle skalního okna je miniaturní skalní město", "Německy se obec jmenovala Heidenstein"]'),
('dc-hrensko', 'Hřensko', 'Děčín', 'Ústecký kraj', 247, 'hamlet', 50.8745, 14.2426, '["Hřensko je nejníže položená obec v Česku, má jen 115 metrů nad mořem", "Chodí se odtud na Pravčickou bránu, největší přírodní skalní most v Evropě", "V soutěskách Kamenice vozí převozníci výletníky na lodičkách", "Na začátku tu stála krčma pro voraře"]'),
('dc-stary-sachov', 'Starý Šachov', 'Děčín', 'Ústecký kraj', 230, 'hamlet', 50.7151, 14.3605, '["Na vlastní fotbalový tým tu stačí něco přes dvě stě lidí", "V Malém Šachově je přírodní rezervace Kamenná hůra", "Poprvé se o obci píše v roce 1387"]'),
('dc-labska-stran', 'Labská Stráň', 'Děčín', 'Ústecký kraj', 226, 'hamlet', 50.8487, 14.2317, '["Z vyhlídky Belvedér je vidět do kaňonu Labe", "V lomu u obce se přímo na místě vyráběly mlýnské kameny", "V požární nádrži uprostřed obce se v létě koupe"]'),
('dc-janska', 'Janská', 'Děčín', 'Ústecký kraj', 225, 'hamlet', 50.8046, 14.3636, '["V Rabštejnském údolí jsou podzemní továrny, jejich historii ukazuje místní muzeum", "Z vrchu Huttenberg je kruhový výhled", "Na okraji obce je přírodní památka Sojčí rokle"]'),
('dc-merboltice', 'Merboltice', 'Děčín', 'Ústecký kraj', 195, 'hamlet', 50.6831, 14.3399, '["Přes místní potok vede třináct kamenných klenutých mostů", "Na zvon Kateřina se v roce 2003 vybralo ve sbírce", "Nový hřbitov si občané postavili sami v letech 1999 a 2000", "Na Strážném vrchu je rozhledna"]'),
('dc-doubice', 'Doubice', 'Děčín', 'Ústecký kraj', 97, 'hamlet', 50.8887, 14.4617, '["V první polovině 15. století tu pracovala sklářská huť", "Na vrchu Spravedlnost je vyhlídka a přírodní rezervace", "V okolí jsou Chřibský a Kyjovský hrádek"]');

UPDATE villages SET flavor_facts = '["Na zámek nad Labem se stoupá Dlouhou jízdou, silnicí vytesanou ve skále mezi vysokými zdmi", "Nad levým břehem Labe se tyčí Pastýřská stěna se zoologickou zahradou, vyhlídkou a zajištěnou lezeckou cestou", "Děčín je nejníže položené statutární město v Česku, střed města má jen 135 metrů nad mořem", "Místní basketbalisté skončili v nejvyšší soutěži čtyřikrát druzí, pokaždé za Nymburkem", "V letech 1968 až 1989 se tu konal festival populárních písní Děčínská kotva"]'
WHERE id = '8867d135-8280-5dbb-9888-2044adb02457';

-- ═══ PŘÍJMENÍ (500) ═══
INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Děčín', 'Novák', 456), ('Děčín', 'Svoboda', 423), ('Děčín', 'Novotný', 325), ('Děčín', 'Dvořák', 289),
  ('Děčín', 'Kučera', 262), ('Děčín', 'Černý', 257), ('Děčín', 'Procházka', 217), ('Děčín', 'Veselý', 216),
  ('Děčín', 'Král', 197), ('Děčín', 'Sivák', 188), ('Děčín', 'Horák', 173), ('Děčín', 'Hájek', 158),
  ('Děčín', 'Horváth', 155), ('Děčín', 'Beneš', 153), ('Děčín', 'Němec', 152), ('Děčín', 'Doležal', 151),
  ('Děčín', 'Růžička', 143), ('Děčín', 'Miko', 143), ('Děčín', 'Marek', 142), ('Děčín', 'Kolář', 141),
  ('Děčín', 'Kříž', 141), ('Děčín', 'Kováč', 137), ('Děčín', 'Havlíček', 134), ('Děčín', 'Jelínek', 133),
  ('Děčín', 'Demeter', 132), ('Děčín', 'Müller', 128), ('Děčín', 'Zeman', 126), ('Děčín', 'Pokorný', 125),
  ('Děčín', 'Krejčí', 125), ('Děčín', 'Grundza', 124), ('Děčín', 'Holub', 119), ('Děčín', 'Jano', 117),
  ('Děčín', 'Čermák', 117), ('Děčín', 'Vaněk', 115), ('Děčín', 'Kopecký', 115), ('Děčín', 'Urban', 112),
  ('Děčín', 'Fiala', 110), ('Děčín', 'Štěpánek', 108), ('Děčín', 'Mareš', 106), ('Děčín', 'Polák', 106),
  ('Děčín', 'Ferko', 102), ('Děčín', 'Šulc', 102), ('Děčín', 'Fišer', 102), ('Děčín', 'Dzurko', 97),
  ('Děčín', 'Ferenc', 97), ('Děčín', 'Bláha', 93), ('Děčín', 'Horvát', 92), ('Děčín', 'Tesař', 92),
  ('Děčín', 'Richter', 92), ('Děčín', 'Sedláček', 91), ('Děčín', 'Musil', 89), ('Děčín', 'Málek', 89),
  ('Děčín', 'Bartoš', 88), ('Děčín', 'Moravec', 88), ('Děčín', 'Hruška', 87), ('Děčín', 'Danko', 87),
  ('Děčín', 'Strnad', 86), ('Děčín', 'Pospíšil', 85), ('Děčín', 'Šťastný', 84), ('Děčín', 'Janda', 81),
  ('Děčín', 'Horáček', 80), ('Děčín', 'Kadlec', 80), ('Děčín', 'Blažek', 80), ('Děčín', 'Valenta', 80),
  ('Děčín', 'Gaži', 79), ('Děčín', 'Němeček', 79), ('Děčín', 'Šimek', 78), ('Děčín', 'Šedivý', 77),
  ('Děčín', 'Brož', 77), ('Děčín', 'Matoušek', 77), ('Děčín', 'Staněk', 76), ('Děčín', 'Hladík', 76),
  ('Děčín', 'Macháček', 76), ('Děčín', 'Bárta', 75), ('Děčín', 'Soukup', 75), ('Děčín', 'Říha', 75),
  ('Děčín', 'Tůma', 74), ('Děčín', 'Mach', 73), ('Děčín', 'Navrátil', 73), ('Děčín', 'Sýkora', 72),
  ('Děčín', 'Kohout', 72), ('Děčín', 'Tichý', 71), ('Děčín', 'Čech', 71), ('Děčín', 'Kratochvíl', 71),
  ('Děčín', 'Nistor', 69), ('Děčín', 'Pešek', 69), ('Děčín', 'Kašpar', 69), ('Děčín', 'Volf', 68),
  ('Děčín', 'Baláž', 68), ('Děčín', 'Vlček', 67), ('Děčín', 'Havel', 67), ('Děčín', 'Malý', 67),
  ('Děčín', 'Šindelář', 66), ('Děčín', 'Slavík', 66), ('Děčín', 'Ježek', 65), ('Děčín', 'Liška', 65),
  ('Děčín', 'Škoda', 65), ('Děčín', 'Bureš', 64), ('Děčín', 'Vondráček', 64), ('Děčín', 'Beránek', 62);

INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Děčín', 'Trojan', 62), ('Děčín', 'Beran', 61), ('Děčín', 'Vlk', 61), ('Děčín', 'Dostál', 60),
  ('Děčín', 'Čapek', 60), ('Děčín', 'Bednář', 60), ('Děčín', 'Žák', 60), ('Děčín', 'Váňa', 59),
  ('Děčín', 'Dušek', 59), ('Děčín', 'Neumann', 59), ('Děčín', 'Pavlík', 58), ('Děčín', 'Švec', 58),
  ('Děčín', 'Vacek', 57), ('Děčín', 'Tomášek', 56), ('Děčín', 'Kočí', 56), ('Děčín', 'Nguyen', 56),
  ('Děčín', 'Petr', 56), ('Děčín', 'Michálek', 55), ('Děčín', 'Suchý', 55), ('Děčín', 'Hučko', 55),
  ('Děčín', 'Vávra', 54), ('Děčín', 'Oláh', 54), ('Děčín', 'Kubát', 53), ('Děčín', 'Hošek', 53),
  ('Děčín', 'Bílek', 53), ('Děčín', 'Kovář', 53), ('Děčín', 'Hrdlička', 52), ('Děčín', 'Kubík', 52),
  ('Děčín', 'Švarc', 51), ('Děčín', 'Hampl', 51), ('Děčín', 'Kořínek', 51), ('Děčín', 'Janoušek', 51),
  ('Děčín', 'Hejduk', 51), ('Děčín', 'Jeřábek', 50), ('Děčín', 'Havlík', 50), ('Děčín', 'Stejskal', 50),
  ('Děčín', 'Linhart', 49), ('Děčín', 'Matějka', 49), ('Děčín', 'Jedlička', 48), ('Děčín', 'Lukeš', 47),
  ('Děčín', 'Duda', 46), ('Děčín', 'Poláček', 46), ('Děčín', 'Benda', 46), ('Děčín', 'Štěpán', 46),
  ('Děčín', 'Šebek', 45), ('Děčín', 'Hanuš', 45), ('Děčín', 'Hlaváč', 45), ('Děčín', 'Kubíček', 44),
  ('Děčín', 'Přibyl', 44), ('Děčín', 'Boháč', 44), ('Děčín', 'Provazník', 44), ('Děčín', 'Jansa', 44),
  ('Děčín', 'Vítek', 44), ('Děčín', 'Karala', 44), ('Děčín', 'Jehlička', 43), ('Děčín', 'Kuchař', 43),
  ('Děčín', 'Vlasák', 43), ('Děčín', 'Janeček', 43), ('Děčín', 'Charvát', 43), ('Děčín', 'Bílý', 43),
  ('Děčín', 'Bilý', 43), ('Děčín', 'Kroupa', 42), ('Děčín', 'Zajíček', 42), ('Děčín', 'Lacina', 42),
  ('Děčín', 'Kozák', 42), ('Děčín', 'Vodička', 42), ('Děčín', 'Kafka', 42), ('Děčín', 'Martínek', 41),
  ('Děčín', 'Zelenka', 41), ('Děčín', 'Kraus', 41), ('Děčín', 'Adámek', 41), ('Děčín', 'Šmíd', 41),
  ('Děčín', 'Stankovič', 41), ('Děčín', 'Mašek', 40), ('Děčín', 'Sobotka', 40), ('Děčín', 'Kindl', 39),
  ('Děčín', 'Straka', 39), ('Děčín', 'Havelka', 39), ('Děčín', 'Klíma', 39), ('Děčín', 'Čížek', 39),
  ('Děčín', 'Špaček', 38), ('Děčín', 'Vrabec', 38), ('Děčín', 'Macek', 38), ('Děčín', 'Hora', 37),
  ('Děčín', 'David', 37), ('Děčín', 'Řezníček', 37), ('Děčín', 'Dohnal', 37), ('Děčín', 'Surmaj', 37),
  ('Děčín', 'Záruba', 36), ('Děčín', 'Ondo', 36), ('Děčín', 'Turek', 36), ('Děčín', 'Řehák', 36),
  ('Děčín', 'Křížek', 36), ('Děčín', 'Slánský', 36), ('Děčín', 'Rigo', 36), ('Děčín', 'Žáček', 35),
  ('Děčín', 'Vaníček', 35), ('Děčín', 'Hlaváček', 35), ('Děčín', 'Pánek', 35), ('Děčín', 'Stehlík', 35);

INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Děčín', 'Stárek', 35), ('Děčín', 'Jonáš', 35), ('Děčín', 'Gregor', 34), ('Děčín', 'Plachý', 34),
  ('Děčín', 'Lux', 34), ('Děčín', 'Barcal', 34), ('Děčín', 'Jirásek', 34), ('Děčín', 'Petřík', 34),
  ('Děčín', 'Vrána', 34), ('Děčín', 'Prchal', 34), ('Děčín', 'Urbánek', 33), ('Děčín', 'Krátký', 33),
  ('Děčín', 'Schneider', 33), ('Děčín', 'Hovorka', 33), ('Děčín', 'Jahoda', 33), ('Děčín', 'Jindra', 33),
  ('Děčín', 'Zajíc', 32), ('Děčín', 'Dragoun', 32), ('Děčín', 'Chmelík', 32), ('Děčín', 'Baloun', 32),
  ('Děčín', 'Tran', 32), ('Děčín', 'Machač', 32), ('Děčín', 'Dlouhý', 32), ('Děčín', 'Šafránek', 32),
  ('Děčín', 'Prokop', 32), ('Děčín', 'Daněk', 32), ('Děčín', 'Šolc', 32), ('Děčín', 'Šafařík', 31),
  ('Děčín', 'Klein', 31), ('Děčín', 'Březina', 31), ('Děčín', 'Rokos', 31), ('Děčín', 'Zahradník', 31),
  ('Děčín', 'Průša', 31), ('Děčín', 'Adamec', 31), ('Děčín', 'Souček', 31), ('Děčín', 'Chaloupka', 31),
  ('Děčín', 'Kolda', 31), ('Děčín', 'Kudrna', 30), ('Děčín', 'Kalivoda', 30), ('Děčín', 'Červinka', 30),
  ('Děčín', 'Kovařík', 30), ('Děčín', 'Sedlák', 30), ('Děčín', 'Kuruc', 30), ('Děčín', 'Zupko', 29),
  ('Děčín', 'Hanko', 29), ('Děčín', 'Holeček', 29), ('Děčín', 'Bartoň', 29), ('Děčín', 'Salač', 29),
  ('Děčín', 'Vít', 29), ('Děčín', 'Dvořáček', 29), ('Děčín', 'Klouček', 28), ('Děčín', 'Coufal', 28),
  ('Děčín', 'Záveský', 28), ('Děčín', 'Zavřel', 28), ('Děčín', 'Švejda', 28), ('Děčín', 'Skála', 28),
  ('Děčín', 'Štěrba', 28), ('Děčín', 'Ryšavý', 28), ('Děčín', 'Šimůnek', 28), ('Děčín', 'Godla', 28),
  ('Děčín', 'Spilka', 27), ('Děčín', 'Pekař', 27), ('Děčín', 'Horyna', 27), ('Děčín', 'Smolík', 27),
  ('Děčín', 'Javůrek', 27), ('Děčín', 'Gabriel', 27), ('Děčín', 'Seidl', 27), ('Děčín', 'Toman', 27),
  ('Děčín', 'Pšenička', 27), ('Děčín', 'Vyskočil', 27), ('Děčín', 'Krupka', 27), ('Děčín', 'Pavlíček', 27),
  ('Děčín', 'Lorenc', 27), ('Děčín', 'Smejkal', 26), ('Děčín', 'Peterka', 26), ('Děčín', 'Pecha', 26),
  ('Děčín', 'Korpa', 26), ('Děčín', 'Havránek', 26), ('Děčín', 'Červenka', 26), ('Děčín', 'Nedvěd', 26),
  ('Děčín', 'Šmejkal', 26), ('Děčín', 'Nováček', 26), ('Děčín', 'Kaleja', 26), ('Děčín', 'Trnka', 26),
  ('Děčín', 'Jirků', 26), ('Děčín', 'Brzák', 26), ('Děčín', 'Tomek', 26), ('Děčín', 'Feko', 26),
  ('Děčín', 'Šíma', 25), ('Děčín', 'Pulko', 25), ('Děčín', 'Kalous', 25), ('Děčín', 'Hodboď', 25),
  ('Děčín', 'Zima', 25), ('Děčín', 'Kout', 25), ('Děčín', 'Schwarz', 25), ('Děčín', 'Hercík', 25),
  ('Děčín', 'Hladký', 25), ('Děčín', 'Fridrich', 25), ('Děčín', 'Rejman', 25), ('Děčín', 'Donát', 25);

INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Děčín', 'Samek', 25), ('Děčín', 'Ficzu', 25), ('Děčín', 'Rýdl', 25), ('Děčín', 'Šubrt', 24),
  ('Děčín', 'Pešťák', 24), ('Děčín', 'Maťátko', 24), ('Děčín', 'Kočka', 24), ('Děčín', 'Holý', 24),
  ('Děčín', 'Braun', 24), ('Děčín', 'Pilař', 24), ('Děčín', 'Zelený', 24), ('Děčín', 'Ševčík', 24),
  ('Děčín', 'Martinec', 24), ('Děčín', 'Homolka', 24), ('Děčín', 'Vokoun', 24), ('Děčín', 'Diviš', 24),
  ('Děčín', 'Šesták', 23), ('Děčín', 'Sláma', 23), ('Děčín', 'Pech', 23), ('Děčín', 'Jaroš', 23),
  ('Děčín', 'Janovský', 23), ('Děčín', 'Filo', 23), ('Děčín', 'Burian', 23), ('Děčín', 'Balvín', 23),
  ('Děčín', 'Nový', 23), ('Děčín', 'Slezák', 23), ('Děčín', 'Vorlíček', 23), ('Děčín', 'Houdek', 23),
  ('Děčín', 'Šidelka', 23), ('Děčín', 'Tuček', 22), ('Děčín', 'Stránský', 22), ('Děčín', 'Husák', 22),
  ('Děčín', 'Hakl', 22), ('Děčín', 'Černík', 22), ('Děčín', 'Battya', 22), ('Děčín', 'Srb', 22),
  ('Děčín', 'Míka', 22), ('Děčín', 'Gorol', 22), ('Děčín', 'Patkaň', 22), ('Děčín', 'Billý', 22),
  ('Děčín', 'Bareš', 22), ('Děčín', 'Burda', 22), ('Děčín', 'Šváb', 21), ('Děčín', 'Svatoš', 21),
  ('Děčín', 'Makula', 21), ('Děčín', 'Drobný', 21), ('Děčín', 'Culek', 21), ('Děčín', 'Bažant', 21),
  ('Děčín', 'Baštrnák', 21), ('Děčín', 'Hoření', 21), ('Děčín', 'Walter', 21), ('Děčín', 'Stibor', 21),
  ('Děčín', 'Kramer', 21), ('Děčín', 'Skořepa', 21), ('Děčín', 'Fučík', 21), ('Děčín', 'Chaloupecký', 21),
  ('Děčín', 'Ledvinka', 20), ('Děčín', 'Kotek', 20), ('Děčín', 'Chovanec', 20), ('Děčín', 'Hanzl', 20),
  ('Děčín', 'Damu', 20), ('Děčín', 'Černohorský', 20), ('Děčín', 'Vojtěch', 20), ('Děčín', 'Čičák', 20),
  ('Děčín', 'Filip', 20), ('Děčín', 'Roubíček', 20), ('Děčín', 'Rác', 20), ('Děčín', 'Bušek', 20),
  ('Děčín', 'Mrázek', 20), ('Děčín', 'Formánek', 20), ('Děčín', 'Kotlár', 20), ('Děčín', 'Zítka', 19),
  ('Děčín', 'Vlach', 19), ('Děčín', 'Skalický', 19), ('Děčín', 'Pták', 19), ('Děčín', 'Petřina', 19),
  ('Děčín', 'Moc', 19), ('Děčín', 'Minařík', 19), ('Děčín', 'Milák', 19), ('Děčín', 'Mika', 19),
  ('Děčín', 'Kubelka', 19), ('Děčín', 'Korejtko', 19), ('Děčín', 'Chvojka', 19), ('Děčín', 'Chlouba', 19),
  ('Děčín', 'Gavrun', 19), ('Děčín', 'Fořt', 19), ('Děčín', 'Bauer', 19), ('Děčín', 'Barták', 19),
  ('Děčín', 'Kunc', 19), ('Děčín', 'Píša', 19), ('Děčín', 'Hendrych', 19), ('Děčín', 'Smetana', 19),
  ('Děčín', 'Giňa', 19), ('Děčín', 'Štipák', 18), ('Děčín', 'Šrámek', 18), ('Děčín', 'Plzák', 18),
  ('Děčín', 'Moro', 18), ('Děčín', 'Mlejnek', 18), ('Děčín', 'Křivan', 18), ('Děčín', 'Kozel', 18);

INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Děčín', 'Kopřiva', 18), ('Děčín', 'Kolařík', 18), ('Děčín', 'Kalaš', 18), ('Děčín', 'Huk', 18),
  ('Děčín', 'Hrubý', 18), ('Děčín', 'Horní', 18), ('Děčín', 'Hloušek', 18), ('Děčín', 'Hlavatý', 18),
  ('Děčín', 'Hajný', 18), ('Děčín', 'Fiedler', 18), ('Děčín', 'Doubrava', 18), ('Děčín', 'Dolejší', 18),
  ('Děčín', 'Dolejš', 18), ('Děčín', 'Červený', 18), ('Děčín', 'Bříza', 18), ('Děčín', 'Adam', 18),
  ('Děčín', 'Koudelka', 18), ('Děčín', 'Knotek', 18), ('Děčín', 'Koubek', 18), ('Děčín', 'Rada', 18),
  ('Děčín', 'Lukáč', 18), ('Děčín', 'Hofman', 18), ('Děčín', 'Hurtig', 18), ('Děčín', 'Korba', 18),
  ('Děčín', 'Werner', 17), ('Děčín', 'Uher', 17), ('Děčín', 'Šturma', 17), ('Děčín', 'Škába', 17),
  ('Děčín', 'Šimánek', 17), ('Děčín', 'Sysel', 17), ('Děčín', 'Sklenář', 17), ('Děčín', 'Sihelník', 17),
  ('Děčín', 'Schejbal', 17), ('Děčín', 'Rychnovský', 17), ('Děčín', 'Mucha', 17), ('Děčín', 'Miškovský', 17),
  ('Děčín', 'Křivánek', 17), ('Děčín', 'Konfršt', 17), ('Děčín', 'Konečný', 17), ('Děčín', 'Knespl', 17),
  ('Děčín', 'Klimt', 17), ('Děčín', 'John', 17), ('Děčín', 'Jílek', 17), ('Děčín', 'Janouch', 17),
  ('Děčín', 'Hrbek', 17), ('Děčín', 'Fanta', 17), ('Děčín', 'Čáp', 17), ('Děčín', 'Cvejn', 17),
  ('Děčín', 'Kulhavý', 17), ('Děčín', 'Falta', 17), ('Děčín', 'Štefan', 17), ('Děčín', 'Zvěřina', 17),
  ('Děčín', 'Kalina', 17), ('Děčín', 'Žižka', 16), ('Děčín', 'Zdeněk', 16), ('Děčín', 'Záhora', 16),
  ('Děčín', 'Zach', 16), ('Děčín', 'Verner', 16), ('Děčín', 'Vejvoda', 16), ('Děčín', 'Schmidt', 16),
  ('Děčín', 'Půlpán', 16), ('Děčín', 'Prokeš', 16), ('Děčín', 'Pollák', 16), ('Děčín', 'Pilík', 16),
  ('Děčín', 'Moudrý', 16), ('Děčín', 'Malina', 16), ('Děčín', 'Malec', 16), ('Děčín', 'Kopal', 16),
  ('Děčín', 'Kmoch', 16), ('Děčín', 'Klement', 16), ('Děčín', 'Halgaš', 16), ('Děčín', 'Freiberg', 16),
  ('Děčín', 'Fleischer', 16), ('Děčín', 'Drnec', 16), ('Děčín', 'Drábek', 16), ('Děčín', 'Drahoňovský', 16),
  ('Děčín', 'Czigány', 16), ('Děčín', 'Badi', 16), ('Děčín', 'Krupa', 16), ('Děčín', 'Králík', 16),
  ('Děčín', 'Kocourek', 16), ('Děčín', 'Gajdoš', 16), ('Děčín', 'Dreveňák', 16), ('Děčín', 'Kovač', 16),
  ('Děčín', 'Lhoták', 16), ('Děčín', 'Pekárek', 16), ('Děčín', 'Zadina', 16), ('Děčín', 'Varga', 16),
  ('Děčín', 'Pavelka', 16), ('Děčín', 'Šeps', 16), ('Děčín', 'Vysoký', 15), ('Děčín', 'Vrba', 15),
  ('Děčín', 'Vodrážka', 15), ('Děčín', 'Vašíček', 15), ('Děčín', 'Stýblo', 15), ('Děčín', 'Strejček', 15),
  ('Děčín', 'Řeháček', 15), ('Děčín', 'Meduna', 15), ('Děčín', 'Martin', 15), ('Děčín', 'Líbal', 15);

-- ═══ SPONZOŘI (30; prvních 15 na úrovni hlavního sponzora) ═══
-- Constellium Extrusions Děčín s.r.o. (hliníkové profily)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Constellium', 'industry', 5500, 9000, 700, 1250
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Constellium');

-- TOS VARNSDORF a.s. (obráběcí stroje)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'TOS', 'industry', 5200, 8500, 650, 1150
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'TOS');

-- PIVOVAR KOCOUR VARNSDORF s.r.o.
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Kocour', 'brewery', 5200, 8500, 650, 1150
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Kocour');

-- Chart Ferox, a.s., Děčín (nádrže na zkapalněné plyny)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Ferox', 'industry', 5000, 8200, 650, 1150
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Ferox');

-- KABELOVNA Děčín Podmokly, s.r.o.
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Kabelovna', 'electro', 5000, 8200, 650, 1150
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Kabelovna');

-- Benteler Automotive Rumburk s.r.o. (díly do aut)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Benteler', 'industry', 4800, 7800, 600, 1100
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Benteler');

-- ARMEX ENERGY a.s., Děčín (dodavatel energií)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Armex', 'company', 4800, 7800, 600, 1100
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Armex');

-- TOPOS a.s., Šluknov
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Topos', 'industry', 4800, 7800, 600, 1100
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Topos');

-- Mikov s.r.o., Mikulášovice (nože)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Mikov', 'industry', 4800, 7800, 600, 1100
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Mikov');

-- Pivovar Falkenštejn, Krásná Lípa
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Falkenštejn', 'brewery', 4500, 7400, 600, 1050
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Falkenštejn');

-- STAP a.s., Vilémov (textil)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Stap', 'industry', 4500, 7200, 600, 1050
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Stap');

-- VELVETA Varnsdorf a.s. (textil)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Velveta', 'industry', 4500, 7200, 600, 1050
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Velveta');

-- Nobilis Tilia s.r.o., Krásná Lípa (přírodní kosmetika)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Nobilis', 'industry', 4400, 7000, 550, 1000
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Nobilis');

-- České loděnice a.s., Děčín
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Loděnice', 'industry', 4200, 6600, 550, 1000
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Loděnice');

-- Reichle & De-Massari Czech Republic a.s., Děčín (kabeláž a zásuvky)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Reichle', 'electro', 4000, 6400, 550, 1000
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Reichle');

-- CHEMOTEX Děčín a.s. (chemie pro textil)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Chemotex', 'industry', 3500, 5600, 450, 850
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Chemotex');

-- Pivovar Sever s.r.o., Děčín
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Sever', 'brewery', 3400, 5400, 450, 850
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Sever');

-- Zoologická zahrada Děčín, Pastýřská stěna
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Zoo', 'services', 3400, 5400, 450, 850
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Zoo');

-- SaM silnice a mosty Děčín a.s.
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'SaM', 'construction', 3300, 5200, 450, 800
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'SaM');

-- UNILES, a.s., Rumburk (lesnictví)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Uniles', 'woodwork', 3200, 5000, 400, 800
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Uniles');

-- CENTROFLOR, s.r.o., Velký Šenov (umělé květiny)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Centroflor', 'industry', 3200, 5000, 400, 800
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Centroflor');

-- STIRPack, s.r.o., Česká Kamenice (obaly)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Stirpack', 'industry', 3000, 4800, 400, 750
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Stirpack');

-- VALDEMAR GREŠÍK - NATURA s.r.o., Děčín (čaje a byliny)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Natura', 'industry', 3000, 4800, 400, 750
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Natura');

-- Lužan s.r.o., Rumburk (hotel a restaurace)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Lužan', 'hospitality', 2800, 4400, 350, 700
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Lužan');

-- Restaurace U Pekaře, Děčín
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'U Pekaře', 'restaurant', 2600, 4200, 350, 650
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'U Pekaře');

-- Restaurace a penzion U Rudolfa III., Varnsdorf
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'U Rudolfa', 'restaurant', 2600, 4200, 350, 650
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'U Rudolfa');

-- Restaurace Svatý Hubert, Mikulášovice
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Svatý Hubert', 'restaurant', 2500, 4000, 350, 650
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Svatý Hubert');

-- Krčma U Rytíře, Doubice
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'U Rytíře', 'pub', 2400, 3800, 300, 600
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'U Rytíře');

-- Minipivovar Kapitán, Děčín
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Kapitán', 'pub', 2400, 3800, 300, 600
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Kapitán');

-- Automat Děčín (občerstvení)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Děčín', 'Automat', 'pub', 2400, 3800, 300, 600
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Děčín' AND name = 'Automat');
