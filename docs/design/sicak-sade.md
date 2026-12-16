# Tasarım dili: "Sıcak ve sade" (Aralık 2026)

> **Yerini aldı:** [lacivert-turuncu.md](lacivert-turuncu.md) (15.12.2026). Aşağısı tarihçe.


Web (`apps/web`) ve mobil (`apps/mobile`) için ortak görsel dil. Değerlerin tek kaynağı
`apps/web/src/styles/theme.css`; mobil karşılığı `apps/mobile/src/theme/tokens.ts`.

## Kararlar

- **Renk:** kırık beyaz zemin `#faf8f5`, sıcak gri nötr skala, turkuaz birincil `#006d70`
  (beyazla 6,1:1), metin vurgusu `#00757a`, seçili yüzey `surface-accent` `#e6f3f2`.
  Lacivert `#122a4e` ve turuncu `#d95f00` yalnızca marka öğelerinde. Form alanı sınırı
  `#8f887e` (zeminde 3,3:1).
- **Yazı:** Source Sans 3 (web: `@fontsource-variable/source-sans-3`, mobil:
  `@expo-google-fonts/source-sans-3`); tutarlarda eş genişlikli rakam.
- **Geometri:** alan ve düğme 12, kart 20, diyalog 24 köşe yarıçapı; sıcak, yumuşak gölgeler;
  düğme en az 44 px (web `h-11`), mobilde dokunma alanı 48 pt.
- **Kabuk:** gruplu kenar menü (Operasyon / İletişim / Yönetim; platformda Ödemeler / Abonelik /
  Platform), aktif öğe açık turkuaz zemin + soldaki çizgi + kalın etiket (`layouts/SideNav.tsx`).
- **Bileşenler:** satır işlemleri tek görünür işlem + `⋯` menüsü (`components/ui/ActionMenu.tsx`,
  yerel popover API); seçili filtre çipi onay işareti taşır; boş durum = bir cümle + tek işlem.
- **Sıradaki adım bandı:** Genel Bakış'ta ayın aidatı oluşturulmadıysa tek cümle + "Aidat oluştur"
  (`pages/admin/dashboard/DuesReminder.tsx`).

## Dış inceleme (ChatGPT, Codex CLI üzerinden)

- 1. tur: mevcut ekranlar (web 10 ekran) → bulgular ve tasarım sistemi önerisi; bu belgedeki
  kararlar oradan geldi.
- 2. tur: uygulanan hal (web 8 + mobil 5 ekran) → **8/10**. Uygulananlar: mobilde yapılandırma
  metni yalnız geliştirmede, kapı kodu yer tutucusu "Örn.", grafik etiketleri 12 px, web girişte
  seçili yöntem mobil ile aynı turkuaz, `⋯` tetikleyicisi 40 px, web önizlemede sekme etiketleri.

## Açık kalanlar (karar bekliyor)

- Sakin ana sayfasında borç gecikmişken en güçlü düğme "Arıza bildir" (Adım 4b kararı, testle
  korunuyor). İnceleme önerisi: borç kartının altına "Havale / EFT bilgilerini gör", "Arıza
  bildir" ikincil.
- Genel Bakış'ta aidat eksikken başlıktaki "Aidat oluştur" ile bandın tekrarı; Arıza panosu boşken
  sağ üstteki "Yeni talep" ile boş durumdaki "İlk talebi aç" tekrarı.
- Sakin talep kartında "Çözüldü" + "Onayınızı bekliyor" çift rozeti → tek rozet önerisi.
- Ad birliği: yönetici "Arıza & Bakım", sakin "Arıza / Talep" ve "Talepler" (CONTEXT.md'de karar).
- Giriş ekranındaki mock/demo hesap bloğu (yalnız yerel geliştirme) katlanabilir yapılabilir.
