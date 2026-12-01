# Runbook — Hukuki metin güncelleme (KVKK, gizlilik, kullanım koşulları, veri işleme sözleşmesi)

Kapsam: avukat incelemesinden (yol haritası Adım 12) gelen kesin metnin veya bir taslak düzeltmesinin yayımlanması. Metinler veritabanında değil, **tek kaynak** `packages/shared/src/legal/documents.ts` dosyasındadır; saklama süreleri `packages/shared/src/legal/retention.ts`'tedir. Sayfa bileşenleri metin içermez.

## 1. Değişikliğin türünü belirle
| Tür | Örnek | `version` | `reacknowledge` |
| --- | --- | --- | --- |
| Esaslı değişiklik | Yeni işleme amacı, yeni alıcı, saklama süresi, hak / başvuru yolu | Yükselt | `true` (kullanıcılardan yeniden "Okudum" / "Kabul ediyorum" istenir — Adım 8-2) |
| Yazım / biçim düzeltmesi | Yazım hatası, cümle sadeleştirme | Yükselt | `false` |
| Kesinleşme | Avukat onaylı metin | Yükselt | Esaslı fark varsa `true` |

## 2. Dosyada yapılacaklar (`documents.ts`)
1. İlgili metnin `sections` / `summary` alanlarını güncelle. Köşeli parantezli yer tutucuları (`[Hizmet sağlayıcı şirketin unvanı]` vb., `LEGAL_PROVIDER`) şirket bilgileriyle doldur.
2. `version`: `YYYY-MM-DD-<taslak|kesin>-<n>` (ör. `2027-03-15-kesin-1`); `updatedAt`: aynı tarih.
3. `status`: avukat onaylıysa `'final'` (taslak uyarısı her yerde kendiliğinden kalkar).
4. `reacknowledge` ve `changeNote` (bu sürümde ne değişti, sade dil).
5. `LEGAL_DOCUMENT_HISTORY[<anahtar>]` dizisinin **başına** yeni sürümü ekle; eski kayıtları **silme** (okundu / kabul kayıtları hangi sürüme ait olduğunu buradan gösterir). Her kayıtta `material` alanı vardır: esaslı değişiklikte `true`. `acceptedLegalVersions(key)` güncel sürümden geriye ilk esaslı sürüme kadar olan sürümleri "hâlâ geçerli onay" sayar; yani yalnızca yazım düzeltmesi yapılmışsa kullanıcılardan yeniden onay istenmez.
6. KVKK aydınlatma metni değiştiyse: `KVKK_ACCEPTED_VERSIONS` başına yeni sürümü ekle ve **aynı listeyi** API'de `apps/api/src/modules/demo-requests/schema.ts` → `KVKK_VERSIONS` olarak güncelle (parite testi). En eski sürüm, açık sekmelerden gelen demo talepleri için birkaç gün listede kalabilir, sonra çıkarılır.
7. **API kopyası** (`apps/api/src/modules/privacy/catalog.ts`; API ortak paketi import etmez): `LEGAL_CATALOG[<anahtar>]` içinde `version` ve `acceptedVersions` (= `acceptedLegalVersions(key)`), kitle / onay türü değiştiyse `requiredFor` / `acknowledgement`; pano duyurusu değiştiyse `BOARD_NOTICE` (= `KVKK_BOARD_NOTICE`). Parite testi `apps/api/test/adim8-privacy-parity.test.ts` farkı yakalar. KVKK sürümü değişince pano PDF'i bir sonraki indirmede kendiliğinden yeniden üretilir (önbellek anahtarı sürümü içerir).
8. Saklama süresi değiştiyse yalnızca `retention.ts` (`RETENTION_DAYS`, `RETENTION_RULES`); aydınlatma metnindeki madde listesi oradan üretilir. API'deki saklama işi `catalog.ts` → `RETENTION_DAYS` kopyasını kullanır; ikisini birlikte değiştir (parite testi). Süre kısaldıysa ilk gece birikmiş kayıtlar işlenir (site başına tur sınırı 2.000 kayıt; kalan ertesi geceye).

## 3. Doğrula ve yayımla
1. `npm run typecheck`, `npm test -w @bm/shared -- legal`, `npm test -w @bm/web -- legal Legal`, `npm test -w @bm/api -- demo-requests adim8-privacy`.
2. Normal dağıtım (web + API). Tanıtım sayfasındaki `/kvkk`, `/gizlilik`, `/kullanim-kosullari` ön-render ile yenilenir.
3. Kontrol: Platform → **Hukuki Metinler** (durum, sürüm, geçmiş), yönetici Ayarlar → **KVKK ve metinler**, tanıtım sayfası metinleri. Kesinleşmede platform panelindeki "Hukuki metinler taslak" bandı kaybolmalı.
4. Esaslı değişiklikte: test sakin / yönetici hesabıyla giriş yap → tam ekran özet yeniden gelmeli; "Okudum, devam et" sonrası Platform → Hukuki Metinler'deki site oranları sıfırdan artmaya başlar (yalnızca geçerli sürümler sayılır). Gerekirse yöneticilere yeni pano duyurusunu asmalarını hatırlat.

## 4. Notlar
- Davet e-postası ve toplu aktarım / WhatsApp davet beyanı metinleri sürümlüdür (`IMPORT_PRIVACY_NOTICE_VERSION`, `INVITE_ATTESTATION_VERSION`); aydınlatma metni esaslı değişirse bu beyan metinlerini de gözden geçir.
- Metin hiçbir ekrandan düzenlenmez; her değişiklik sürümlü ve gözden geçirilmiş olarak dağıtımla gelir.
- Veri sorumlusu: site yönetimi; veri işleyen: hizmet sağlayıcı (karar K6). Bu ayrım metinlerde ve veri işleme sözleşmesinde korunur.
