# Runbook — KVKK saklama süreleri, anonimleştirme ve başvuru yanıtı

Kapsam: Adım 8-4 / 8-5. Günlük `privacy_retention` işinin izlenmesi, yöneticinin elle anonimleştirmesi, KVKK başvurularının (m.11 / m.13) 30 gün içinde yanıtlanması. Veri sorumlusu **site yönetimidir**; YÖNESİST veri işleyendir (K6). Bu runbook platform operasyonu ve yöneticiye destek içindir; hukuki görüş yerine geçmez.

## 1. Kurallar (tek kaynak `packages/shared/src/legal/retention.ts`, API kopyası `apps/api/src/modules/privacy/catalog.ts`)
| Veri | Süre | Nasıl |
| --- | --- | --- |
| Ayrılan kişinin telefon / e-posta / giriş hesabı / bildirim tercihi | Ayrılıştan 90 gün (bakiye 0 ise) | `person.anonymized` stage=contact; Cognito hesabı başka sitede güncel yetki yoksa silinir |
| Ayrılan kişinin adı | Son mali hareketten 10 yıl (bakiye 0 ise) | Ad `Anonim kişi · XXXXXX` olur; defter / makbuz bağı anonim kimlikle sürer |
| Kapı giriş-çıkış, misafir, kurye kayıtları | 1 yıl | `ttl = şimdi` ile işaretlenir, DynamoDB TTL siler |
| WhatsApp davet kayıtları | 1 yıl | Aynı yol |
| Kapanan arıza talebinin fotoğrafları | Kapanıştan 2 yıl | S3'ten silinir; sürümlü kovada eski sürüm 90 günde düşer; talebe `photosPurgedAt` yazılır |
| Mali kayıtlar (defter, makbuz, denetim) | Silinmez (VUK / TTK 10 yıl) | Kişi bağı anonim kimlikle kalır |

Bakiyesi sıfır olmayan kişiye **hiçbir otomatik aşama uygulanmaz** (alacak takibi meşru menfaat / sözleşme). Platform yöneticisi Cognito'dan asla silinmez.

## 2. Günlük iş (`privacy_retention`, her gün 04:40 İstanbul)
- Akış: EventBridge Scheduler → `scheduled-jobs` kuyruğu → scheduler-worker. Site başına çalışır; pasif ve kurulumdaki siteler dahil. Site başına tur sınırı 2.000 kayıt (ilk çalışmada birikenler sonraki gecelere yayılır). İş idempotenttir; kesintide ertesi gece kaldığı yerden devam eder.
- Değişiklik olan sitede tek denetim kaydı: `privacy.retention_run` (yalnızca sayılar). Kişi başına `person.anonymized` (aşama, mod, gerekçe; kişisel veri yok).
- İzleme: scheduler-worker loglarında `job=privacy_retention` sonuçları (`contactErased`, `anonymized`, `gateExpired`, `invitesExpired`, `ticketPhotosPurged`, `failed`).
- `failed > 0`: logdaki hata metnine bak. Tipik nedenler: sürüm çakışması (kişi aynı anda düzenlendi; ertesi gece tekrar dener), S3 / Cognito izin hatası (Terraform `PrivacyLoginErasure` / `PrivacyTicketPhotoPurge` politikalarını kontrol et). Aynı kişi 3 gece üst üste başarısızsa elle incele.
- Elle tetikleme (dev / acil): scheduler kuyruğuna `{"job":"privacy_retention","scheduledTime":"<ISO>"}` veya tek site için `"apartmentId":"<id>"` ekleyerek mesaj gönder.

## 3. Elle anonimleştirme (silme başvurusu)
Yönetici: Ayarlar → **Ayrılan kişiler ve saklama süreleri** → kişi → **Anonimleştir**.
1. Önizleme engelleri gösterir: güncel daire / ekip rolü (önce taşınma veya rol bitişi kaydedilir), sıfır olmayan bakiye (önce tahsil / kapatma), zaten anonim.
2. Gerekçe (en az 10 karakter; ör. "KVKK silme başvurusu 2026/12, başvuru no …") ve onay ifadesi `ANONİMLEŞTİR` yazılır.
3. Sunucu önizleme jetonunu yeniden doğrular; arada kayıt değiştiyse 409 → önizleme yenilenir.
4. Sonuç denetim günlüğüne `person.anonymized` (mode=manual) olarak yazılır. **Geri alınamaz.**

Engelli durumlar (ör. borcu olan kişinin silme talebi): başvuru "Reddedildi (gerekçeli)" ile yanıtlanır — gerekçe: alacak takibi için hukuki yükümlülük / meşru menfaat; borç kapanınca otomatik silme başlar.

## 4. KVKK başvurusu yanıtı (30 gün)
- Başvuru yolları: sakin uygulamada **Hesabım → Kişisel verilerim → Başvuru**; uygulama dışı (e-posta, KEP, dilekçe) başvurular platform tarafından **Platform → Hukuki Metinler → KVKK başvuruları → Uygulama dışı başvuru ekle** ile, başvurunun ulaştığı tarih girilerek kaydedilir (süre o günden işler).
- Yanıtlayan site yönetimidir: Ayarlar → **KVKK başvuruları** → Yanıtla (İnceleniyor / Yanıtlandı / Reddedildi; sonuçlandırmada en az 10 karakter yanıt). Yanıt başvuru sahibine uygulamada görünür.
- Başvuru türüne göre:
  - **Bilgi / erişim:** sakin kendi verisini **Verilerimi indir** (PDF + JSON, günde 3) ile alabilir; yanıtta buna yönlendir.
  - **Düzeltme:** Kişiler ekranından düzelt, yanıtta ne düzeltildiğini yaz.
  - **Silme:** bölüm 3.
  - **İtiraz / diğer:** gerekirse hukuk danışmanına sor; süreyi kaçırma.
- Süre takibi: 20. günden itibaren yönetici ekranında ve platform listesinde uyarı; 30. günde `PrivacyRequestsOverdue` metriği → CloudWatch alarmı `<stack>-privacy-requests-overdue` → alerts SNS. Alarm gelirse platform, logdaki (`msg=privacy_requests_overdue`) site / başvuru kimliğiyle site yöneticisine hemen ulaşır.

## 5. Doğrulama sorguları
- Kişi kaydı: `PERSON#<userId>` öğesinde `contactErasedAt` / `anonymizedAt`; `email` / `phone` alanı yok.
- Cognito: `aws cognito-idp admin-get-user --user-pool-id <pool> --username <sub>` → `UserNotFoundException` (başka sitede yetkisi yoksa).
- Denetim zinciri: Platform → Denetim, `person.anonymized` / `privacy.retention_run`.
