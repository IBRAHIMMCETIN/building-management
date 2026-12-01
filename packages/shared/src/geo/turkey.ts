/**
 * Turkiye'nin 81 ili ve 973 ilcesi (Adim 6 UX: il / ilce secici).
 *
 * Kaynak: PTT posta kodu listesinden uretilen `turkey-neighbourhoods@4.0.3` verisi (MIT), bir kez donusturuldu;
 * calisma zamaninda paket bagimliligi yoktur. Ilce adlari resmi yazimdadir (buyuksehir olmayan illerde "Merkez").
 * Yeni ilce kurulursa bu listeye eklenir; adlar degisirse eski sitelerin kayitli adresi bozulmaz (serbest metin).
 */

/** [plaka kodu, il, ilceler ('|' ile ayrilmis)] */
const RAW: readonly (readonly [string, string, string])[] = [
  ['01', 'Adana', 'Aladağ|Ceyhan|Çukurova|Feke|İmamoğlu|Karaisalı|Karataş|Kozan|Pozantı|Saimbeyli|Sarıçam|Seyhan|Tufanbeyli|Yumurtalık|Yüreğir'],
  ['02', 'Adıyaman', 'Besni|Çelikhan|Gerger|Gölbaşı|Kahta|Merkez|Samsat|Sincik|Tut'],
  ['03', 'Afyonkarahisar', 'Başmakçı|Bayat|Bolvadin|Çay|Çobanlar|Dazkırı|Dinar|Emirdağ|Evciler|Hocalar|İhsaniye|İscehisar|Kızılören|Merkez|Sandıklı|Sinanpaşa|Sultandağı|Şuhut'],
  ['04', 'Ağrı', 'Diyadin|Doğubayazıt|Eleşkirt|Hamur|Merkez|Patnos|Taşlıçay|Tutak'],
  ['68', 'Aksaray', 'Ağaçören|Eskil|Gülağaç|Güzelyurt|Merkez|Ortaköy|Sarıyahşi|Sultanhanı'],
  ['05', 'Amasya', 'Göynücek|Gümüşhacıköy|Hamamözü|Merkez|Merzifon|Suluova|Taşova'],
  ['06', 'Ankara', 'Akyurt|Altındağ|Ayaş|Bala|Beypazarı|Çamlıdere|Çankaya|Çubuk|Elmadağ|Etimesgut|Evren|Gölbaşı|Güdül|Haymana|Kahramankazan|Kalecik|Keçiören|Kızılcahamam|Mamak|Nallıhan|Polatlı|Pursaklar|Sincan|Şereflikoçhisar|Yenimahalle'],
  ['07', 'Antalya', 'Akseki|Aksu|Alanya|Demre|Döşemealtı|Elmalı|Finike|Gazipaşa|Gündoğmuş|İbradı|Kaş|Kemer|Kepez|Konyaaltı|Korkuteli|Kumluca|Manavgat|Muratpaşa|Serik'],
  ['75', 'Ardahan', 'Çıldır|Damal|Göle|Hanak|Merkez|Posof'],
  ['08', 'Artvin', 'Ardanuç|Arhavi|Borçka|Hopa|Kemalpaşa|Merkez|Murgul|Şavşat|Yusufeli'],
  ['09', 'Aydın', 'Bozdoğan|Buharkent|Çine|Didim|Efeler|Germencik|İncirliova|Karacasu|Karpuzlu|Koçarlı|Köşk|Kuşadası|Kuyucak|Nazilli|Söke|Sultanhisar|Yenipazar'],
  ['10', 'Balıkesir', 'Altıeylül|Ayvalık|Balya|Bandırma|Bigadiç|Burhaniye|Dursunbey|Edremit|Erdek|Gömeç|Gönen|Havran|İvrindi|Karesi|Kepsut|Manyas|Marmara|Savaştepe|Sındırgı|Susurluk'],
  ['74', 'Bartın', 'Amasra|Kurucaşile|Merkez|Ulus'],
  ['72', 'Batman', 'Beşiri|Gercüş|Hasankeyf|Kozluk|Merkez|Sason'],
  ['69', 'Bayburt', 'Aydıntepe|Demirözü|Merkez'],
  ['11', 'Bilecik', 'Bozüyük|Gölpazarı|İnhisar|Merkez|Osmaneli|Pazaryeri|Söğüt|Yenipazar'],
  ['12', 'Bingöl', 'Adaklı|Genç|Karlıova|Kiğı|Merkez|Solhan|Yayladere|Yedisu'],
  ['13', 'Bitlis', 'Adilcevaz|Ahlat|Güroymak|Hizan|Merkez|Mutki|Tatvan'],
  ['14', 'Bolu', 'Dörtdivan|Gerede|Göynük|Kıbrıscık|Mengen|Merkez|Mudurnu|Seben|Yeniçağa'],
  ['15', 'Burdur', 'Ağlasun|Altınyayla|Bucak|Çavdır|Çeltikçi|Gölhisar|Karamanlı|Kemer|Merkez|Tefenni|Yeşilova'],
  ['16', 'Bursa', 'Büyükorhan|Gemlik|Gürsu|Harmancık|İnegöl|İznik|Karacabey|Keles|Kestel|Mudanya|Mustafakemalpaşa|Nilüfer|Orhaneli|Orhangazi|Osmangazi|Yenişehir|Yıldırım'],
  ['17', 'Çanakkale', 'Ayvacık|Bayramiç|Biga|Bozcaada|Çan|Eceabat|Ezine|Gelibolu|Gökçeada|Lapseki|Merkez|Yenice'],
  ['18', 'Çankırı', 'Atkaracalar|Bayramören|Çerkeş|Eldivan|Ilgaz|Kızılırmak|Korgun|Kurşunlu|Merkez|Orta|Şabanözü|Yapraklı'],
  ['19', 'Çorum', 'Alaca|Bayat|Boğazkale|Dodurga|İskilip|Kargı|Laçin|Mecitözü|Merkez|Oğuzlar|Ortaköy|Osmancık|Sungurlu|Uğurludağ'],
  ['20', 'Denizli', 'Acıpayam|Babadağ|Baklan|Bekilli|Beyağaç|Bozkurt|Buldan|Çal|Çameli|Çardak|Çivril|Güney|Honaz|Kale|Merkezefendi|Pamukkale|Sarayköy|Serinhisar|Tavas'],
  ['21', 'Diyarbakır', 'Bağlar|Bismil|Çermik|Çınar|Çüngüş|Dicle|Eğil|Ergani|Hani|Hazro|Kayapınar|Kocaköy|Kulp|Lice|Silvan|Sur|Yenişehir'],
  ['81', 'Düzce', 'Akçakoca|Cumayeri|Çilimli|Gölyaka|Gümüşova|Kaynaşlı|Merkez|Yığılca'],
  ['22', 'Edirne', 'Enez|Havsa|İpsala|Keşan|Lalapaşa|Meriç|Merkez|Süloğlu|Uzunköprü'],
  ['23', 'Elazığ', 'Ağın|Alacakaya|Arıcak|Baskil|Karakoçan|Keban|Kovancılar|Maden|Merkez|Palu|Sivrice'],
  ['24', 'Erzincan', 'Çayırlı|İliç|Kemah|Kemaliye|Merkez|Otlukbeli|Refahiye|Tercan|Üzümlü'],
  ['25', 'Erzurum', 'Aşkale|Aziziye|Çat|Hınıs|Horasan|İspir|Karaçoban|Karayazı|Köprüköy|Narman|Oltu|Olur|Palandöken|Pasinler|Pazaryolu|Şenkaya|Tekman|Tortum|Uzundere|Yakutiye'],
  ['26', 'Eskişehir', 'Alpu|Beylikova|Çifteler|Günyüzü|Han|İnönü|Mahmudiye|Mihalgazi|Mihalıççık|Odunpazarı|Sarıcakaya|Seyitgazi|Sivrihisar|Tepebaşı'],
  ['27', 'Gaziantep', 'Araban|İslahiye|Karkamış|Nizip|Nurdağı|Oğuzeli|Şahinbey|Şehitkamil|Yavuzeli'],
  ['28', 'Giresun', 'Alucra|Bulancak|Çamoluk|Çanakçı|Dereli|Doğankent|Espiye|Eynesil|Görele|Güce|Keşap|Merkez|Piraziz|Şebinkarahisar|Tirebolu|Yağlıdere'],
  ['29', 'Gümüşhane', 'Kelkit|Köse|Kürtün|Merkez|Şiran|Torul'],
  ['30', 'Hakkari', 'Çukurca|Derecik|Merkez|Şemdinli|Yüksekova'],
  ['31', 'Hatay', 'Altınözü|Antakya|Arsuz|Belen|Defne|Dörtyol|Erzin|Hassa|İskenderun|Kırıkhan|Kumlu|Payas|Reyhanlı|Samandağ|Yayladağı'],
  ['76', 'Iğdır', 'Aralık|Karakoyunlu|Merkez|Tuzluca'],
  ['32', 'Isparta', 'Aksu|Atabey|Eğirdir|Gelendost|Gönen|Keçiborlu|Merkez|Senirkent|Sütçüler|Şarkikaraağaç|Uluborlu|Yalvaç|Yenişarbademli'],
  ['34', 'İstanbul', 'Adalar|Arnavutköy|Ataşehir|Avcılar|Bağcılar|Bahçelievler|Bakırköy|Başakşehir|Bayrampaşa|Beşiktaş|Beykoz|Beylikdüzü|Beyoğlu|Büyükçekmece|Çatalca|Çekmeköy|Esenler|Esenyurt|Eyüpsultan|Fatih|Gaziosmanpaşa|Güngören|Kadıköy|Kağıthane|Kartal|Küçükçekmece|Maltepe|Pendik|Sancaktepe|Sarıyer|Silivri|Sultanbeyli|Sultangazi|Şile|Şişli|Tuzla|Ümraniye|Üsküdar|Zeytinburnu'],
  ['35', 'İzmir', 'Aliağa|Balçova|Bayındır|Bayraklı|Bergama|Beydağ|Bornova|Buca|Çeşme|Çiğli|Dikili|Foça|Gaziemir|Güzelbahçe|Karabağlar|Karaburun|Karşıyaka|Kemalpaşa|Kınık|Kiraz|Konak|Menderes|Menemen|Narlıdere|Ödemiş|Seferihisar|Selçuk|Tire|Torbalı|Urla'],
  ['46', 'Kahramanmaraş', 'Afşin|Andırın|Çağlayancerit|Dulkadiroğlu|Ekinözü|Elbistan|Göksun|Nurhak|Onikişubat|Pazarcık|Türkoğlu'],
  ['78', 'Karabük', 'Eflani|Eskipazar|Merkez|Ovacık|Safranbolu|Yenice'],
  ['70', 'Karaman', 'Ayrancı|Başyayla|Ermenek|Kazımkarabekir|Merkez|Sarıveliler'],
  ['36', 'Kars', 'Akyaka|Arpaçay|Digor|Kağızman|Merkez|Sarıkamış|Selim|Susuz'],
  ['37', 'Kastamonu', 'Abana|Ağlı|Araç|Azdavay|Bozkurt|Cide|Çatalzeytin|Daday|Devrekani|Doğanyurt|Hanönü|İhsangazi|İnebolu|Küre|Merkez|Pınarbaşı|Seydiler|Şenpazar|Taşköprü|Tosya'],
  ['38', 'Kayseri', 'Akkışla|Bünyan|Develi|Felahiye|Hacılar|İncesu|Kocasinan|Melikgazi|Özvatan|Pınarbaşı|Sarıoğlan|Sarız|Talas|Tomarza|Yahyalı|Yeşilhisar'],
  ['71', 'Kırıkkale', 'Bahşılı|Balışeyh|Çelebi|Delice|Karakeçili|Keskin|Merkez|Sulakyurt|Yahşihan'],
  ['39', 'Kırklareli', 'Babaeski|Demirköy|Kofçaz|Lüleburgaz|Merkez|Pehlivanköy|Pınarhisar|Vize'],
  ['40', 'Kırşehir', 'Akçakent|Akpınar|Boztepe|Çiçekdağı|Kaman|Merkez|Mucur'],
  ['79', 'Kilis', 'Elbeyli|Merkez|Musabeyli|Polateli'],
  ['41', 'Kocaeli', 'Başiskele|Çayırova|Darıca|Derince|Dilovası|Gebze|Gölcük|İzmit|Kandıra|Karamürsel|Kartepe|Körfez'],
  ['42', 'Konya', 'Ahırlı|Akören|Akşehir|Altınekin|Beyşehir|Bozkır|Cihanbeyli|Çeltik|Çumra|Derbent|Derebucak|Doğanhisar|Emirgazi|Ereğli|Güneysınır|Hadim|Halkapınar|Hüyük|Ilgın|Kadınhanı|Karapınar|Karatay|Kulu|Meram|Sarayönü|Selçuklu|Seydişehir|Taşkent|Tuzlukçu|Yalıhüyük|Yunak'],
  ['43', 'Kütahya', 'Altıntaş|Aslanapa|Çavdarhisar|Domaniç|Dumlupınar|Emet|Gediz|Hisarcık|Merkez|Pazarlar|Simav|Şaphane|Tavşanlı'],
  ['44', 'Malatya', 'Akçadağ|Arapgir|Arguvan|Battalgazi|Darende|Doğanşehir|Doğanyol|Hekimhan|Kale|Kuluncak|Pütürge|Yazıhan|Yeşilyurt'],
  ['45', 'Manisa', 'Ahmetli|Akhisar|Alaşehir|Demirci|Gölmarmara|Gördes|Kırkağaç|Köprübaşı|Kula|Salihli|Sarıgöl|Saruhanlı|Selendi|Soma|Şehzadeler|Turgutlu|Yunusemre'],
  ['47', 'Mardin', 'Artuklu|Dargeçit|Derik|Kızıltepe|Mazıdağı|Midyat|Nusaybin|Ömerli|Savur|Yeşilli'],
  ['33', 'Mersin', 'Akdeniz|Anamur|Aydıncık|Bozyazı|Çamlıyayla|Erdemli|Gülnar|Mezitli|Mut|Silifke|Tarsus|Toroslar|Yenişehir'],
  ['48', 'Muğla', 'Bodrum|Dalaman|Datça|Fethiye|Kavaklıdere|Köyceğiz|Marmaris|Menteşe|Milas|Ortaca|Seydikemer|Ula|Yatağan'],
  ['49', 'Muş', 'Bulanık|Hasköy|Korkut|Malazgirt|Merkez|Varto'],
  ['50', 'Nevşehir', 'Acıgöl|Avanos|Derinkuyu|Gülşehir|Hacıbektaş|Kozaklı|Merkez|Ürgüp'],
  ['51', 'Niğde', 'Altunhisar|Bor|Çamardı|Çiftlik|Merkez|Ulukışla'],
  ['52', 'Ordu', 'Akkuş|Altınordu|Aybastı|Çamaş|Çatalpınar|Çaybaşı|Fatsa|Gölköy|Gülyalı|Gürgentepe|İkizce|Kabadüz|Kabataş|Korgan|Kumru|Mesudiye|Perşembe|Ulubey|Ünye'],
  ['80', 'Osmaniye', 'Bahçe|Düziçi|Hasanbeyli|Kadirli|Merkez|Sumbas|Toprakkale'],
  ['53', 'Rize', 'Ardeşen|Çamlıhemşin|Çayeli|Derepazarı|Fındıklı|Güneysu|Hemşin|İkizdere|İyidere|Kalkandere|Merkez|Pazar'],
  ['54', 'Sakarya', 'Adapazarı|Akyazı|Arifiye|Erenler|Ferizli|Geyve|Hendek|Karapürçek|Karasu|Kaynarca|Kocaali|Pamukova|Sapanca|Serdivan|Söğütlü|Taraklı'],
  ['55', 'Samsun', '19 Mayıs|Alaçam|Asarcık|Atakum|Ayvacık|Bafra|Canik|Çarşamba|Havza|İlkadım|Kavak|Ladik|Salıpazarı|Tekkeköy|Terme|Vezirköprü|Yakakent'],
  ['56', 'Siirt', 'Baykan|Eruh|Kurtalan|Merkez|Pervari|Şirvan|Tillo'],
  ['57', 'Sinop', 'Ayancık|Boyabat|Dikmen|Durağan|Erfelek|Gerze|Merkez|Saraydüzü|Türkeli'],
  ['58', 'Sivas', 'Akıncılar|Altınyayla|Divriği|Doğanşar|Gemerek|Gölova|Gürün|Hafik|İmranlı|Kangal|Koyulhisar|Merkez|Suşehri|Şarkışla|Ulaş|Yıldızeli|Zara'],
  ['63', 'Şanlıurfa', 'Akçakale|Birecik|Bozova|Ceylanpınar|Eyyübiye|Halfeti|Haliliye|Harran|Hilvan|Karaköprü|Siverek|Suruç|Viranşehir'],
  ['73', 'Şırnak', 'Beytüşşebap|Cizre|Güçlükonak|İdil|Merkez|Silopi|Uludere'],
  ['59', 'Tekirdağ', 'Çerkezköy|Çorlu|Ergene|Hayrabolu|Kapaklı|Malkara|Marmaraereğlisi|Muratlı|Saray|Süleymanpaşa|Şarköy'],
  ['60', 'Tokat', 'Almus|Artova|Başçiftlik|Erbaa|Merkez|Niksar|Pazar|Reşadiye|Sulusaray|Turhal|Yeşilyurt|Zile'],
  ['61', 'Trabzon', 'Akçaabat|Araklı|Arsin|Beşikdüzü|Çarşıbaşı|Çaykara|Dernekpazarı|Düzköy|Hayrat|Köprübaşı|Maçka|Of|Ortahisar|Sürmene|Şalpazarı|Tonya|Vakfıkebir|Yomra'],
  ['62', 'Tunceli', 'Çemişgezek|Hozat|Mazgirt|Merkez|Nazımiye|Ovacık|Pertek|Pülümür'],
  ['64', 'Uşak', 'Banaz|Eşme|Karahallı|Merkez|Sivaslı|Ulubey'],
  ['65', 'Van', 'Bahçesaray|Başkale|Çaldıran|Çatak|Edremit|Erciş|Gevaş|Gürpınar|İpekyolu|Muradiye|Özalp|Saray|Tuşba'],
  ['77', 'Yalova', 'Altınova|Armutlu|Çınarcık|Çiftlikköy|Merkez|Termal'],
  ['66', 'Yozgat', 'Akdağmadeni|Aydıncık|Boğazlıyan|Çandır|Çayıralan|Çekerek|Kadışehri|Merkez|Saraykent|Sarıkaya|Sorgun|Şefaatli|Yenifakılı|Yerköy'],
  ['67', 'Zonguldak', 'Alaplı|Çaycuma|Devrek|Ereğli|Gökçebey|Kilimli|Kozlu|Merkez'],
];

export type TurkeyProvince = { code: string; name: string; districts: readonly string[] };

const collator = new Intl.Collator('tr', { sensitivity: 'base' });
const byName = (a: string, b: string) => collator.compare(a, b);

/** 81 il, alfabetik (Turkce siralama); her ilin ilceleri de alfabetik. */
export const TURKEY_PROVINCES: readonly TurkeyProvince[] = RAW.map(([code, name, districts]) => ({
  code,
  name,
  districts: districts.split('|').sort(byName),
})).sort((a, b) => byName(a.name, b.name));

const key = (s: string) => s.trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');
const provinceByKey = new Map(TURKEY_PROVINCES.map((p) => [key(p.name), p]));

/** Ili buyuk / kucuk harf ve bosluk farkina bakmadan bulur ("diyarbakır", " DİYARBAKIR "). */
export function findProvince(name: string | undefined): TurkeyProvince | undefined {
  return name ? provinceByKey.get(key(name)) : undefined;
}

/** Ilin ilceleri (alfabetik); il bilinmiyorsa bos. */
export function districtsOf(province: string | undefined): readonly string[] {
  return findProvince(province)?.districts ?? [];
}

/** Ilceyi ilin listesinde resmi yazimiyla bulur ("kayapınar" -> "Kayapınar"); yoksa undefined. */
export function findDistrict(province: string | undefined, district: string | undefined): string | undefined {
  if (!district) return undefined;
  const k = key(district);
  return districtsOf(province).find((d) => key(d) === k);
}

/** Il + ilceyi resmi yazima cevirir; biri bilinmiyorsa undefined (eski serbest metin adresler icin). */
export function canonicalLocation(city: string | undefined, district: string | undefined): { city: string; district: string } | undefined {
  const province = findProvince(city);
  const d = findDistrict(city, district);
  return province && d ? { city: province.name, district: d } : undefined;
}
