# Runbook — Kişisel veri ihlali: Kurul'a 72 saat içinde bildirim (TASLAK)

> **Taslak.** Hukuki inceleme (yol haritası Adım 12) ile kesinleşecek. KVKK m.12/5 ve Kurul'un 2019/10 sayılı kararı: veri sorumlusu ihlali öğrendiği andan itibaren **gecikmeksizin ve en geç 72 saat içinde** Kurul'a, ilgili kişilere ise makul en kısa sürede bildirir. Sitelerde veri sorumlusu **site yönetimidir** (K6); YÖNESİST veri işleyen olarak ihlali **gecikmeksizin** ilgili site yönetimlerine bildirir ve bildirimin hazırlanmasına destek olur (veri işleme sözleşmesi). Platformun kendi verileri (demo talepleri, platform kullanıcıları) için YÖNESİST veri sorumlusudur ve bildirimi kendisi yapar.

## 0. Saat 0 — tespit
- [ ] Olayı kaydet: tespit zamanı (UTC + İstanbul), tespit eden, ilk belirti (alarm, kullanıcı şikâyeti, dış bildirim). **72 saat bu andan başlar.**
- [ ] Olay sorumlusu ata (platform teknik lideri) ve kapalı bir iletişim kanalı aç.
- [ ] Kanıtları koru: CloudTrail, API Gateway / Lambda logları, WAF logları, denetim zinciri (`audit` tablosu). Log saklama 30 gün: gerekiyorsa ilgili log gruplarını hemen S3'e dışa aktar.

## 1. İlk 4 saat — sınırla
- [ ] Sızıntı kaynağını kapat: şüpheli IAM anahtarını devre dışı bırak, Cognito kullanıcısını `admin-disable-user`, WAF'ta IP / kural engeli, gerekirse ilgili API rotasını kapatan acil dağıtım.
- [ ] Gizli bilgiler etkilendiyse döndür: Secrets Manager (WhatsApp / Meta, e-posta, OTP), Cognito uygulama istemcisi, S3 imzalı URL'ler 5 dakikada düşer.
- [ ] Veri bütünlüğü şüphesi varsa denetim zinciri doğrulaması (`ledger_audit` işi / `AuditChainBroken` metriği) ve gerekirse PITR (docs/runbooks/pitr-restore.md).

## 2. İlk 24 saat — kapsamı belirle
- [ ] Etkilenen siteler (`apartmentId` listesi) ve kişi sayısı (yaklaşık da olsa).
- [ ] Etkilenen veri kategorileri — envanterden işaretle (docs/kvkk-veri-envanteri.md): kimlik (ad), iletişim (telefon, e-posta), daire / malik-kiracı bilgisi, mali (aidat, ödeme, IBAN), görsel (arıza fotoğrafı, dekont), güvenlik (kapı / plaka kayıtları). Özel nitelikli veri tutulmaz; varsa ayrıca belirt.
- [ ] Olası sonuçlar (kimlik avı, dolandırıcılık riski vb.) ve alınan önlemler.
- [ ] Veri işleyen sıfatıyla: etkilenen **her site yönetimine** yazılı bildirim (e-posta + uygulama içi duyuru), içerik: ne oldu, hangi veri, ne zaman, alınan önlemler, irtibat kişisi. Bildirim saatini kaydet.

## 3. 72 saate kadar — Kurul bildirimi
- [ ] Bildirimi veri sorumlusu yapar: site yönetimi adına (yönetimin talimatı / yetkisiyle) ya da platform verisi için YÖNESİST. Kurul'un "Veri İhlali Bildirim Formu" ile (kvkk.gov.tr) yapılır.
- [ ] Formdaki başlıca alanlar: ihlalin başlangıç / tespit zamanı, nasıl gerçekleştiği, etkilenen kişi ve kayıt sayısı, veri kategorileri, olası sonuçlar, alınan / alınacak önlemler, irtibat kişisi, ilgili kişilere bildirim yapılıp yapılmadığı.
- [ ] Bilgilerin tamamı henüz yoksa 72 saati kaçırma: eldeki bilgiyle bildir, eksikleri **gecikme gerekçesiyle** sonradan tamamla.
- [ ] Gönderim kanıtını (ekran görüntüsü / KEP) olay kaydına ekle.

## 4. İlgili kişilere bildirim (makul en kısa süre)
- [ ] Etkilenen kişilere sade dilde bildirim: ne oldu, hangi verileri, ne yapmaları önerilir (şüpheli arama / mesajlara dikkat, şifre / telefon doğrulaması), irtibat. Kanal: e-posta / SMS / uygulama içi duyuru; erişilemeyenler için site panosu (yönetim).
- [ ] Bildirimlerde başka kişilerin verisini paylaşma (toplu e-postada gizli alıcı).

## 5. Kapanış
- [ ] Kök neden analizi ve kalıcı düzeltme (kod, IAM, WAF, süreç).
- [ ] Olay kaydı: zaman çizelgesi, kararlar, bildirim kanıtları, alınan önlemler. Kurul talep ederse sunulmak üzere saklanır (ihlal envanteri).
- [ ] Veri envanteri ve bu runbook'u güncelle; gerekiyorsa aydınlatma metnini (hukuki-metin-guncelleme.md).

## İletişim listesi (doldurulacak)
- Platform olay sorumlusu: [ad, telefon]
- Hukuk danışmanı: [ad, telefon]
- KVKK irtibat kişisi (VERBİS): [ad, e-posta]
