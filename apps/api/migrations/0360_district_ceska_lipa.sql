-- Okres Česká Lípa: obce se zajímavostmi, příjmení a místní sponzoři pro novou okresní ligu.
-- Zdroje (staženo 2026-12-27):
--  * Obce: všech 57 obcí okresu, počet obyvatel a souřadnice z Wikidat.
--    Velikost: <1000 hamlet, <3000 village, <10000 town, <20000 small_city, jinak city (jako u dosavadních řádků).
--  * Zajímavosti obcí: články obcí na cs.wikipedia.org. První věta je ta, kterou ukazuje úvodní stránka.
--  * Příjmení: prijmeni.cz, oblasti 3501-ceska_lipa a 3525-novy_bor, jen mužské tvary, četnosti sečtené, 500 nejčastějších.
--  * Sponzoři: skutečné firmy z okresu (ARES, firmy.cz, kudyznudy.cz). Názvy krátké kvůli délce názvu klubu.
-- Idempotentní: INSERT OR IGNORE / WHERE NOT EXISTS. Okres se tím neotevírá, to dělá administrace.

-- ═══ OBCE (57) ═══
INSERT OR IGNORE INTO villages (id, name, district, region, population, size, lat, lng, flavor_facts) VALUES
('cl-ceska-lipa', 'Česká Lípa', 'Česká Lípa', 'Liberecký kraj', 36815, 'city', 50.6856, 14.5377, '["Město vyrostlo u vodního hradu Lipý při brodu přes Ploučnici", "V areálu hradu Lipý se každý rok konají městské slavnosti", "Výletníci nejčastěji míří do nedaleké rezervace Peklo, kudy vede mezinárodní trasa E10", "Na okrajích města se zvedají kopce Špičák, Holý vrch a Hůrka", "V průmyslové čtvrti Dubice se vyrábějí hlavně díly pro auta"]'),
('cl-novy-bor', 'Nový Bor', 'Česká Lípa', 'Liberecký kraj', 11318, 'small_city', 50.7577, 14.5557, '["Město proslavilo sklo, sklářské muzeum sídlí v domě z roku 1804", "Roku 1870 tu postavili sklářskou průmyslovou školu", "Rumburská vzpoura skončila v květnu 1918 právě pod městem, sedm vojáků popravili u Lesního hřbitova", "Fotbalový klub SK Nový Bor vznikl v roce 1945", "Na stěně místních horolezců se v roce 2009 konalo mistrovství republiky v lezení"]'),
('cl-mimon', 'Mimoň', 'Česká Lípa', 'Liberecký kraj', 6387, 'town', 50.6588, 14.7248, '["Na jižním okraji města je dostihové závodiště a hřebčín anglických plnokrevníků z roku 1965", "Od roku 2018 se sem sjíždějí historické kočárky z celé republiky", "Od roku 2020 tu funguje Retromuzeum", "Obnovu Zámeckého rybníka oslavili v květnu 2019 prvními Zámeckými slavnostmi", "Ve městě je travnaté hřiště TJ Jiskra Mimoň, tenisové kurty a koupaliště"]'),
('cl-doksy', 'Doksy', 'Česká Lípa', 'Liberecký kraj', 5115, 'town', 50.5648, 14.6556, '["Máchovo jezero nechal jako Velký rybník založit císař Karel IV. kolem roku 1366", "Za první republiky se Doksům říkalo Severočeská riviéra", "V kostele je socha Panny Marie Montserratské z hradu Bezděz, podobné jsou v Evropě jen tři", "Hodiny na věž radnice dodala v roce 1863 dílna Karla Janoty z Poděbrad", "K městu patří národní přírodní rezervace Břehyně"]'),
('cl-cvikov', 'Cvikov', 'Česká Lípa', 'Liberecký kraj', 4534, 'town', 50.7767, 14.6331, '["Místní pivovar stál od roku 1968, znovu vaří od roku 2014 a jedno z piv se jmenuje Sklář", "Křížová cesta na Křížovém vrchu vznikla v roce 1728", "Na západ od města je v Lužických horách Údolí samoty", "Nad městem se zvedá hora Klíč, měří 760 metrů", "První osada tu stála ve 13. století po obou stranách Boberského potoka"]'),
('cl-straz-pod-ralskem', 'Stráž pod Ralskem', 'Česká Lípa', 'Liberecký kraj', 3839, 'town', 50.7029, 14.8011, '["V dolech kolem města se do roku 1996 vytěžilo 15 000 tun uranu", "Rodákem je barokní houslista a skladatel Heinrich Biber (1644-1704)", "Na Horeckém rybníku jezdí vodní lyžařský vlek", "Zámek Vartenberk vyhořel v roce 1987", "Městské muzeum z roku 2020 sídlí v bývalé německé škole"]'),
('cl-kamenicky-senov', 'Kamenický Šenov', 'Česká Lípa', 'Liberecký kraj', 3811, 'town', 50.7737, 14.4730, '["Nedaleká Panská skála má čedičové sloupy, kterým se říká varhany", "Roku 1856 tu vznikla odborná sklářská škola, první svého druhu v Evropě", "Tradici zdejších křišťálových lustrů založil Josef Palme (1701-1747)", "Ve sklářském muzeu jsou ryté a broušené sklo i staré lustry", "K osobnostem města patří cestovatel a badatel v Africe Ignaz Pallme (1807-1877)"]'),
('cl-zakupy', 'Zákupy', 'Česká Lípa', 'Liberecký kraj', 2954, 'village', 50.6848, 14.6453, '["Na zámku měl v letech 1850 až 1874 letní sídlo bývalý císař Ferdinand V.", "Zákupské vévodství vzniklo pro Napoleona II., syna francouzského císaře Napoleona", "Zámek postavil v letech 1541 až 1552 Zdislav Berka, dnes je národní kulturní památkou", "Městem teče potok Svitavka a podél něj vede cyklotrasa", "Hudba a divadlo tu mají dlouhou tradici"]'),
('cl-ralsko', 'Ralsko', 'Česká Lípa', 'Liberecký kraj', 2220, 'village', 50.5856, 14.8042, '["Město vzniklo v bývalém vojenském prostoru, sovětská armáda tu byla v letech 1968 až 1991", "Na vrchu Ralsko stojí zřícenina gotického hradu", "Kuřívody založil jako královské město Přemysl Otakar II., tehdy se jmenovaly Svobodné Město", "U Hradčan je soustava chráněných rybníků, na Hradčanský rybník se jezdí za rekreací", "Pomníček u Kuřívod připomíná bitvu z prusko-rakouské války roku 1866"]'),
('cl-zandov', 'Žandov', 'Česká Lípa', 'Liberecký kraj', 1922, 'village', 50.7140, 14.3963, '["Kašnu na náměstí nechal původně postavit v roce 1536 Jakub z Maušvic", "Městský úřad sídlí v panském domě zvaném Koruna, nad vchodem je vévodský znak", "Sloup se svatým Šebestiánem připomíná morovou epidemii z roku 1740", "K osobnostem města patří barokní fagotista Antonín Möser (1693-1742)", "Kousek od města je přírodní památka Bobří soutěska"]'),
('cl-duba', 'Dubá', 'Česká Lípa', 'Liberecký kraj', 1672, 'village', 50.5404, 14.5403, '["Ve svahu ve městě je 54 historických sklípků z let 1839 až 1865", "Od 18. století se tu pěstoval chmel, ze šesti sušáren se dochovala jediná", "V autokempu Nedamov se v srpnu koná jazzový festival", "Empírová radnice na náměstí je z roku 1851", "Mokřady horní Liběchovky chrání mezinárodní Ramsarská úmluva"]'),
('cl-skalice-u-ceske-lipy', 'Skalice u České Lípy', 'Česká Lípa', 'Liberecký kraj', 1620, 'village', 50.7452, 14.5307, '["Pod Skalickým vrchem je asi 15 propojených podzemních sálů, kde žijí netopýři", "Od roku 2002 je u obce obora s jeleny a daňky", "Ve Svobodné Vsi roste na velké ploše bledule jarní", "V roce 1713 tu bylo šest obchodů se sklem", "Obcí vede naučná stezka kolem 11 chráněných památek"]'),
('cl-brniste', 'Brniště', 'Česká Lípa', 'Liberecký kraj', 1303, 'village', 50.7293, 14.7035, '["Kolem zdejších rybníků vede naučná Stezka hastrmanů", "Každý rok tu startuje a končí dálkový pochod Lužická sedmička", "V obci rostou dvě památné lípy, té starší je kolem 300 let", "V Lesním zátiší se konal hudební festival Brnišťský rozcestník", "Na východ od obce se zvedá vrch Tlustec, měří 592 metrů"]'),
('cl-struznice', 'Stružnice', 'Česká Lípa', 'Liberecký kraj', 1021, 'village', 50.6969, 14.4501, '["Na Ploučnici u mlýna se dvakrát do roka jezdí vodácké závody Stružnická peřej", "Stružnické rybníky jsou přírodní památka", "Místní fotbalisté hrají pod jménem Dynamo Stružnice", "Nad obcí je Stružnický kopec, měří 432 metrů", "První písemná zmínka o obci je z roku 1281"]'),
('cl-horni-libchava', 'Horní Libchava', 'Česká Lípa', 'Liberecký kraj', 872, 'hamlet', 50.7129, 14.4934, '["Na Viničném vrchu stával hrad Klinštejn, v roce 1889 na jeho místě postavili vyhlídkový pavilon", "V roce 1574 tu vznikl zámek a mlýn", "Zdejší městečko mívalo pivovar s vinopalnou, ovčín i cihelnu", "Kostel je zasvěcený svatému Jakubu Většímu", "Ves v podhradí nejspíš založil Záviš ze Stružnice"]'),
('cl-jestrebi', 'Jestřebí', 'Česká Lípa', 'Liberecký kraj', 839, 'hamlet', 50.6087, 14.5846, '["Nad obcí ční na pískovcové skále zřícenina hradu Jestřebí", "Většina cimbuří na hradní skále se zřítila v roce 2009", "Jestřebské slatiny jsou od roku 2012 národní přírodní památkou", "Kostel svatého Ondřeje vymaloval jezuitský malíř Josef Kramolín", "Ve 14. století se ves objevuje pod jménem Krušina"]'),
('cl-novy-oldrichov', 'Nový Oldřichov', 'Česká Lípa', 'Liberecký kraj', 816, 'hamlet', 50.7655, 14.4423, '["Hasičské muzeum má stovky exponátů, nejstarší je dřevěná stříkačka z roku 1764", "Muzeum založili místní hasiči v roce 1989", "Obec je ve výšce 370 až 550 metrů mezi Českým středohořím a Lužickými horami", "Údolím protéká potok Bystrá", "První písemná zmínka o Mistrovicích, dnešní části obce, je z roku 1412"]'),
('cl-kravare', 'Kravaře', 'Česká Lípa', 'Liberecký kraj', 783, 'hamlet', 50.6325, 14.3925, '["Vísecká rychta je největší roubené obytné stavení v Čechách", "V rychtě je výstava o lidovém bydlení a umění", "Kostel z roku 1650 dnes vlastní obec a konají se v něm kulturní akce", "Obcí protéká Bobří potok", "Už ve 12. století ves získal výměnou doksanský klášter"]'),
('cl-volfartice', 'Volfartice', 'Česká Lípa', 'Liberecký kraj', 738, 'hamlet', 50.7302, 14.4530, '["Zdejší tvrz ze 14. století zachránil po roce 1989 hudebník Bohumil Malotín a pořádal v ní koncerty", "Před opravou sloužila tvrz jako sklad obilí a hnoje", "V obci rostou dvě památné lípy, jedna přímo u tvrze", "Fara je zčásti roubená", "Kolem obce jsou kopce Radečský, Kamenec a Poustevna"]'),
('cl-horni-police', 'Horní Police', 'Česká Lípa', 'Liberecký kraj', 732, 'hamlet', 50.7042, 14.4041, '["V letech 1894 až 1946 tu firma Achilles vyráběla kola, motocykly a automobily", "Arciděkan Hockewanzel (1732-1808) byl pověstný jako šprýmař v kněžském rouchu", "Přes Ploučnici vede kamenný most z roku 1840 s pozlaceným Kristem, má ho i obecní znak", "Zámek ze 17. století opravila obec a část proměnila v galerii", "Kostel Navštívení Panny Marie je součástí poutního areálu"]'),
('cl-provodin', 'Provodín', 'Česká Lípa', 'Liberecký kraj', 721, 'hamlet', 50.6179, 14.6014, '["Místní písek putuje do skláren, zpracovává ho závod Provodínské písky", "Skála v přírodní památce Provodínské kameny se jmenuje Spící panna", "Vrch Puchavec býval jedním z nejznámějších nalezišť minerálů na Českolipsku", "Uprostřed obce stojí památkově chráněný zájezdní hostinec", "Roubený dům číslo 39 je z roku 1766"]'),
('cl-sloup-v-cechach', 'Sloup v Čechách', 'Česká Lípa', 'Liberecký kraj', 711, 'hamlet', 50.7390, 14.5889, '["Skalní hrad Sloup je ze 13. století a později v něm žili poustevníci", "Samuelovu jeskyni vyhloubil v roce 1718 poustevník Samuel Görner", "V lese za obcí je kamenné divadlo z roku 1921", "Sloupská lípa je stará asi 560 let a kmen má přes sedm metrů v obvodu", "Zámek postavili v letech 1730 až 1733 Kinští"]'),
('cl-svor', 'Svor', 'Česká Lípa', 'Liberecký kraj', 710, 'hamlet', 50.7919, 14.5969, '["K obci patří hora Klíč, vysoká 760 metrů a chráněná jako přírodní rezervace", "Svorskému rybníku se dřív říkalo Schillerův", "Kaple Nejsvětější Trojice byla původně srubová, postavili ji v roce 1745", "Ve středověku tu lidi živil hlavně les", "První písemná zmínka o obci je z roku 1395"]'),
('cl-zahradky', 'Zahrádky', 'Česká Lípa', 'Liberecký kraj', 705, 'hamlet', 50.6342, 14.5247, '["Valdštejnská alej na jih od obce je stará 300 let", "Voda z Novozámeckého rybníka odtéká průrvami, které jsou ze středověku", "Údolím Peklo vede naučná stezka a vysoko nad ním železniční most", "Zámek tu kolem roku 1550 postavila Kateřina z Vartenberka", "V zámeckém parku jsou staré a vzácné stromy a sochy"]'),
('cl-sosnova', 'Sosnová', 'Česká Lípa', 'Liberecký kraj', 692, 'hamlet', 50.6551, 14.5324, '["Na východním okraji obce je závodní okruh Autodrom Sosnová", "Nad údolím Peklo je kozí farma Nový Dvůr", "Peklo je národní přírodní památka", "Kamenný obelisk u požární nádrže připomíná zbořenou kapli svatého Antonína", "První písemná zmínka o obci je z roku 1554"]'),
('cl-kunratice-u-cvikova', 'Kunratice u Cvikova', 'Česká Lípa', 'Liberecký kraj', 640, 'hamlet', 50.7687, 14.6787, '["Na Skále smrti je vytesaný rytíř na koni a padající dívka", "Reliéf připomíná pověst o zlém rytíři Kunovi, vytesali ho dva místní na začátku 20. století", "Do roku 1973 sem jezdil vlak, z nádraží zbyla ruina", "Přes Svitavku vede kamenný most se sochou svatého Jana Nepomuckého", "K obci patří přírodní památka Dutý kámen"]'),
('cl-dubnice', 'Dubnice', 'Česká Lípa', 'Liberecký kraj', 640, 'hamlet', 50.7260, 14.8088, '["V pískovně u obce jsou pazourky a skandinávská žula, které sem dotlačil ledovec", "Na oltáři kostela je dřevěná Madona z 15. století", "Kostel Narození Panny Marie je z let 1699 až 1702", "Přírodní památka Stříbrník je čedičová kupa se sloupy", "Roubená fara je z 18. století"]'),
('cl-blizevedly', 'Blíževedly', 'Česká Lípa', 'Liberecký kraj', 631, 'hamlet', 50.6085, 14.3966, '["Zdejší nádraží vyhrálo v roce 2018 soutěž o nejkrásnější nádraží", "Tržní právo dostala ves v roce 1290 od pražského biskupa Tobiáše z Bechyně", "Sloup Nejsvětější Trojice z roku 1714 postavili po morové epidemii", "Bývalá kovárna na náměstí je kulturní památka", "K obci patří zřícenina hradu Hřídelík"]'),
('cl-okrouhla', 'Okrouhlá', 'Česká Lípa', 'Liberecký kraj', 580, 'hamlet', 50.7669, 14.5277, '["Zdejší malírna skla Karla Meltzera dodávala chrámová okna i císařskému dvoru", "Z roku 1893 je vzorkovna vitráží, šestiboká stavba z pískovce s lomenými okny", "Sochy na vzorkovně představovaly Umění, Vědu, Průmysl a Obchod", "Obec vznikla na začátku 16. století v údolí Skalického potoka"]'),
('cl-holany', 'Holany', 'Česká Lípa', 'Liberecký kraj', 566, 'hamlet', 50.6181, 14.4931, '["V létě se tu koná hudební festival Holanský pulec, dřív se jmenoval Holanský kapr", "Fotbalisté skončili v sezóně 2015/2016 druzí v krajské I. B třídě", "V kostele svaté Máří Magdalény je obraz od Karla Škréty", "V okolí jsou pozůstatky tvrze Jiljov a hradu Milčany", "Kravský rybník je součástí přírodní rezervace Jílovka"]'),
('cl-hamr-na-jezere', 'Hamr na Jezeře', 'Česká Lípa', 'Liberecký kraj', 471, 'hamlet', 50.7029, 14.8383, '["Obci se říká Riviéra severu a okolí je známé jako Cykloráj Podralsko", "Jméno připomíná hamr na železnou rudu, který tu stál už v roce 1322", "Na jih od obce jsou zříceniny hradu Děvín a skalního hrádku Stohánek", "Z obce vede devítikilometrový naučný okruh", "Vznikly tu i stezky pro in-line bruslaře"]'),
('cl-prysk', 'Prysk', 'Česká Lípa', 'Liberecký kraj', 461, 'hamlet', 50.7961, 14.4678, '["Zvonice stojí mimo kostel, na druhém konci hřbitova, a zvon je z roku 1651", "V Riedelově jeskyni nad obcí, která vznikla těžbou vápence, žijí netopýři", "Jméno obce je podle vody prýskající z pramene", "Tradičním řemeslem tu bylo sklářství", "Kostel svatého Petra a Pavla je z let 1718 až 1721"]'),
('cl-polevsko', 'Polevsko', 'Česká Lípa', 'Liberecký kraj', 439, 'hamlet', 50.7867, 14.5330, '["Sklárnu Klára tu otevřeli v roce 1907", "Stavbu kostela v letech 1716 až 1718 zaplatila sklářská rodina Kittelových", "Novogotickou hrobku nechal v roce 1898 postavit sklářský podnikatel Rudolf Handschke", "U zaniklého hostince Wachstein stojí pomník pedagoga Friedricha Ludwiga Jahna", "První písemná zmínka o obci je z roku 1461"]'),
('cl-pertoltice-pod-ralskem', 'Pertoltice pod Ralskem', 'Česká Lípa', 'Liberecký kraj', 436, 'hamlet', 50.6800, 14.7192, '["Sloup s Pannou Marií stojí u staré poutní cesty do Mimoně", "Soška ze sloupu je po autonehodě uschovaná na faře v Mimoni", "Kapli svatého Prokopa z let 1907 až 1908 se často říká kostel", "Vlaky z Liberce do České Lípy tu mají zastávku", "Domy se táhnou podél Panenského potoka"]'),
('cl-bezdez', 'Bezděz', 'Česká Lípa', 'Liberecký kraj', 350, 'hamlet', 50.5337, 14.7221, '["Hrad Bezděz založil ve 13. století král Přemysl Otakar II.", "V létě projde obcí na hrad 50 až 70 tisíc turistů", "Hradní kaple svatého Michaela patří k nejvýznamnějším raně gotickým stavbám v Česku", "Cestu k hradu lemují barokní kaple křížové cesty", "Vlak sem jezdí od roku 1867, nádraží je dva kilometry od vsi"]'),
('cl-okna', 'Okna', 'Česká Lípa', 'Liberecký kraj', 348, 'hamlet', 50.5276, 14.6711, '["U kostela roste památná moruše bílá", "V kostele je dodnes zvon z roku 1594", "Ve vsi stojí roubená stavení, usedlost číslo 16 je památkově chráněná", "Potok, který teče kolem, napájí rybníky u Doks", "Ve 14. století vesnici drželi páni z Bezdězu"]'),
('cl-marenice', 'Mařenice', 'Česká Lípa', 'Liberecký kraj', 327, 'hamlet', 50.8075, 14.6787, '["Na vrchu Kalvárie stojí kaple z roku 1681 a nad ní jsou reliéfy vytesané do skal", "Barokní kostel svaté Máří Magdaleny má dvě věže", "Nad Horní Světlou je Luž, nejvyšší hora Lužických hor", "Celá obec je v Chráněné krajinné oblasti Lužické hory", "S obcí je spojený novinář a spisovatel František R. Kraus"]'),
('cl-stvolinky', 'Stvolínky', 'Česká Lípa', 'Liberecký kraj', 325, 'hamlet', 50.6323, 14.4287, '["Skála Smrtka u Koňského rybníka má jméno podle figuríny, kterou z ní na jaře házeli do vody", "Na potoce Kolné je kaňon s menším vodopádem", "Zdejší zámek od roku 2011 opravuje obec", "Na začátku 20. století jezdily na zámek na léto děti z Litoměřic", "První písemná zmínka o obci je z roku 1197"]'),
('cl-noviny-pod-ralskem', 'Noviny pod Ralskem', 'Česká Lípa', 'Liberecký kraj', 312, 'hamlet', 50.6921, 14.7470, '["Turisté sem jezdí hlavně za Průrvou Ploučnice", "Kostel Nejsvětější Trojice je z roku 1786", "U panského dvora se dochovala sýpka o třech podlažích", "V obci stojí řada patrových roubených statků", "První písemná zmínka o obci je z roku 1504"]'),
('cl-svojkov', 'Svojkov', 'Česká Lípa', 'Liberecký kraj', 291, 'hamlet', 50.7195, 14.5991, '["Skalní hrad Svojkov měl tři patra", "V hostinci z roku 1833 se v roce 1874 tajně sešli předáci dělnických spolků", "Pověst vypráví o černém lovci, který dal dvěma ženám peníze za modlitbu", "Ve skále je vytesaná kaple Panny Marie", "Hostinec byl koncem 20. století ruina, dnes zase slouží"]'),
('cl-chlum', 'Chlum', 'Česká Lípa', 'Liberecký kraj', 279, 'hamlet', 50.5785, 14.5628, '["Kostel svatého Jiří vlastní obec a postupně ho opravuje", "Věž kostela přistavěli v roce 1863", "V obci jsou roubené usedlosti a kamenná brána", "Obec je pod Maršovickým vrchem", "První písemná zmínka o obci je z roku 1264"]'),
('cl-radvanec', 'Radvanec', 'Česká Lípa', 'Liberecký kraj', 276, 'hamlet', 50.7530, 14.5921, '["Ve skalách přímo v obci jsou vytesané reliéfy", "V létě se tu koná Antonínská pouť", "Velkému rybníku se ze sloupské strany říká Koupaliště Sloup", "U značené cesty z Cvikova do Nového Boru je skalní vyhlídka Jelení skok", "Rodák Antonín Hoffmann (1799-1889) byl rytec skla"]'),
('cl-tuhan', 'Tuhaň', 'Česká Lípa', 'Liberecký kraj', 261, 'hamlet', 50.5365, 14.4674, '["Zvonice z roku 1833 nestojí na kostele, ale vedle něj", "Kostel svatého Havla z roku 1711 zaplatil hrabě Arnošt Josef z Valdštejna", "Dochovalo se tu mnoho roubených stavení a barokních soch z 18. století", "První písemná zmínka o obci je z roku 1352"]'),
('cl-bohatice', 'Bohatice', 'Česká Lípa', 'Liberecký kraj', 247, 'hamlet', 50.6690, 14.6794, '["Bývalá rychta má hrázděné patro z let 1604 až 1605", "Rychta stála osm let prázdná bez oken a půlky střechy, zachránili ji noví majitelé", "Secesní vodojem pod Ptačím vrchem zásobuje Zákupy", "Na místním ranči chovají westernové koně", "Vedla tudy kupecká cesta z Prahy přes Žitavu k Baltu"]'),
('cl-kvitkov', 'Kvítkov', 'Česká Lípa', 'Liberecký kraj', 236, 'hamlet', 50.6550, 14.4868, '["Ve stráni nad obcí stojí socha svaté Barbory v rytířském brnění", "Zdejší páni se jmenovali Vlkové z Kvítkova", "Nad Robečským potokem stával hrad, který zanikl ještě ve 13. století", "Kostel svatého Jakuba Staršího má barokní vybavení", "První písemná zmínka o obci je z roku 1295"]'),
('cl-tachov', 'Tachov', 'Česká Lípa', 'Liberecký kraj', 221, 'hamlet', 50.5434, 14.6385, '["Uprostřed obce stojí bývalá roubená škola z roku 1787", "Vedle staré školy roste památná lípa", "Barokní kaple je z let 1793 až 1794", "První písemná zmínka o obci je v listině krále Jiřího z Poděbrad z roku 1460"]'),
('cl-velky-valtinov', 'Velký Valtinov', 'Česká Lípa', 'Liberecký kraj', 198, 'hamlet', 50.7435, 14.7354, '["Při opravě kostela v roce 1997 se našla vzácná malba iluzivního oltáře", "U kostela je hromadný hrob vojáků z bitvy u Hochkirchu z roku 1758", "Zámek po roce 1940 sloužil sousední sýrárně, v roce 1983 vyhořel", "Z tvrze Tlustec ze 14. století zbyla zřícenina", "Nedaleko je Selský vrch, měří 384 metrů"]'),
('cl-chotovice', 'Chotovice', 'Česká Lípa', 'Liberecký kraj', 186, 'hamlet', 50.7404, 14.5594, '["Do poloviny 20. století tu byly bahenní lázně", "V obci stojí mnoho roubených domů a domků", "Rodákem je hudební skladatel Philipp Maximilian Schmutzer (1821-1898)", "Rodák Franz Hantschel (1844-1940) byl lékař a vlastivědec", "První písemná zmínka o obci je z roku 1455"]'),
('cl-krompach', 'Krompach', 'Česká Lípa', 'Liberecký kraj', 179, 'hamlet', 50.8281, 14.7016, '["Od prosince 2011 se odtud dá autem přejet rovnou do německého Jonsdorfu", "Kostel z roku 1782 je zasvěcený Čtrnácti svatým pomocníkům", "Obecní znak z roku 2013 navrhla osmnáctiletá dívka", "V jedné z bývalých panských budov je škola a dětský domov", "První písemná zmínka o obci je z roku 1391"]'),
('cl-skalka-u-doks', 'Skalka u Doks', 'Česká Lípa', 'Liberecký kraj', 179, 'hamlet', 50.5636, 14.6197, '["O vsi psal už v roce 1348 v listině Karel IV.", "Kaplička svatého Aloise je z roku 1832", "U polní cesty za obcí stojí boží muka z roku 1839", "Nová Skalka pod vrchem Šedina je dnes jen rekreační osada"]'),
('cl-velenice', 'Velenice', 'Česká Lípa', 'Liberecký kraj', 175, 'hamlet', 50.7190, 14.6640, '["V jeskyni Pekelné doly u obce je motorkářská restaurace, kam se smí vjet na motorce", "Skalní kapli Boží hrob vytesal v letech 1710 až 1711 místní hospodář", "Pustý kostel je jeskyně s mnoha chodbami a dá se do ní volně vejít", "Od roku 1995 je ves památkovou zónou", "Pověst vypráví o černém lovci se smečkou psů, který obdaroval místního chalupníka"]'),
('cl-kozly', 'Kozly', 'Česká Lípa', 'Liberecký kraj', 151, 'hamlet', 50.6554, 14.4569, '["Na chalupě tu pobýval disident a politik Jiří Dienstbier", "V severní části obce roste památná lípa", "Přes kopec Kozel vede žlutá značka z České Lípy ke Koňskému rybníku", "Silnice, která ves přetíná, je hranicí Českého středohoří", "První písemná zmínka o obci je z roku 1371"]'),
('cl-slunecna', 'Slunečná', 'Česká Lípa', 'Liberecký kraj', 151, 'hamlet', 50.7358, 14.4826, '["Na začátku 20. století sem na letní byt jezdili hosté až z Drážďan a Berlína", "O letní hosty se tehdy staralo pět hostinců a pošta s telegrafem", "Z České Lípy sem vedla dvanáctikilometrová značená trasa", "Do roku 1949 se obec jmenovala Sonneberk", "Obec je ve výšce 360 až 460 metrů"]'),
('cl-zdirec', 'Ždírec', 'Česká Lípa', 'Liberecký kraj', 122, 'hamlet', 50.5155, 14.6244, '["Mezi domy vede chráněná čedičová dlažba ze 17. až 19. století", "Čtyři zdejší roubené domy jsou památkově chráněné", "Na návsi stojí kaple", "První písemná zmínka o obci je z roku 1352"]'),
('cl-vrchovany', 'Vrchovany', 'Česká Lípa', 'Liberecký kraj', 119, 'hamlet', 50.5532, 14.5712, '["Nad obcí je na Berkovském vrchu zřícenina hradu Berštejn", "Kapli svaté Barbory na skalnatém kopci nechala v roce 1744 postavit hraběnka ze Swéerts-Sporcku", "Kousek od obce pramení říčka Liběchovka", "Naproti obecnímu úřadu je jízdárna", "Kaple na návsi je z roku 1801"]'),
('cl-blatce', 'Blatce', 'Česká Lípa', 'Liberecký kraj', 115, 'hamlet', 50.5030, 14.6032, '["K obci patří Houska, ves pod stejnojmenným hradem", "Zdejší mokřady chrání mezinárodní Ramsarská úmluva", "V obci stojí řada roubených stavení", "Obecní úřad sídlí v bývalé škole z roku 1899", "První písemná zmínka o obci je z roku 1414"]'),
('cl-luka', 'Luka', 'Česká Lípa', 'Liberecký kraj', 98, 'hamlet', 50.5125, 14.6642, '["Ve vsi stojí památkově chráněné usedlosti", "Obec je na okraji chráněné krajiny Kokořínska a Máchova kraje", "Vlastní znak a vlajku má obec od roku 2012", "První písemná zmínka o obci je z roku 1348"]');

-- ═══ PŘÍJMENÍ (500) ═══
INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Česká Lípa', 'Novák', 390), ('Česká Lípa', 'Svoboda', 375), ('Česká Lípa', 'Novotný', 309), ('Česká Lípa', 'Černý', 282),
  ('Česká Lípa', 'Dvořák', 254), ('Česká Lípa', 'Procházka', 181), ('Česká Lípa', 'Kučera', 146), ('Česká Lípa', 'Horák', 132),
  ('Česká Lípa', 'Veselý', 129), ('Česká Lípa', 'Pokorný', 129), ('Česká Lípa', 'Jelínek', 127), ('Česká Lípa', 'Marek', 115),
  ('Česká Lípa', 'Kopecký', 114), ('Česká Lípa', 'Čermák', 114), ('Česká Lípa', 'Růžička', 114), ('Česká Lípa', 'Polák', 111),
  ('Česká Lípa', 'Urban', 110), ('Česká Lípa', 'Müller', 109), ('Česká Lípa', 'Král', 101), ('Česká Lípa', 'Kadlec', 100),
  ('Česká Lípa', 'Šťastný', 99), ('Česká Lípa', 'Němec', 97), ('Česká Lípa', 'Beneš', 97), ('Česká Lípa', 'Hájek', 91),
  ('Česká Lípa', 'Bárta', 84), ('Česká Lípa', 'Holub', 83), ('Česká Lípa', 'Bláha', 82), ('Česká Lípa', 'Krejčí', 82),
  ('Česká Lípa', 'Balog', 81), ('Česká Lípa', 'Doležal', 80), ('Česká Lípa', 'Zeman', 80), ('Česká Lípa', 'Šulc', 79),
  ('Česká Lípa', 'Matoušek', 79), ('Česká Lípa', 'Čech', 79), ('Česká Lípa', 'Fiala', 77), ('Česká Lípa', 'Slavík', 76),
  ('Česká Lípa', 'Hruška', 76), ('Česká Lípa', 'Kratochvíl', 75), ('Česká Lípa', 'Sedláček', 75), ('Česká Lípa', 'Brož', 74),
  ('Česká Lípa', 'Tichý', 74), ('Česká Lípa', 'Horáček', 73), ('Česká Lípa', 'Musil', 72), ('Česká Lípa', 'Moravec', 71),
  ('Česká Lípa', 'Zelenka', 71), ('Česká Lípa', 'Šimek', 71), ('Česká Lípa', 'Říha', 71), ('Česká Lípa', 'Žák', 70),
  ('Česká Lípa', 'Mareš', 70), ('Česká Lípa', 'Vaněk', 69), ('Česká Lípa', 'Malý', 68), ('Česká Lípa', 'Stehlík', 65),
  ('Česká Lípa', 'Kříž', 64), ('Česká Lípa', 'Vávra', 63), ('Česká Lípa', 'Kraus', 62), ('Česká Lípa', 'Janoušek', 61),
  ('Česká Lípa', 'Bartoš', 61), ('Česká Lípa', 'Tancoš', 60), ('Česká Lípa', 'Kořínek', 60), ('Česká Lípa', 'Kočí', 59),
  ('Česká Lípa', 'Beránek', 59), ('Česká Lípa', 'Štěpánek', 58), ('Česká Lípa', 'Pospíšil', 58), ('Česká Lípa', 'Švarc', 56),
  ('Česká Lípa', 'Stejskal', 56), ('Česká Lípa', 'Kozák', 55), ('Česká Lípa', 'Mašek', 54), ('Česká Lípa', 'Kubát', 54),
  ('Česká Lípa', 'Kašpar', 53), ('Česká Lípa', 'Kohout', 53), ('Česká Lípa', 'Hladík', 52), ('Česká Lípa', 'Soukup', 52),
  ('Česká Lípa', 'Macek', 52), ('Česká Lípa', 'Janda', 51), ('Česká Lípa', 'Adamec', 51), ('Česká Lípa', 'Jeřábek', 51),
  ('Česká Lípa', 'Havlíček', 51), ('Česká Lípa', 'Najman', 51), ('Česká Lípa', 'Valenta', 50), ('Česká Lípa', 'Benda', 50),
  ('Česká Lípa', 'Vítek', 50), ('Česká Lípa', 'Stránský', 50), ('Česká Lípa', 'Havlík', 49), ('Česká Lípa', 'Bílek', 49),
  ('Česká Lípa', 'Prokop', 49), ('Česká Lípa', 'Mach', 49), ('Česká Lípa', 'Fišer', 49), ('Česká Lípa', 'Ježek', 49),
  ('Česká Lípa', 'Březina', 48), ('Česká Lípa', 'Kolář', 48), ('Česká Lípa', 'Blažek', 48), ('Česká Lípa', 'Vrána', 48),
  ('Česká Lípa', 'Řehák', 47), ('Česká Lípa', 'Hrubý', 47), ('Česká Lípa', 'Šindelář', 47), ('Česká Lípa', 'Macháček', 47),
  ('Česká Lípa', 'Skála', 47), ('Česká Lípa', 'Souček', 46), ('Česká Lípa', 'Košťál', 46), ('Česká Lípa', 'Bureš', 46);

INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Česká Lípa', 'Kovář', 45), ('Česká Lípa', 'Švec', 45), ('Česká Lípa', 'Suchý', 45), ('Česká Lípa', 'Váňa', 45),
  ('Česká Lípa', 'Petr', 45), ('Česká Lípa', 'Staněk', 44), ('Česká Lípa', 'Kulhánek', 44), ('Česká Lípa', 'Erben', 44),
  ('Česká Lípa', 'Šimon', 44), ('Česká Lípa', 'Matys', 44), ('Česká Lípa', 'Pešek', 43), ('Česká Lípa', 'Vacek', 43),
  ('Česká Lípa', 'Sedlák', 42), ('Česká Lípa', 'Pavlíček', 42), ('Česká Lípa', 'Dostál', 42), ('Česká Lípa', 'Kouba', 42),
  ('Česká Lípa', 'Jirásek', 42), ('Česká Lípa', 'Čapek', 42), ('Česká Lípa', 'Jonáš', 42), ('Česká Lípa', 'Dlouhý', 41),
  ('Česká Lípa', 'Špaček', 41), ('Česká Lípa', 'Kováč', 41), ('Česká Lípa', 'Tesař', 41), ('Česká Lípa', 'Starý', 41),
  ('Česká Lípa', 'Sýkora', 41), ('Česká Lípa', 'Horváth', 41), ('Česká Lípa', 'Daniel', 40), ('Česká Lípa', 'Žiga', 40),
  ('Česká Lípa', 'Šíma', 40), ('Česká Lípa', 'Brabec', 40), ('Česká Lípa', 'Beran', 40), ('Česká Lípa', 'Jílek', 39),
  ('Česká Lípa', 'Baláž', 39), ('Česká Lípa', 'Hlaváček', 39), ('Česká Lípa', 'Nový', 39), ('Česká Lípa', 'Jindra', 39),
  ('Česká Lípa', 'Samek', 39), ('Česká Lípa', 'Volf', 39), ('Česká Lípa', 'Demeter', 39), ('Česká Lípa', 'Šedivý', 39),
  ('Česká Lípa', 'Jaroš', 38), ('Česká Lípa', 'Hendrych', 38), ('Česká Lípa', 'Neumann', 38), ('Česká Lípa', 'Tůma', 38),
  ('Česká Lípa', 'Vlček', 37), ('Česká Lípa', 'Málek', 37), ('Česká Lípa', 'Bareš', 37), ('Česká Lípa', 'Štěrba', 37),
  ('Česká Lípa', 'Herák', 37), ('Česká Lípa', 'Havel', 37), ('Česká Lípa', 'Tomek', 37), ('Česká Lípa', 'Kudrna', 37),
  ('Česká Lípa', 'Eichler', 37), ('Česká Lípa', 'Mrázek', 36), ('Česká Lípa', 'Tomášek', 36), ('Česká Lípa', 'Dušek', 36),
  ('Česká Lípa', 'Vlasák', 36), ('Česká Lípa', 'Martínek', 36), ('Česká Lípa', 'Seidl', 36), ('Česká Lípa', 'Hofman', 35),
  ('Česká Lípa', 'Komárek', 35), ('Česká Lípa', 'Vondráček', 35), ('Česká Lípa', 'Klíma', 35), ('Česká Lípa', 'Vrabec', 34),
  ('Česká Lípa', 'Šmíd', 34), ('Česká Lípa', 'Gregor', 34), ('Česká Lípa', 'Kroupa', 34), ('Česká Lípa', 'Janků', 34),
  ('Česká Lípa', 'Janeček', 34), ('Česká Lípa', 'Holeček', 34), ('Česká Lípa', 'Přibyl', 33), ('Česká Lípa', 'Hovorka', 33),
  ('Česká Lípa', 'Jantač', 33), ('Česká Lípa', 'Uhlíř', 33), ('Česká Lípa', 'Semerád', 32), ('Česká Lípa', 'Vaníček', 32),
  ('Česká Lípa', 'Gabriel', 32), ('Česká Lípa', 'Václavík', 32), ('Česká Lípa', 'Linhart', 32), ('Česká Lípa', 'Vlk', 31),
  ('Česká Lípa', 'Zajíc', 31), ('Česká Lípa', 'Hradecký', 31), ('Česká Lípa', 'Pelc', 31), ('Česká Lípa', 'Krejčík', 31),
  ('Česká Lípa', 'Heřmánek', 31), ('Česká Lípa', 'Červeňák', 31), ('Česká Lípa', 'Třešňák', 30), ('Česká Lípa', 'Javůrek', 30),
  ('Česká Lípa', 'Liška', 30), ('Česká Lípa', 'Pánek', 30), ('Česká Lípa', 'Konečný', 30), ('Česká Lípa', 'Jech', 30),
  ('Česká Lípa', 'Pavlík', 30), ('Česká Lípa', 'Mareček', 30), ('Česká Lípa', 'Kadleček', 30), ('Česká Lípa', 'Charvát', 30),
  ('Česká Lípa', 'Formánek', 30), ('Česká Lípa', 'Turko', 29), ('Česká Lípa', 'Koky', 29), ('Česká Lípa', 'Havelka', 29);

INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Česká Lípa', 'Hrdlička', 29), ('Česká Lípa', 'Šesták', 29), ('Česká Lípa', 'Fanta', 29), ('Česká Lípa', 'Řezáč', 29),
  ('Česká Lípa', 'Diviš', 29), ('Česká Lípa', 'Valeš', 29), ('Česká Lípa', 'Pícha', 28), ('Česká Lípa', 'Havránek', 28),
  ('Česká Lípa', 'Svatoň', 28), ('Česká Lípa', 'Kunc', 28), ('Česká Lípa', 'Pavlas', 28), ('Česká Lípa', 'Plaček', 28),
  ('Česká Lípa', 'Horvát', 28), ('Česká Lípa', 'Vošvrda', 27), ('Česká Lípa', 'Věchet', 27), ('Česká Lípa', 'Ryšavý', 27),
  ('Česká Lípa', 'Pilař', 27), ('Česká Lípa', 'Šimánek', 27), ('Česká Lípa', 'Šimůnek', 26), ('Česká Lípa', 'Kotek', 26),
  ('Česká Lípa', 'Holec', 26), ('Česká Lípa', 'Makula', 26), ('Česká Lípa', 'Houdek', 26), ('Česká Lípa', 'Eliáš', 26),
  ('Česká Lípa', 'Dolejší', 26), ('Česká Lípa', 'Cina', 26), ('Česká Lípa', 'Záruba', 26), ('Česká Lípa', 'Šlechta', 26),
  ('Česká Lípa', 'Šafránek', 26), ('Česká Lípa', 'Prchal', 26), ('Česká Lípa', 'Masopust', 26), ('Česká Lípa', 'Hlaváč', 26),
  ('Česká Lípa', 'Filipi', 26), ('Česká Lípa', 'Vorlíček', 26), ('Česká Lípa', 'Pýcha', 26), ('Česká Lípa', 'Plachý', 26),
  ('Česká Lípa', 'Džudža', 25), ('Česká Lípa', 'Dufek', 25), ('Česká Lípa', 'Junek', 25), ('Česká Lípa', 'Kalina', 25),
  ('Česká Lípa', 'Salač', 24), ('Česká Lípa', 'Ptáček', 24), ('Česká Lípa', 'Pavelka', 24), ('Česká Lípa', 'Němeček', 24),
  ('Česká Lípa', 'Líbal', 24), ('Česká Lípa', 'Kaňkovský', 24), ('Česká Lípa', 'Kaleja', 24), ('Česká Lípa', 'Jahoda', 24),
  ('Česká Lípa', 'Doubrava', 24), ('Česká Lípa', 'Vrba', 24), ('Česká Lípa', 'Vágner', 24), ('Česká Lípa', 'Šmejkal', 24),
  ('Česká Lípa', 'Strnad', 24), ('Česká Lípa', 'Kolomazník', 24), ('Česká Lípa', 'Minařík', 24), ('Česká Lípa', 'Kocourek', 24),
  ('Česká Lípa', 'Pech', 24), ('Česká Lípa', 'Louda', 24), ('Česká Lípa', 'Žižka', 23), ('Česká Lípa', 'Libich', 23),
  ('Česká Lípa', 'Kovařík', 23), ('Česká Lípa', 'Hašek', 23), ('Česká Lípa', 'Neuman', 23), ('Česká Lípa', 'Janovský', 23),
  ('Česká Lípa', 'Hanuš', 23), ('Česká Lípa', 'Brych', 23), ('Česká Lípa', 'Adam', 23), ('Česká Lípa', 'Zajíček', 23),
  ('Česká Lípa', 'Vondra', 23), ('Česká Lípa', 'Vácha', 23), ('Česká Lípa', 'Šveňha', 23), ('Česká Lípa', 'Rejzek', 23),
  ('Česká Lípa', 'Lorenc', 23), ('Česká Lípa', 'Kysela', 23), ('Česká Lípa', 'Kubelka', 23), ('Česká Lípa', 'Klimeš', 23),
  ('Česká Lípa', 'Janouch', 23), ('Česká Lípa', 'Lebruška', 23), ('Česká Lípa', 'Červený', 22), ('Česká Lípa', 'Štefan', 22),
  ('Česká Lípa', 'Škoda', 22), ('Česká Lípa', 'Šafařík', 22), ('Česká Lípa', 'Straka', 22), ('Česká Lípa', 'Řeháček', 22),
  ('Česká Lípa', 'Pohlodko', 22), ('Česká Lípa', 'Medek', 22), ('Česká Lípa', 'Kuchař', 22), ('Česká Lípa', 'Jedlička', 22),
  ('Česká Lípa', 'Zikmund', 22), ('Česká Lípa', 'Zahrádka', 22), ('Česká Lípa', 'Vít', 22), ('Česká Lípa', 'Fedák', 21),
  ('Česká Lípa', 'Barták', 21), ('Česká Lípa', 'Nerad', 21), ('Česká Lípa', 'Mikeš', 21), ('Česká Lípa', 'Peterka', 21),
  ('Česká Lípa', 'Moc', 21), ('Česká Lípa', 'Lukeš', 21), ('Česká Lípa', 'Koubek', 21), ('Česká Lípa', 'Jerie', 21);

INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Česká Lípa', 'Jano', 21), ('Česká Lípa', 'Hudec', 21), ('Česká Lípa', 'Hloušek', 21), ('Česká Lípa', 'Zach', 21),
  ('Česká Lípa', 'Šimčík', 21), ('Česká Lípa', 'Sobotka', 21), ('Česká Lípa', 'Rác', 21), ('Česká Lípa', 'Tuček', 21),
  ('Česká Lípa', 'Strejček', 21), ('Česká Lípa', 'Husák', 21), ('Česká Lípa', 'Horník', 21), ('Česká Lípa', 'Zajkr', 20),
  ('Česká Lípa', 'Tulej', 20), ('Česká Lípa', 'Socha', 20), ('Česká Lípa', 'Sláma', 20), ('Česká Lípa', 'Holý', 20),
  ('Česká Lípa', 'Hladký', 20), ('Česká Lípa', 'Hanzlík', 20), ('Česká Lípa', 'Filip', 20), ('Česká Lípa', 'Bartoň', 20),
  ('Česká Lípa', 'Rada', 20), ('Česká Lípa', 'Pražák', 20), ('Česká Lípa', 'Myška', 20), ('Česká Lípa', 'Moudrý', 20),
  ('Česká Lípa', 'Mařík', 20), ('Česká Lípa', 'Lebeda', 20), ('Česká Lípa', 'Kubíček', 20), ('Česká Lípa', 'Kasal', 20),
  ('Česká Lípa', 'Třísko', 20), ('Česká Lípa', 'Kozel', 19), ('Česká Lípa', 'Kica', 19), ('Česká Lípa', 'Jánský', 19),
  ('Česká Lípa', 'Jakeš', 19), ('Česká Lípa', 'Houžvička', 19), ('Česká Lípa', 'Dalecký', 19), ('Česká Lípa', 'Cibulka', 19),
  ('Česká Lípa', 'Bučko', 19), ('Česká Lípa', 'Ruda', 19), ('Česká Lípa', 'Rak', 19), ('Česká Lípa', 'Navrátil', 19),
  ('Česká Lípa', 'Michálek', 19), ('Česká Lípa', 'Matouš', 19), ('Česká Lípa', 'Matějka', 19), ('Česká Lípa', 'Matějíček', 19),
  ('Česká Lípa', 'Landa', 19), ('Česká Lípa', 'Lacko', 19), ('Česká Lípa', 'Zoubek', 19), ('Česká Lípa', 'Vlkavec', 19),
  ('Česká Lípa', 'Verner', 19), ('Česká Lípa', 'Syrový', 19), ('Česká Lípa', 'Murga', 18), ('Česká Lípa', 'Mráz', 18),
  ('Česká Lípa', 'Lupoměský', 18), ('Česká Lípa', 'Kadeřábek', 18), ('Česká Lípa', 'Jandík', 18), ('Česká Lípa', 'Chaloupka', 18),
  ('Česká Lípa', 'Hrdý', 18), ('Česká Lípa', 'Trnka', 18), ('Česká Lípa', 'Šubrt', 18), ('Česká Lípa', 'Suchánek', 18),
  ('Česká Lípa', 'Stupka', 18), ('Česká Lípa', 'Slovák', 18), ('Česká Lípa', 'Slezák', 18), ('Česká Lípa', 'Pollák', 18),
  ('Česká Lípa', 'Peřina', 18), ('Česká Lípa', 'Peluňka', 18), ('Česká Lípa', 'Dirda', 18), ('Česká Lípa', 'Brožek', 18),
  ('Česká Lípa', 'Čížek', 17), ('Česká Lípa', 'Červinka', 17), ('Česká Lípa', 'Bittman', 17), ('Česká Lípa', 'Bednář', 17),
  ('Česká Lípa', 'Bartůněk', 17), ('Česká Lípa', 'Bandy', 17), ('Česká Lípa', 'Lukášek', 17), ('Česká Lípa', 'Kubeš', 17),
  ('Česká Lípa', 'Krupička', 17), ('Česká Lípa', 'Karel', 17), ('Česká Lípa', 'Holas', 17), ('Česká Lípa', 'Hejda', 17),
  ('Česká Lípa', 'Harang', 17), ('Česká Lípa', 'Duda', 17), ('Česká Lípa', 'Tokár', 17), ('Česká Lípa', 'Skalický', 17),
  ('Česká Lípa', 'Pittner', 17), ('Česká Lípa', 'Havlas', 17), ('Česká Lípa', 'Čonka', 16), ('Česká Lípa', 'Červenka', 16),
  ('Česká Lípa', 'Blecha', 16), ('Česká Lípa', 'Antoš', 16), ('Česká Lípa', 'Sládek', 16), ('Česká Lípa', 'Řezníček', 16),
  ('Česká Lípa', 'Rampouch', 16), ('Česká Lípa', 'Pažout', 16), ('Česká Lípa', 'Nosek', 16), ('Česká Lípa', 'Vodička', 16),
  ('Česká Lípa', 'Turek', 16), ('Česká Lípa', 'Truhlář', 16), ('Česká Lípa', 'Šrámek', 16), ('Česká Lípa', 'Knap', 16);

INSERT OR IGNORE INTO district_surnames (district, surname, frequency) VALUES
  ('Česká Lípa', 'Kaiser', 16), ('Česká Lípa', 'Jirsa', 16), ('Česká Lípa', 'Grundza', 16), ('Česká Lípa', 'Dušánek', 16),
  ('Česká Lípa', 'Dunka', 16), ('Česká Lípa', 'Dobrovolný', 16), ('Česká Lípa', 'David', 16), ('Česká Lípa', 'Nešpor', 16),
  ('Česká Lípa', 'Nedvěd', 16), ('Česká Lípa', 'Mužík', 16), ('Česká Lípa', 'Kühn', 16), ('Česká Lípa', 'Kubišta', 16),
  ('Česká Lípa', 'Křížek', 16), ('Česká Lípa', 'Kracík', 16), ('Česká Lípa', 'Kopřiva', 16), ('Česká Lípa', 'Zelinka', 15),
  ('Česká Lípa', 'Volejník', 15), ('Česká Lípa', 'Válek', 15), ('Česká Lípa', 'Ulrych', 15), ('Česká Lípa', 'Titěra', 15),
  ('Česká Lípa', 'Švejda', 15), ('Česká Lípa', 'Šváb', 15), ('Česká Lípa', 'Šámal', 15), ('Česká Lípa', 'Sztojka', 15),
  ('Česká Lípa', 'Svatoš', 15), ('Česká Lípa', 'Svačina', 15), ('Česká Lípa', 'Sova', 15), ('Česká Lípa', 'Sommer', 15),
  ('Česká Lípa', 'Sochor', 15), ('Česká Lípa', 'Slavíček', 15), ('Česká Lípa', 'Rákosník', 15), ('Česká Lípa', 'Puška', 15),
  ('Česká Lípa', 'Prokeš', 15), ('Česká Lípa', 'Poláček', 15), ('Česká Lípa', 'Pekárek', 15), ('Česká Lípa', 'Bendig', 15),
  ('Česká Lípa', 'Pátek', 15), ('Česká Lípa', 'Pajkrt', 15), ('Česká Lípa', 'Myšička', 15), ('Česká Lípa', 'Miler', 15),
  ('Česká Lípa', 'Kvapil', 15), ('Česká Lípa', 'Kupec', 15), ('Česká Lípa', 'Kubín', 15), ('Česká Lípa', 'Kubec', 15),
  ('Česká Lípa', 'Koutný', 15), ('Česká Lípa', 'Kapoun', 15), ('Česká Lípa', 'Hudeček', 15), ('Česká Lípa', 'Horčík', 15),
  ('Česká Lípa', 'Glaser', 15), ('Česká Lípa', 'Falta', 15), ('Česká Lípa', 'Douša', 15), ('Česká Lípa', 'Böhm', 15),
  ('Česká Lípa', 'Sviták', 15), ('Česká Lípa', 'Hořejší', 15), ('Česká Lípa', 'Horčička', 15), ('Česká Lípa', 'Boháč', 15),
  ('Česká Lípa', 'Lukáš', 14), ('Česká Lípa', 'Kroutil', 14), ('Česká Lípa', 'Knespl', 14), ('Česká Lípa', 'Jelen', 14),
  ('Česká Lípa', 'Jandl', 14), ('Česká Lípa', 'Houska', 14), ('Česká Lípa', 'Holan', 14), ('Česká Lípa', 'Hofmann', 14),
  ('Česká Lípa', 'Hlavnička', 14), ('Česká Lípa', 'Hampejs', 14), ('Česká Lípa', 'Efler', 14), ('Česká Lípa', 'Doleček', 14),
  ('Česká Lípa', 'Dohnal', 14), ('Česká Lípa', 'Buriánek', 14), ('Česká Lípa', 'Bříza', 14), ('Česká Lípa', 'Brůžek', 14),
  ('Česká Lípa', 'Bobek', 14), ('Česká Lípa', 'Adámek', 14), ('Česká Lípa', 'Wagner', 14), ('Česká Lípa', 'Vlach', 14),
  ('Česká Lípa', 'Vítů', 14), ('Česká Lípa', 'Ulman', 14), ('Česká Lípa', 'Štoček', 14), ('Česká Lípa', 'Šlambor', 14),
  ('Česká Lípa', 'Šimák', 14), ('Česká Lípa', 'Synek', 14), ('Česká Lípa', 'Stárek', 14), ('Česká Lípa', 'Smetana', 14),
  ('Česká Lípa', 'Schneider', 14), ('Česká Lípa', 'Povolný', 14), ('Česká Lípa', 'Pinc', 14), ('Česká Lípa', 'Pařík', 14),
  ('Česká Lípa', 'Oliva', 14), ('Česká Lípa', 'Nováček', 14), ('Česká Lípa', 'Nepraš', 14), ('Česká Lípa', 'Moučka', 14),
  ('Česká Lípa', 'Ziml', 14), ('Česká Lípa', 'Petrus', 14), ('Česká Lípa', 'Koten', 14), ('Česká Lípa', 'Gorol', 14),
  ('Česká Lípa', 'Fojt', 14), ('Česká Lípa', 'Smolík', 13), ('Česká Lípa', 'Skokan', 13), ('Česká Lípa', 'Severa', 13);

-- ═══ SPONZOŘI (30; prvních 15 na úrovni hlavního sponzora, monthly_max 6400–9000) ═══
-- Fehrer Bohemia s.r.o., Česká Lípa (sedačky do aut)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Fehrer', 'industry', 5500, 9000, 700, 1250
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Fehrer');

-- LASVIT s.r.o. (sklo a svítidla, výroba v Novém Boru)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Lasvit', 'industry', 5200, 8500, 650, 1150
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Lasvit');

-- Pivovar Cvikov
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Pivovar Cvikov', 'brewery', 5200, 8500, 650, 1150
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Pivovar Cvikov');

-- Festool s.r.o., Česká Lípa (elektrické nářadí)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Festool', 'industry', 5000, 8200, 650, 1150
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Festool');

-- Clarios Česká Lípa spol. s r.o. (autobaterie)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Clarios', 'electro', 5000, 8200, 650, 1150
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Clarios');

-- CRYSTALEX CZ, s.r.o. (sklárna v Novém Boru)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Crystalex', 'industry', 4800, 7800, 600, 1100
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Crystalex');

-- ALSTOM (bývalá vagónka v České Lípě)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Alstom', 'industry', 4800, 7800, 600, 1100
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Alstom');

-- PRECIOSA LIGHTING, a.s., Kamenický Šenov (lustry)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Preciosa', 'industry', 4800, 7800, 600, 1100
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Preciosa');

-- DIAMO, státní podnik, Stráž pod Ralskem
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Diamo', 'company', 4800, 7800, 600, 1100
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Diamo');

-- Festo Production s.r.o., Česká Lípa
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Festo', 'industry', 4500, 7400, 600, 1050
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Festo');

-- EGERMANN, s.r.o. (sklárna v Novém Boru)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Egermann', 'industry', 4500, 7200, 600, 1050
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Egermann');

-- MITOP, akciová společnost, Mimoň (plsti a textilie)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Mitop', 'industry', 4500, 7200, 600, 1050
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Mitop');

-- AJETO spol. s r.o. Czech Glass Craft, Cvikov
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Ajeto', 'industry', 4400, 7000, 550, 1000
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Ajeto');

-- INTEDOOR spol. s r.o., Cvikov (nábytek)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Intedoor', 'woodwork', 4200, 6600, 550, 1000
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Intedoor');

-- Docter Optics s.r.o., Česká Lípa (optika)
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Docter', 'electro', 4000, 6400, 550, 1000
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Docter');

-- Auto Dorda plus s.r.o., Česká Lípa
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Dorda', 'car_dealer', 3500, 5600, 450, 850
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Dorda');

-- Pivovar 66 s.r.o., Sosnová
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Pivovar 66', 'brewery', 3400, 5400, 450, 850
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Pivovar 66');

-- Regata Máchovo jezero, a.s., Doksy
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Regata', 'hospitality', 3400, 5400, 450, 850
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Regata');

-- Stavebniny Jurčik s.r.o., Doksy
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Jurčik', 'construction', 3300, 5200, 450, 800
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Jurčik');

-- Pila Brniště s.r.o.
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Pila Brniště', 'woodwork', 3200, 5000, 400, 800
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Pila Brniště');

-- Městské lesy Doksy, s.r.o.
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Lesy Doksy', 'woodwork', 3200, 5000, 400, 800
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Lesy Doksy');

-- Novotný glass s.r.o., Nový Bor
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Novotný Glass', 'industry', 3000, 4800, 400, 750
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Novotný Glass');

-- sklárna Jílek, Kamenický Šenov
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Jílek', 'industry', 3000, 4800, 400, 750
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Jílek');

-- Václav Havlík, Česká Lípa
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Havlík', 'services', 2800, 4400, 350, 700
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Havlík');

-- Restaurace U Bobana, Česká Lípa
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'U Bobana', 'restaurant', 2600, 4200, 350, 650
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'U Bobana');

-- Restaurace Stará Lípa, Česká Lípa
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Stará Lípa', 'restaurant', 2600, 4200, 350, 650
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Stará Lípa');

-- Restaurace Pod Habsteinem, Jestřebí
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Pod Habsteinem', 'restaurant', 2500, 4000, 350, 650
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Pod Habsteinem');

-- Pivnice Sokolovna, Nový Bor
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Sokolovna', 'pub', 2400, 3800, 300, 600
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Sokolovna');

-- Hostinec U Zlaté lípy, Noviny pod Ralskem
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'U Zlaté lípy', 'pub', 2400, 3800, 300, 600
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'U Zlaté lípy');

-- Hospoda Pohoda, Pertoltice pod Ralskem
INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max)
SELECT 'Česká Lípa', 'Pohoda', 'pub', 2400, 3800, 300, 600
WHERE NOT EXISTS (SELECT 1 FROM district_sponsors WHERE district = 'Česká Lípa' AND name = 'Pohoda');
