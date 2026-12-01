# KVKK kişisel veri envanteri (Adım 8-3)

Durum: **taslak** (01.12.2026). VERBİS değerlendirmesi ve avukat incelemesi (yol haritası Adım 12) için girdi. Veri sorumlusu: **site yönetimi**; YÖNESİST hizmet sağlayıcısı: **veri işleyen** (karar K6). Saklama süreleri tek kaynakta: `packages/shared/src/legal/retention.ts` (API kopyası `apps/api/src/modules/privacy/catalog.ts`, parite testi).

Genel kurallar:
- **Mali defter kişisel veri taşımaz.** Defter satırları (`LEDGER_ENTRY`) yalnızca hesap, daire, sorumlu taraf, tutar ve tarih içerir; cari hesaplar daire + sorumlu taraf bazlıdır (`recv-<daire>-<owner|occupant>`), ayrılan kişi carisi yalnızca kullanıcı kimliği (`holder.userIds`) tutar. İşlem başlığındaki serbest metinde (`description`, `reason`) telefon / e-posta / IBAN / T.C. kimlik no yazıma girmeden maskelenir (`finance/repository.ts` → `withoutPii`). Ad soyad desenle bulunamaz: açıklamaya kişi adı yazılmaz.
- **Silme değil anonimleştirme:** kişi kaydı anonimleşince kullanıcı kimliği (`sub`) takma ad olarak kalır; defter, makbuz, denetim zinciri ve raporlar bozulmaz.
- **Denetim günlüğü** kişisel veri içermez: e-posta, telefon, IBAN, T.C. kimlik, şifre, token anahtarları maskelenir (`audit/log.ts` → `sanitizeDetails`); kişi kaydı denetime ad / e-posta yazmaz; KVKK başvurularının metni denetime yazılmaz.
- **Uygulama logları:** Lambda giriş noktalarında `installLogMasking()` telefon, e-posta, IBAN ve T.C. kimlik no'yu maskeler; kaynak kodda kişi alanını loga yazan satır CI testinde yakalanır (`adim8-privacy-pii.test.ts`). CloudWatch saklama 30 gün.
- DynamoDB'de API / worker'ın silme yetkisi yoktur: silinecek kayıt `ttl = şimdi` ile işaretlenir, tablo TTL'i siler (genellikle 48 saat içinde). DynamoDB PITR yedekleri 35 gün tutulur.

| Kayıt (anahtar) | Kişisel alanlar | Amaç | Hukuki sebep (KVKK m.5/2) | Saklama | Süre sonunda |
| --- | --- | --- | --- | --- | --- |
| Kişi `APT#/PERSON#<sub>` | ad soyad, e-posta, giriş telefonu | Hesap, bildirim, aidat sorumlusunun tanınması | (c) sözleşme, (ç) KMK | Güncel üyelik süresince; ayrılıştan sonra iletişim 90 gün (bakiye 0), ad son mali hareketten 10 yıl | İletişim silinir; ad "Anonim kişi · KOD" (`privacy_retention`) |
| Giriş kimliği `PHONE#<e164>`, Cognito kullanıcısı | telefon, e-posta, şifre özeti (Cognito) | Giriş | (c) | Kişi kaydıyla aynı | Numara bırakılır (TTL); başka sitede yetkisi yoksa Cognito hesabı silinir |
| Üyelik `APT#/MEMBER#…` | kullanıcı kimliği, daire, malik / kiracı, tarihler | Aidat sorumlusu, yetki | (c), (ç) KMK | Mali kayıtlarla birlikte 10 yıl | Takma ad kimliğiyle kalır |
| Ekip rolü `APT#/ROLE#…` | kullanıcı kimliği; davette ad, e-posta, telefon | Yetki | (c), (f) | Rol süresince | Kişi anonimleşince rol kaydındaki ad / e-posta / telefon temizlenir |
| Mali defter `TX#`, `LE#`, hesaplar | yok (kimlik / daire bazlı) | KMK, vergi | (ç) | 10 yıl | Silinmez |
| Makbuz / ödeme `PAY#` | ödeyen adı (`payerName`, isteğe bağlı serbest metin) | Mali belge | (ç) | 10 yıl | Mali belge olarak kalır (deftere geçmez) |
| Banka hareketi `BANKTX#`, ekstre `BANKSTMT#` | karşı taraf adı, açıklama; IBAN yalnızca HMAC özeti | Tahsilat eşleştirme | (ç), (f) | 10 yıl (mali kanıt) | Silinmez |
| Okundu / kabul `USER#/LEGALACK#`, `APT#/LEGALACK#` | kullanıcı kimliği, sürüm, zaman | Aydınlatma ispatı, sözleşme kabulü | (ç) KVKK m.10, (c) | Süresiz (ispat) | Takma ad kimliğiyle kalır |
| KVKK başvurusu `APT#/PRIVREQ#` | başvuru metni, (elle kayıtta) ad ve iletişim | KVKK m.11, m.13 | (ç) | 10 yıl (ispat) | — |
| Bildirim tercihi `USER#/NOTIFPREF` | WhatsApp numarası, izin sürümü | İsteğe bağlı bildirim | açık rıza (WhatsApp) | Hesap süresince | Giriş hesabı silinince TTL |
| WhatsApp teslim / deneme `WADLV#`, `WATRY#`, `WAMSG#` | kullanıcı kimliği, mesaj kimliği | Teslim takibi | (f) | 90 gün (TTL) | TTL siler |
| E-posta gönderim kaydı | kullanıcı kimliği | Tekrar gönderimi önleme | (f) | 30 gün (TTL) | TTL siler |
| Sakin daveti `APT#/WAINV#`, ilk giriş `USER#/SEEN` | kullanıcı kimliği, zaman | Davet durumu | (f) | 1 yıl | `privacy_retention` (TTL) |
| Mobil cihaz `USER#/PUSHDEV#` | push jetonu | Push bildirimi | (f) | Cihaz kaydı süresince | Giriş hesabı silinince TTL |
| Güvenlik kapısı `GLOG#`, `GLOGU#`, `GPASS#`, `GPU#`, `GCOUR#`, `GCU#` | misafir adı, plaka, not | Site güvenliği | (f) | 1 yıl | `privacy_retention` (TTL; tur başına en fazla 2.000 kayıt) |
| Araç `VEH#`, `VPLATE#` | plaka | Site güvenliği | (f) | Daire üyeliği süresince (taşınmada pasife alınır) | — (ileride: pasif araç kaydı süresi) |
| Arıza / talep `TICKET#`, olaylar | başlık, açıklama, yorum; fotoğraf anahtarları | Bakım, onarım | (c), (f) | Talep kaydı silinmez (masraf ve bakım geçmişi); fotoğraf kapanıştan 2 yıl | Fotoğraflar S3'ten silinir (sürümlü kovada eski sürüm 90 gün), talebe `photosPurgedAt` |
| Arıza fotoğrafları S3 `apartments/{apt}/tickets/{id}/` | görüntü | Bakım | (c), (f) | Kapanıştan 2 yıl | Silinir |
| Kişisel veri dışa aktarımı S3 `tmp/{apt}/privacy-exports/` | kişinin tüm verisi | KVKK m.11 | (ç) | 1 gün (S3 yaşam döngüsü) | Silinir |
| Pano duyurusu S3 `apartments/{apt}/documents/kvkk-duyuru-*.pdf` | yok (site adı) | Aydınlatma | (ç) | Süresiz | — |
| Demo talebi `DEMOREQ#` | ad, e-posta, telefon, kurum | Satış dönüşü | açık rıza (form) | 2 yıl (TTL) | TTL; silme talebinde hemen |
| Denetim günlüğü (ayrı tablo) | maskelenmiş; kısaltılmış IP, tarayıcı | Güvenlik, ispat | (ç), (f) | 10 yıl (TTL) | TTL siler |
| Uygulama logları (CloudWatch) | maskelenmiş | İşletim | (f) | 30 gün | Silinir |

Yurt dışına aktarım: AWS (eu-north-1, Stockholm), Meta (WhatsApp Cloud API), Cloudflare (web dağıtımı). Dayanak (standart sözleşme, Kurul bildirimi) Adım 12'de tamamlanacak.
