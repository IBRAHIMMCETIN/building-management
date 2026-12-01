# Runbook — Yeni site kurulumu (Adım 6, platform operatörü)

Kapsam: platform yöneticisinin yeni bir siteyi boş hâlden canlıya alması. Uygulama içi karşılığı: Platform → Apartmanlar → **"Yeni site kur"** ve sitede **`/admin/kurulum`** kontrol listesi. Bu belge pilot (Adım 10) sırasında da kullanılır.

## 0. Ön koşullar
- Platform hesabı `platform_admin` grubunda, TOTP açık; Cognito giriş modunda (mock giriş modunda kurulum bağlamı yok).
- Sitenin bilgileri: ad, tür, il / ilçe (listeden), açık adres, mali yıl başlangıcı, blok adları, ilk yöneticinin adı ve e-postası.
- Daire / kişi / bakiye verisi toplu aktarım Excel şablonunda (Kişiler sayfasında **giriş telefonu zorunlu**).
- Sakinlere WhatsApp daveti gidecekse: `auth.phoneOtp` açılacak; canlıda `yonesist_davet` ve `yonesist_numara_degisti` şablonları **Meta onaylı** olmalı (dev'de `whatsapp_template_mode = "test"` → `hello_world`; bkz. `whatsapp-meta-test-numarasi.md`).

## 1. Siteyi aç (6-1)
1. Platform → Apartmanlar → **Yeni site kur**: site bilgileri (il ve ilçe listeden seçilir; ilçe yalnızca seçilen ilin), bloklar, isteğe bağlı ilk yönetici daveti, özet → **Siteyi oluştur**.
2. Site **kurulum aşamasında** ve **sade modda** açılır. Sonuç ekranında yönetici davetinin durumu görünür; "gönderilemedi" ise Ayarlar → Yönetim ekibi'nden yeniden davet edin.
3. Gerekirse **Özellikleri ayarla** (ör. `auth.phoneOtp`, `channels.whatsapp`).
4. **Kuruluma geç**: platform hesabı o sitede geçici yönetici olur. Üstte "Kurulum modu" bandı görünür; yaptığınız her işlem sitenin denetim günlüğüne yazılır.

## 2. Kontrol listesini doldur (6-2)
`/admin/kurulum` (menüde **Kurulum**). Adımlar veriden kendiliğinden işaretlenir:

| Adım | Nasıl tamamlanır | Boş geçilebilir mi |
| --- | --- | --- |
| Bloklar ve daireler | Toplu aktarım | Hayır |
| Kişiler ve mülkiyet | Toplu aktarım (Kişiler) | Gerekçeyle (maliki bilinmeyen daire) |
| Açılış bakiyeleri | Toplu aktarım (Bakiyeler, devir tarihiyle) | Gerekçeyle |
| Hesap planı | Ayarlar; "Gözden geçirdim" | Onayla |
| Aidat planı + son ödeme günü + gecikme | Bu sayfadaki kart | Gerekçeyle |
| Banka hesabı (IBAN) | Ayarlar; sakinlere görünür IBAN | Gerekçeyle |
| Yönetici | Platform yetkisi dışında en az bir yönetici | Hayır |
| Sakinlere WhatsApp daveti | Davet kartı (aşağıda) | İsteğe bağlı |

- Kurulum süresince: zamanlanmış site işleri (otomatik aidat, gecikme tazminatı, hatırlatma, taksit, bakım / arıza, abonelik) **çalışmaz**, sakinlere **hiçbir bildirim gitmez**, Toplu Aktarım sade modda da açıktır. Bu yüzden bakiyeler ve aidat planı rahatça düzeltilebilir.
- Onaylanan adım gerekçe notuyla denetime yazılır; "Geri al" ile yeniden açılır.

## 3. Sakinleri davet et (6-5)
1. `auth.phoneOtp` açık olmalı (kapalıysa kart uyarır).
2. Kartta özet: sakin, davet edildi, giriş yaptı, şimdi davet edilebilir. Beyan kutusunu (sakinlerin bilgilendirildiği) işaretleyin → **Davet gönder**. 50'şer kişilik istekler, kalan bitene kadar otomatik sürer.
3. Kurallar: kişi başına 7 günde en fazla 1 davet; giriş yapmış kişiye davet gitmez; günlük WhatsApp kotası dolarsa kalanlar ertesi güne ertelenir ("Sırada").
4. Durumlar: Gönderildi → Teslim edildi / Okundu → **Giriş yaptı**. "Gönderilemedi" için numarayı Daireler → Giriş telefonları'ndan düzeltin (eski numaraya "numaranız değişti" bilgisi gider).
5. Adım, en az bir davet gidince **veya** giriş telefonu olan herkes zaten giriş yapmışsa kendiliğinden tamamlanır.

## 4. Kurulumu tamamla (6-3)
1. Zorunlu adımlar tamam olunca sayfanın altında "Bilgileri kontrol ettim" → **Kurulumu tamamla**.
2. Tek işlemde: site canlıya geçer, sitedeki tüm platform kurulum yetkileri biter (denetim `site.setup_completed`). Platform hesabı otomatik olarak platform paneline döner; açık kalan eski oturumlar bir sonraki istekte reddedilir.
3. Bundan sonra zamanlanmış işler ve bildirimler başlar; Toplu Aktarım sitenin kendi ayarına döner. **Geri alınamaz**: kurulum moduna dönüş yoktur; sonraki düzeltmeler normal yönetici ekranlarından (ters kayıtla) yapılır.

## 5. Platformdan izleme (6-4)
Platform → Apartmanlar'da kurulumdaki her site için "Kurulum x/8 · daire · kişi · davet" satırı, yönetici yoksa uyarı, hazırsa **Tamamlanabilir** rozeti. Yalnızca sayılar gösterilir; kişisel veri yoktur.

## 6. Sorun giderme
- **Kurulum bandı / menü görünmüyor:** oturumdaki bağlam kurulum sitesi değil (Platform → "Kuruluma geç" ile yeniden seçin) ya da kurulum tamamlanmış.
- **Aidat kartında "Ayarlar bu arada değişti":** başka bir sekmede değişiklik yapılmış; güncel hâl yüklenir, tekrar kaydedin.
- **Davet gitmiyor:** `auth.phoneOtp` kapalı (403), WhatsApp sağlayıcısı kapalı (503), kota dolmuş (Sırada) ya da şablon onaysız (`http_400_132001`, notification / API logları). dev'de `msg=whatsapp_template_test_mode` logunda asıl şablon görünür.
- **"Kurulumu tamamla" pasif:** listede kırmızı (zorunlu) adım var; en sık neden platform yetkisi dışında yönetici olmaması.

## 7. Denetim izi
`site.setup_started`, `apartment_role.create` (`setupGrant`), `site.setup_step_confirmed` / `_reopened`, `person.whatsapp_invite` (beyan sürümü ve metniyle), `auth.phone_changed`, `site.setup_completed`. Sitenin Denetim Günlüğü ekranından izlenir.
