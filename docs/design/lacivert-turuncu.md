# Tasarım yönü: "Lacivert ve turuncu" (15.12.2026)

`sicak-sade.md`'nin yerini alır. O tur yalnızca tonları kaydırmıştı (zemin `#fafafa` → `#faf8f5`,
turkuaz `#007a80` → `#00757a`); yapı aynı kaldığı için ekranlar kullanıcıya "hiç değişmemiş" göründü.
Bu tur markanın kendi renklerine ve görünür yapı değişikliklerine dayanır.

## Nereden geldi

- `ui-ux-pro-max` skill'i: ürün araması (Real Estate/Property → "Trust Blue + accents") ve tipografi
  araması ("Friendly SaaS" → Plus Jakarta Sans). İlk `--design-system` önerileri (OLED koyu tema +
  Fira Code; cam efekti + Cinzel) yaşlı sakinlerin de kullandığı bir yönetim paneline uymadığı için
  alınmadı.
- Logo: lacivert `#122a4e`, turuncu `#fc7200`, turkuaz `#00aeb4`.

## Tokenlar (web `apps/web/src/styles/theme.css`, mobil `apps/mobile/src/theme/tokens.ts`)

| Rol | Açık | Koyu | Not |
| --- | --- | --- | --- |
| Zemin | `#f4f6fa` | `#0b1324` | serin gri / gece mavisi |
| Kart | `#ffffff` | `#121c31` | `rounded-2xl`, lacivert tonlu gölge |
| Birincil düğme | `#c24e00` | `#ff8a3d` | beyaz metin 4.8:1 / koyu metin 8.1:1 |
| Vurgu (bağlantı, seçim, odak) | `#1f4f99` | `#8fb4ff` | yüzeyde 8.0:1 / 8.2:1 |
| Bant (yan menü, giriş paneli, mobil üst çubuk) | `#122a4e` | `#08101f` | beyaz 14.3:1, `band-muted` 8.0:1, `band-accent` 6.8:1 |
| Meta metin | `#5b6780` | `#a3afc4` | zeminde 5.3:1 / 8.4:1 |

Yazı tipi: Plus Jakarta Sans (web `@fontsource-variable/plus-jakarta-sans`, mobil
`@expo-google-fonts/plus-jakarta-sans`). Grafik serileri değişmedi (tahsilat turkuaz).

## Yapı değişiklikleri

- **Yan menü** (yönetim ve sakin, masaüstü): koyu lacivert bant, grup başlıkları, aktif öğede
  turuncu çizgi + açık zemin; yönetimde altta aktif site / rol kartı. Mobil çekmece açık zeminde kalır
  (`SideNav tone`).
- **Giriş ekranı** (geniş ekran): solda lacivert panel (başlık, dört özellik, ince ızgara), sağda form.
- **Gösterge kartları** (`Kpi`): sağ üstte renkli ikon kutusu, büyük kalın değer.
- **Sakin alt sekmeleri** (web, telefon): aktif sekmede ikonun arkasında açık mavi hap.
- **Mobil uygulama**: lacivert üst çubuk, beyaz başlık ve logo; geliştirme etiketi bant renklerinde.

## Açık konular (önceki turdan devralındı)

- Sakin ana sayfasında borç gecikmişken iki turuncu düğme ("Online öde" ve "Arıza bildir")
  yan yana; "Arıza bildir"in birincil olması adım 4b kararı ve testle korunuyor.
- Aynı kayıt yöneticide "Arıza & Bakım", sakinde "Arıza / Talep" / "Talepler" adıyla geçiyor.
