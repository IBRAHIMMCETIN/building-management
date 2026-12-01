/*
 * Hukuki metinler (KVKK aydinlatma metni, gizlilik politikasi, kullanim kosullari) icin TEK kaynak.
 *
 * DURUM: TASLAK. Metinler hukuki inceleme gormemistir; avukat sureci (yol haritasi Adim 12)
 * tamamlanana kadar her ekranda "taslak" uyarisiyla gosterilir. Avukat yalnizca bu dosyadaki
 * metinleri degistirir; sayfa bilesenleri metin icermez.
 *
 * Surum: her metnin `version` + `updatedAt` alani vardir. Metin degisince `version` yukseltilir.
 * Adim 8 (surumlu "okudum" kaydi) ve tanitim sayfasindaki demo formunun KVKK onayi bu surumu
 * kaydeder (`kvkkVersion`); boylece hangi metnin onaylandigi sonradan bilinir.
 *
 * Koseli parantezli yerler ([...]) sirket kurulup bilgiler netlesince doldurulacak yer tutuculardir.
 *
 * Adim 8-1: `status` ('draft' | 'final') taslak isaretini her yerde otomatik yonetir; `requiredFor` +
 * `acknowledgement` hangi kullanicidan ilk oturumda "Okudum" / "Kabul ediyorum" istenecegini,
 * `reacknowledge` surum degisince yeniden sorulup sorulmayacagini belirler. Yayinlanmis her surum
 * `LEGAL_DOCUMENT_HISTORY`'de kalir (hangi metnin okundugu sonradan gosterilebilsin). Guncelleme adimlari:
 * docs/runbooks/hukuki-metin-guncelleme.md.
 */

import { retentionNoticeItems } from './retention.js';

export type LegalDocumentKey = 'kvkk' | 'privacy' | 'terms' | 'dpa';

/**
 * Metnin hitap ettigi kullanici grubu: `public` tanitim sitesi; `resident` sakin; `staff` bina gorevlisi,
 * guvenlik ve denetci; `manager` site yoneticisi ve yonetim firmasi (site adina hareket eden).
 */
export type LegalAudience = 'public' | 'resident' | 'staff' | 'manager';

/** `read`: aydinlatma (riza degil, "okudum" kaydi). `accept`: sozlesmesel kabul ("Kabul ediyorum"). */
export type LegalAcknowledgement = 'read' | 'accept';

export type LegalStatus = 'draft' | 'final';

export type LegalSection = {
  heading: string;
  paragraphs?: readonly string[];
  items?: readonly string[];
};

export type LegalDocument = {
  key: LegalDocumentKey;
  /** Web adresi (`/kvkk`, `/gizlilik`, `/kullanim-kosullari`). */
  path: string;
  title: string;
  /** Metin surumu; degisince yukseltilir ve onay kayitlarina yazilir. */
  version: string;
  /** Son guncelleme (YYYY-MM-DD, Europe/Istanbul). */
  updatedAt: string;
  /** `draft`: avukat incelemesi bekleniyor; her gosterimde taslak uyarisi. `final`: kesin metin. */
  status: LegalStatus;
  /** Uygulamada kimlere listelenir (Hesabim, Ayarlar). */
  audience: readonly LegalAudience[];
  /** Ilk oturumda (ve `reacknowledge` ise surum degisince) kimden onay istenir. Bos: yalnizca baglanti. */
  requiredFor: readonly LegalAudience[];
  acknowledgement: LegalAcknowledgement;
  /** Surum degisince yeniden onay istensin mi (esasli degisiklik). Yazim duzeltmesinde `false`. */
  reacknowledge: boolean;
  /** Bu surumde ne degisti (platform "Hukuki metinler" sayfasi ve gecmis). */
  changeNote: string;
  summary: string;
  sections: readonly LegalSection[];
};

/** Taslak uyarisi: metinler avukat onayindan gecene kadar her sayfada gosterilir. */
export const LEGAL_DRAFT_NOTICE =
  'Bu metin taslaktır ve hukuki inceleme gerekir. Kesin metin, avukat incelemesinden sonra bu sayfada yayımlanacaktır.';

/** Veri sorumlusu / hizmet sağlayıcı bilgileri (şirket kuruluşundan sonra doldurulacak). */
export const LEGAL_PROVIDER = {
  name: '[Hizmet sağlayıcı şirketin unvanı]',
  address: '[Şirket adresi]',
  email: '[KVKK başvuru e-posta adresi]',
  kep: '[KEP adresi]',
} as const;

const RIGHTS: readonly string[] = [
  'Kişisel verilerinizin işlenip işlenmediğini öğrenme,',
  'İşlenmişse buna ilişkin bilgi talep etme,',
  'İşlenme amacını ve amacına uygun kullanılıp kullanılmadığını öğrenme,',
  'Yurt içinde veya yurt dışında aktarıldığı üçüncü kişileri bilme,',
  'Eksik veya yanlış işlenmişse düzeltilmesini isteme,',
  'KVKK m.7 çerçevesinde silinmesini veya yok edilmesini isteme,',
  'Düzeltme, silme ve yok etme işlemlerinin verilerin aktarıldığı üçüncü kişilere bildirilmesini isteme,',
  'İşlenen verilerin münhasıran otomatik sistemlerle analiz edilmesi suretiyle aleyhinize bir sonucun ortaya çıkmasına itiraz etme,',
  'Kanuna aykırı işleme sebebiyle zarara uğramanız hâlinde zararın giderilmesini talep etme.',
];

export const KVKK_NOTICE: LegalDocument = {
  key: 'kvkk',
  path: '/kvkk',
  title: 'KVKK Aydınlatma Metni',
  version: '2026-12-01-taslak-3',
  updatedAt: '2026-12-01',
  status: 'draft',
  audience: ['public', 'resident', 'staff', 'manager'],
  requiredFor: ['resident', 'staff', 'manager'],
  acknowledgement: 'read',
  reacknowledge: true,
  changeNote: 'Saklama süreleri tablosu (ayrılan kişinin iletişim / giriş verisi, ad, bildirim, kapı ve arıza fotoğrafı süreleri, yedekler) ve açık rıza açıklaması eklendi.',
  summary:
    '6698 sayılı Kişisel Verilerin Korunması Kanunu (KVKK) m.10 uyarınca, YÖNESİST bina ve site yönetim sistemi kapsamında işlenen kişisel veriler hakkında bilgilendirme.',
  sections: [
    {
      heading: 'Veri sorumlusu ve veri işleyen',
      paragraphs: [
        'YÖNESİST, apartman, site ve toplu konut yönetimlerine sunulan bir yazılım hizmetidir. Bir sitenin sakinlerine, kat maliklerine, kiracılarına ve çalışanlarına ait veriler bakımından veri sorumlusu, o sitenin yönetimidir (yönetici, yönetim kurulu veya yetkilendirdiği profesyonel yönetim firması). Hizmet sağlayıcı, bu veriler bakımından yönetimin talimatıyla hareket eden veri işleyendir.',
        `Tanıtım sitesindeki demo talep formu, yönetim firması ve site yöneticisi hesapları ile platformun işletilmesine ilişkin veriler bakımından veri sorumlusu hizmet sağlayıcıdır: ${LEGAL_PROVIDER.name}, ${LEGAL_PROVIDER.address}.`,
      ],
    },
    {
      heading: 'İşlenen kişisel veriler',
      items: [
        'Kimlik ve iletişim: ad soyad, e-posta adresi, telefon numarası.',
        'Bağımsız bölüm ilişkisi: blok ve daire bilgisi, malik veya kiracı sıfatı, hisse oranı, taşınma tarihleri.',
        'Finansal: aidat ve diğer tahakkuklar, ödemeler, makbuzlar, gecikme tazminatı, banka ekstresi satırları (karşı taraf IBAN’ı yalnızca özet değeri olarak).',
        'Talep ve bakım: arıza ve talep kayıtları, açıklamalar, yüklenen fotoğraflar.',
        'Güvenlik kapısı: misafir adı, araç plakası, kurye ve ziyaretçi giriş-çıkış kayıtları.',
        'Yönetişim: anket ve oylama katılımı, genel kurul hazirun ve vekâlet bilgisi.',
        'İşlem güvenliği: oturum bilgileri, iki adımlı doğrulama durumu, kısaltılmış IP adresi (IPv4 için son bölüm sıfırlanır) ve tarayıcı bilgisi içeren denetim kayıtları.',
        'Demo talep formu: ad soyad, e-posta, telefon (isteğe bağlı), site veya firma adı, bağımsız bölüm sayısı aralığı, mesajınız ve kısaltılmış IP adresi (IPv4 için son bölüm sıfırlanır). Tarayıcı bilgisi saklanmaz. Kötüye kullanımı önlemek için IP adresinin gizli anahtarla üretilmiş, geri döndürülemeyen bir özeti en fazla 2 saat, günlük toplam sayaç en fazla 25 saat tutulur.',
      ],
    },
    {
      heading: 'İşleme amaçları',
      items: [
        'Aidat, gider ve tahsilatların Kat Mülkiyeti Kanunu’na uygun olarak hesaplanması, kaydedilmesi ve raporlanması,',
        'Sakinlere borç durumu, makbuz, duyuru ve bildirimlerin iletilmesi,',
        'Arıza, bakım, rezervasyon, ziyaretçi ve güvenlik kapısı işlemlerinin yürütülmesi,',
        'Anket, oylama ve kat malikleri kurulu işlemlerinin hazırlanması ve kayıt altına alınması,',
        'Hesap ve işlem güvenliğinin sağlanması, kötüye kullanımın önlenmesi, denetim kayıtlarının tutulması,',
        'Demo talebinize dönüş yapılması ve teklif hazırlanması.',
      ],
    },
    {
      heading: 'Hukuki sebepler',
      paragraphs: [
        'Kişisel verileriniz KVKK m.5/2 kapsamında; bir sözleşmenin kurulması veya ifasıyla doğrudan ilgili olması (c), veri sorumlusunun hukuki yükümlülüğünü yerine getirmesi (ç; özellikle 634 sayılı Kat Mülkiyeti Kanunu ve vergi mevzuatı), bir hakkın tesisi, kullanılması veya korunması (e) ve temel hak ve özgürlüklerinize zarar vermemek kaydıyla veri sorumlusunun meşru menfaati (f) hukuki sebeplerine dayanılarak işlenir. Hizmetin kullanımı açık rızanıza bağlı değildir; isteğe bağlı WhatsApp bildirimleri gibi yalnızca sizin tercihinize bırakılan işlemler için ayrıca izniniz alınır ve bu izni dilediğiniz zaman geri alabilirsiniz.',
      ],
    },
    {
      heading: 'Aktarım ve saklama yeri',
      paragraphs: [
        'Veriler, hizmetin barındırıldığı Amazon Web Services altyapısında Avrupa Birliği’nde (Stockholm, eu-north-1 bölgesi) saklanır. Bu durum KVKK m.9 kapsamında yurt dışına aktarım niteliğindedir; aktarımın dayanağı ve gerekli bildirimler hukuki inceleme sonucunda netleştirilecektir.',
        'Veriler; ilgili site yönetimi, yönetimin yetkilendirdiği çalışanlar (bina görevlisi, güvenlik), barındırma ve e-posta altyapısı sağlayıcıları ve kanunen yetkili kurumlarla, amaçla sınırlı olarak paylaşılabilir. Borçlu kişilerin adları herkese açık bir listede veya panoda yayımlanmaz.',
      ],
    },
    {
      heading: 'Saklama süreleri',
      paragraphs: [
        'Mali kayıtların bütünlüğü korunur: defter ve makbuzlar silinmez; süre dolduğunda kişiyi tanımlayan bilgiler (ad, telefon, e-posta) silinir veya anonim hâle getirilir.',
      ],
      items: retentionNoticeItems(),
    },
    {
      heading: 'KVKK m.11 kapsamındaki haklarınız',
      items: RIGHTS,
    },
    {
      heading: 'Başvuru',
      paragraphs: [
        `Haklarınıza ilişkin taleplerinizi, bir site sakini iseniz öncelikle sitenizin yönetimine; diğer hâllerde ${LEGAL_PROVIDER.email} adresine veya ${LEGAL_PROVIDER.kep} KEP adresine iletebilirsiniz. Başvurular en geç 30 gün içinde ücretsiz olarak sonuçlandırılır.`,
      ],
    },
  ],
};

export const PRIVACY_POLICY: LegalDocument = {
  key: 'privacy',
  path: '/gizlilik',
  title: 'Gizlilik Politikası',
  version: '2026-11-28-taslak-3',
  updatedAt: '2026-11-28',
  status: 'draft',
  audience: ['public', 'resident', 'staff', 'manager'],
  requiredFor: [],
  acknowledgement: 'read',
  reacknowledge: false,
  changeNote: 'İlk taslak: kapsam, çerezler ve tarayıcı deposu, güvenlik önlemleri, veri en aza indirme, mobil izinler.',
  summary: 'YÖNESİST web sitesinde, web uygulamasında ve yayımlandığında mobil uygulamasında verilerinizin nasıl korunduğu ve kullanıldığı.',
  sections: [
    {
      heading: 'Kapsam',
      paragraphs: [
        'Bu politika; tanıtım sitesini, yönetim paneli ve sakin portalından oluşan web uygulamasını ve yayımlandığında mobil uygulamayı kapsar. Kişisel verilerin işlenmesine ilişkin ayrıntılar KVKK Aydınlatma Metni’ndedir.',
      ],
    },
    {
      heading: 'Çerezler ve tarayıcı deposu',
      paragraphs: [
        'Reklam veya izleme çerezi kullanılmaz; üçüncü taraf analitik aracı yoktur. Oturumunuzun açık kalması için gereken kimlik bilgileri tarayıcınızın yerel deposunda, mobil uygulamada ise cihazın güvenli deposunda (Keychain / Keystore) tutulur. Uygulamanın hızlı açılması için yalnızca uygulama dosyaları önbelleğe alınır; kişisel veriler önbelleğe alınmaz.',
      ],
    },
    {
      heading: 'Güvenlik önlemleri',
      items: [
        'Tüm bağlantılar şifrelidir (HTTPS).',
        'Yönetici, yönetim firması ve denetçi hesaplarında iki adımlı doğrulama (TOTP) zorunludur.',
        'Her site yalnızca kendi verisine erişir; yetki kontrolü sunucu tarafında, oturum bilgisindeki apartman ve rol üzerinden yapılır.',
        'Finansal defter yalnızca eklemeye açıktır: kayıtlar değiştirilmez veya silinmez, düzeltmeler ters kayıtla yapılır.',
        'Hassas işlemler, her kaydı bir öncekine SHA-256 özetiyle bağlanan ve değiştirilemeyen bir denetim günlüğüne yazılır.',
        'Platform ekibi bir sitenin verisine yalnızca gerekçeli, süreli (en fazla 60 dakika), salt okunur ve her isteği kaydedilen destek oturumuyla erişebilir.',
      ],
    },
    {
      heading: 'Veri en aza indirme',
      paragraphs: [
        'Kayıtlarda IP adresi kısaltılarak tutulur; deneme sınırı için yalnızca gizli anahtarlı, geri döndürülemeyen özeti birkaç saat tutulur. Banka ekstresindeki karşı taraf IBAN’ı düz metin olarak saklanmaz. Borçlu kişilerin adları herkese açık bir listede gösterilmez; sakinler başka sakinlerin borcunu, oyunu veya kişisel bilgisini göremez.',
      ],
    },
    {
      heading: 'Mobil uygulama izinleri',
      paragraphs: [
        'Mobil uygulama mağazalarda yayımlandığında, kamera yalnızca misafir QR kodunu okutmak ve arıza fotoğrafı çekmek için, fotoğraf kitaplığı yalnızca seçtiğiniz fotoğrafı yüklemek için, bildirim izni duyuru ve kapı bildirimleri için istenir. İzinleri dilediğiniz zaman cihaz ayarlarından kapatabilirsiniz.',
      ],
    },
    {
      heading: 'İletişim',
      paragraphs: [`Gizlilikle ilgili sorularınız için: ${LEGAL_PROVIDER.email}.`],
    },
  ],
};

export const TERMS_OF_USE: LegalDocument = {
  key: 'terms',
  path: '/kullanim-kosullari',
  title: 'Kullanım Koşulları',
  version: '2026-11-28-taslak-1',
  updatedAt: '2026-11-28',
  status: 'draft',
  audience: ['public', 'resident', 'staff', 'manager'],
  requiredFor: ['manager'],
  acknowledgement: 'accept',
  reacknowledge: true,
  changeNote: 'İlk taslak.',
  summary: 'YÖNESİST hizmetini kullanan site yönetimleri, yönetim firmaları ve sakinler için kullanım koşulları.',
  sections: [
    {
      heading: 'Taraflar ve hizmet',
      paragraphs: [
        `Hizmet, ${LEGAL_PROVIDER.name} tarafından sunulur. YÖNESİST; aidat ve tahsilat takibi, muhasebe kayıtları, arıza ve bakım, güvenlik kapısı, rezervasyon, anket, genel kurul, ihale ve duyuru işlemleri için bir yazılım hizmetidir. Hizmetin kapsamı ve ücreti site yönetimiyle yapılan sözleşmede belirlenir.`,
      ],
    },
    {
      heading: 'Hesaplar ve roller',
      items: [
        'Hesaplar site yönetiminin daveti veya hizmet sağlayıcının kurulumuyla açılır; her kullanıcı kendisine tanımlanan rol (yönetici, yönetim firması, denetçi, bina görevlisi, güvenlik, sakin) kadar yetkiye sahiptir.',
        'Şifrenizi ve iki adımlı doğrulama cihazınızı başkalarıyla paylaşmamakla sorumlusunuz.',
        'Hesabınızın yetkisiz kullanıldığından şüphelenirseniz site yönetimine veya hizmet sağlayıcıya derhal bildirmelisiniz.',
      ],
    },
    {
      heading: 'Site yönetiminin sorumlulukları',
      paragraphs: [
        'Sisteme girilen bağımsız bölüm, kişi, aidat ve gider bilgilerinin doğruluğundan ve bu verilerin hukuka uygun işlenmesinden veri sorumlusu sıfatıyla site yönetimi sorumludur. Hizmet, yönetimin Kat Mülkiyeti Kanunu ve yönetim planından doğan yükümlülüklerinin yerine geçmez.',
      ],
    },
    {
      heading: 'Kullanım kuralları',
      items: [
        'Hizmet hukuka aykırı amaçlarla, başkalarının haklarını ihlal edecek şekilde veya sisteme zarar verecek biçimde kullanılamaz.',
        'Otomatik araçlarla toplu sorgu, güvenlik önlemlerini aşma veya başka bir sitenin verisine erişme girişimi yasaktır.',
      ],
    },
    {
      heading: 'Ödemeler',
      paragraphs: [
        'Aidat ödemeleri site yönetiminin banka hesabına havale veya EFT ile yapılır; ödemeler banka ekstresiyle eşleştirilerek sakin carisine işlenir. Kartla online ödeme özelliği henüz kullanıma açılmamıştır; açıldığında koşulları ayrıca duyurulur.',
      ],
    },
    {
      heading: 'Hizmetin sürekliliği ve değişiklikler',
      paragraphs: [
        'Hizmet sağlayıcı, hizmeti sürekli ve güvenli tutmak için makul özeni gösterir; bakım, güncelleme veya beklenmeyen arızalar nedeniyle kesintiler olabilir. Özellikler zaman içinde geliştirilebilir veya site bazında açılıp kapatılabilir.',
      ],
    },
    {
      heading: 'Sorumluluğun sınırı',
      paragraphs: [
        'Hizmet sağlayıcı, kullanıcıların sisteme girdiği verilerin içeriğinden ve site yönetimi ile sakinler arasındaki uyuşmazlıklardan sorumlu değildir. Sorumluluğun kapsamı ve üst sınırı sözleşmede belirlenir.',
      ],
    },
    {
      heading: 'Sözleşmenin sona ermesi',
      paragraphs: [
        'Sözleşme sona erdiğinde site yönetimi, kayıtlarının dışa aktarılmasını talep edebilir. Mevzuatın saklanmasını zorunlu kıldığı kayıtlar dışındaki veriler, süre sonunda silinir veya anonim hâle getirilir.',
      ],
    },
    {
      heading: 'Uygulanacak hukuk',
      paragraphs: ['Bu koşullar Türkiye Cumhuriyeti hukukuna tabidir. Uyuşmazlıklarda [yetkili mahkeme ve icra daireleri] yetkilidir.'],
    },
  ],
};

export const DATA_PROCESSING_AGREEMENT: LegalDocument = {
  key: 'dpa',
  path: '/veri-isleme-sozlesmesi',
  title: 'Veri İşleme Sözleşmesi',
  version: '2026-12-01-taslak-1',
  updatedAt: '2026-12-01',
  status: 'draft',
  audience: ['manager'],
  requiredFor: ['manager'],
  acknowledgement: 'accept',
  reacknowledge: true,
  changeNote: 'İlk taslak: veri sorumlusu site yönetimi, veri işleyen hizmet sağlayıcı (karar K6).',
  summary:
    'Site yönetimi (veri sorumlusu) ile YÖNESİST hizmet sağlayıcısı (veri işleyen) arasında, sitenin kişisel verilerinin işlenmesine ilişkin koşullar. Yönetici veya yönetim firması bu metni site adına kabul eder.',
  sections: [
    {
      heading: 'Taraflar ve roller',
      paragraphs: [
        'Veri sorumlusu: hizmeti kullanan apartman, site veya toplu yapının yönetimi (yönetici, yönetim kurulu veya yetkilendirdiği yönetim firması). Sitenin sakinlerine, kat maliklerine, kiracılarına ve çalışanlarına ait verilerin işlenme amaçlarını ve vasıtalarını veri sorumlusu belirler.',
        `Veri işleyen: ${LEGAL_PROVIDER.name}, ${LEGAL_PROVIDER.address}. Veri işleyen, kişisel verileri yalnızca veri sorumlusu adına ve bu sözleşme ile hizmetin işleyişi çerçevesinde işler.`,
      ],
    },
    {
      heading: 'Konu ve süre',
      paragraphs: [
        'Sözleşmenin konusu; aidat ve tahsilat takibi, muhasebe kayıtları, duyuru ve bildirimler, arıza ve bakım, güvenlik kapısı ve site yönetimine ait diğer modüllerin sunulması sırasında yapılan kişisel veri işleme faaliyetleridir. Sözleşme, site hizmeti kullandığı sürece yürürlükte kalır.',
      ],
    },
    {
      heading: 'İlgili kişiler ve veri kategorileri',
      items: [
        'İlgili kişiler: kat malikleri, kiracılar ve aynı dairede oturanlar, site çalışanları (bina görevlisi, güvenlik), yönetim ve denetim kurulu üyeleri, misafirler ve tedarikçi yetkilileri.',
        'Veri kategorileri: kimlik ve iletişim, bağımsız bölüm ilişkisi, finansal (tahakkuk, ödeme, makbuz, banka ekstresi satırları), talep ve bakım kayıtları, güvenlik kapısı kayıtları, yönetişim (anket, oylama, genel kurul), işlem güvenliği kayıtları.',
      ],
    },
    {
      heading: 'Veri işleyenin yükümlülükleri',
      items: [
        'Verileri yalnızca veri sorumlusunun talimatı ve hizmetin işleyişi doğrultusunda işlemek; başka amaçla kullanmamak.',
        'Verilere erişen personelini gizlilik yükümlülüğü altına almak; platform ekibinin siteye erişimini gerekçeli, süreli, salt okunur ve kayıt altındaki destek oturumuyla sınırlamak.',
        'Şifreli bağlantı, rol bazlı yetki, site bazında veri ayrımı, değiştirilemez denetim günlüğü ve iki adımlı doğrulama dâhil uygun teknik ve idari tedbirleri almak.',
        'Alt veri işleyenleri (barındırma: Amazon Web Services; mesajlaşma: Meta / WhatsApp; web dağıtımı: Cloudflare) bu sözleşmedeki yükümlülüklere denk koşullarla kullanmak ve değişiklikleri önceden bildirmek.',
        'Bir veri ihlalini öğrendiğinde veri sorumlusunu gecikmeksizin bilgilendirmek ve Kurul bildirimi için gerekli bilgileri sağlamak.',
        'İlgili kişi başvurularının yanıtlanması için gereken araçları (dışa aktarma, düzeltme, anonimleştirme) sağlamak.',
        'Saklama sürelerine uymak; süre dolan verileri silmek veya anonim hâle getirmek.',
      ],
    },
    {
      heading: 'Veri sorumlusunun yükümlülükleri',
      items: [
        'Sisteme girilen verilerin doğruluğunu ve hukuka uygun elde edildiğini sağlamak.',
        'İlgili kişilere aydınlatma yükümlülüğünü yerine getirmek (uygulama içi aydınlatma metni ve panoya asılabilen aydınlatma duyurusu bu amaçla sağlanır).',
        'İlgili kişi başvurularını süresi içinde (en geç 30 gün) yanıtlamak.',
        'Kullanıcı hesaplarını yalnızca yetkili kişilere açmak ve ayrılan çalışanların erişimini kapatmak.',
      ],
    },
    {
      heading: 'Yurt dışına aktarım',
      paragraphs: [
        'Veriler Amazon Web Services altyapısında Avrupa Birliği’nde (Stockholm, eu-north-1) saklanır; WhatsApp bildirimleri Meta altyapısı üzerinden iletilir. Aktarımın KVKK m.9 kapsamındaki dayanağı (standart sözleşme ve Kurul bildirimi) hukuki inceleme sonucunda tamamlanacaktır.',
      ],
    },
    {
      heading: 'Sözleşmenin sona ermesi',
      paragraphs: [
        'Hizmet sona erdiğinde veri sorumlusu kayıtlarının dışa aktarılmasını talep edebilir. Mevzuatın saklanmasını zorunlu kıldığı kayıtlar dışındaki veriler [süre] içinde silinir veya anonim hâle getirilir.',
      ],
    },
  ],
};

export const LEGAL_DOCUMENTS: Readonly<Record<LegalDocumentKey, LegalDocument>> = {
  kvkk: KVKK_NOTICE,
  privacy: PRIVACY_POLICY,
  terms: TERMS_OF_USE,
  dpa: DATA_PROCESSING_AGREEMENT,
};

/** Tanitim sitesinde yayimlanan (on-render edilen, altbilgide listelenen) metinler. */
export const LEGAL_DOCUMENT_ORDER: readonly LegalDocumentKey[] = ['kvkk', 'privacy', 'terms'];

/** Uygulama icindeki tum metinler (platform "Hukuki metinler", yonetici "KVKK ve metinler"). */
export const LEGAL_ALL_KEYS: readonly LegalDocumentKey[] = ['kvkk', 'privacy', 'terms', 'dpa'];

/**
 * `material`: esasli degisiklik (yeni amac, alici, saklama suresi, hak / basvuru yolu). Esasli surumden
 * ONCEKI bir surumu onaylamis kullanicidan yeniden onay istenir; yazim duzeltmesi (`false`) onceki onayi
 * gecerli birakir. Guncel surumun `material` degeri belgedeki `reacknowledge` ile aynidir (test).
 */
export type LegalVersionRecord = { version: string; updatedAt: string; status: LegalStatus; changeNote: string; material: boolean };

/**
 * Yayinlanmis surumler, en yenisi basta. Metin degisince guncel surum basa eklenir, eskiler SILINMEZ:
 * okundu / kabul kayitlari hangi surume ait oldugunu buradan gosterir. Test: ilk kayit guncel surumdur.
 */
export const LEGAL_DOCUMENT_HISTORY: Readonly<Record<LegalDocumentKey, readonly LegalVersionRecord[]>> = {
  kvkk: [
    { version: KVKK_NOTICE.version, updatedAt: KVKK_NOTICE.updatedAt, status: KVKK_NOTICE.status, changeNote: KVKK_NOTICE.changeNote, material: KVKK_NOTICE.reacknowledge },
    { version: '2026-11-28-taslak-2', updatedAt: '2026-11-28', status: 'draft', changeNote: 'İlk yayımlanan taslak (tanıtım sitesi ve demo formu).', material: true },
  ],
  privacy: [
    { version: PRIVACY_POLICY.version, updatedAt: PRIVACY_POLICY.updatedAt, status: PRIVACY_POLICY.status, changeNote: PRIVACY_POLICY.changeNote, material: PRIVACY_POLICY.reacknowledge },
  ],
  terms: [{ version: TERMS_OF_USE.version, updatedAt: TERMS_OF_USE.updatedAt, status: TERMS_OF_USE.status, changeNote: TERMS_OF_USE.changeNote, material: TERMS_OF_USE.reacknowledge }],
  dpa: [
    {
      version: DATA_PROCESSING_AGREEMENT.version,
      updatedAt: DATA_PROCESSING_AGREEMENT.updatedAt,
      status: DATA_PROCESSING_AGREEMENT.status,
      changeNote: DATA_PROCESSING_AGREEMENT.changeNote,
      material: DATA_PROCESSING_AGREEMENT.reacknowledge,
    },
  ],
};

/**
 * Onayi hala gecerli sayilan surumler: guncel surumden geriye, ilk esasli surume kadar (dahil). Yalnizca
 * yazim duzeltmesi yapilmissa onceki surumun okundu / kabul kaydi yeterlidir.
 */
export function acceptedLegalVersions(key: LegalDocumentKey): string[] {
  const out: string[] = [];
  for (const h of LEGAL_DOCUMENT_HISTORY[key]) {
    out.push(h.version);
    if (h.material) break;
  }
  return out;
}

/** Taslak durumundaki metinler; bos degilse yonetici ve platformda "taslak" uyarisi gosterilir. */
export function draftLegalDocuments(docs: readonly LegalDocument[] = LEGAL_ALL_KEYS.map((k) => LEGAL_DOCUMENTS[k])): LegalDocument[] {
  return docs.filter((d) => d.status === 'draft');
}

/** Bir kullanici grubuna uygulamada listelenen metinler (sirali). */
export function legalDocumentsFor(audience: LegalAudience): LegalDocument[] {
  return LEGAL_ALL_KEYS.map((k) => LEGAL_DOCUMENTS[k]).filter((d) => d.audience.includes(audience));
}

/** Uygulama rolunden metin kitlesi (Adim 8-2 ilk oturum ekrani ve Hesabim). */
export function legalAudienceForRole(role: string | undefined): LegalAudience | undefined {
  switch (role) {
    case 'resident':
      return 'resident';
    case 'building_staff':
    case 'security_guard':
    case 'observer':
      return 'staff';
    case 'apartment_manager':
    case 'management_company':
      return 'manager';
    default:
      return undefined;
  }
}

/**
 * Demo formunun KVKK onayinda kabul edilen aydinlatma metni surumleri (API `KVKK_VERSIONS` ile ayni;
 * apps/api/test/demo-requests-parity.test.ts). Metin degisince yeni surum eklenir; yayinlanmis eski
 * surum, acik kalmis sekmelerden gelen talepler icin bir sure listede kalabilir.
 */
export const KVKK_ACCEPTED_VERSIONS: readonly string[] = [KVKK_NOTICE.version, '2026-11-28-taslak-2'];

/**
 * Adim 8-2: ilk oturumdaki tam ekran kisa ozet (sade dil, buyuk yazi). Tam metin baglantiyla acilir.
 * `{site}` sitenin adiyla degistirilir. Metin taslaktir; KVKK metni degisince bu ozet de gozden gecirilir.
 */
export const KVKK_IN_APP_SUMMARY: readonly string[] = [
  '{site} yönetimi, aidat, ödeme, duyuru ve arıza işlemlerini yürütmek için adınızı, telefonunuzu, e-postanızı, dairenizi ve ödeme kayıtlarınızı işler. Veri sorumlusu site yönetimidir; YÖNESİST yönetim adına veri işleyendir.',
  'Verileriniz Avrupa Birliği’ndeki sunucularda saklanır; borcunuz başka sakinlere veya panoda gösterilmez.',
  'Hizmeti kullanmak için açık rızanız gerekmez. WhatsApp bildirimleri gibi tercihleri Hesabım’dan açıp kapatabilirsiniz.',
  'Verilerinizi indirebilir, düzeltilmesini veya silinmesini isteyebilirsiniz: Hesabım → Kişisel verilerim. Başvurular en geç 30 günde yanıtlanır.',
];

/**
 * Adim 8-2 (K7): site panosuna asilacak A4 aydinlatma duyurusu (uygulamaya hic girmeyen sakinler icin).
 * Isim, borc veya daire bilgisi ICERMEZ. PDF'te kullanilan gomulu yazi tipi alt kumesinde olmayan
 * karakterler (kivrik tirnak vb.) kullanilmaz; API'deki kopya parite testiyle ayni tutulur.
 */
export const KVKK_BOARD_NOTICE = {
  title: 'KİŞİSEL VERİLERİN KORUNMASI HAKKINDA DUYURU',
  intro:
    '{site} yönetimi olarak, 6698 sayılı Kişisel Verilerin Korunması Kanunu (KVKK) uyarınca site sakinlerini, kat maliklerini ve kiracıları aşağıdaki konularda bilgilendiririz.',
  sections: [
    {
      heading: 'Veri sorumlusu',
      text: 'Kişisel verileriniz bakımından veri sorumlusu site yönetimidir. Site yönetimi, aidat ve yönetim işlerini YÖNESİST yazılım hizmetiyle yürütür; hizmet sağlayıcı yönetim adına veri işleyendir.',
    },
    {
      heading: 'Hangi veriler, hangi amaçla',
      text: 'Ad soyad, telefon, e-posta, blok ve daire bilgisi, malik veya kiracı sıfatı, aidat ve ödeme kayıtları; Kat Mülkiyeti Kanunu kapsamında aidat ve giderlerin hesaplanması, tahsilat, makbuz, duyuru, arıza ve güvenlik işleri için işlenir.',
    },
    {
      heading: 'Paylaşım ve saklama',
      text: 'Veriler Avrupa Birliği içindeki sunucularda saklanır. Borçlu kişilerin adları panoda veya herkese açık bir listede yayımlanmaz. Mali kayıtlar 10 yıl saklanır; siteden ayrılan kişinin iletişim bilgileri borcu yoksa 90 gün sonra silinir.',
    },
    {
      heading: 'Haklarınız ve başvuru',
      text: 'Verilerinizin işlenip işlenmediğini öğrenme, düzeltilmesini veya silinmesini isteme ve itiraz etme haklarınız vardır. Başvurularınızı YÖNESİST uygulamasında Hesabım > Kişisel verilerim bölümünden veya doğrudan site yönetimine iletebilirsiniz. Başvurular en geç 30 gün içinde yanıtlanır.',
    },
  ],
  footer: 'Bu duyuru taslaktır; hukuki inceleme sonrası güncellenecektir.',
} as const;
