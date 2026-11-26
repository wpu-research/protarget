# Tech-Spec: playout-import-enable

Story `playout-import-enable` (branch `story/playout-import-enable`). Durum: CR-1 bulguları düzeltildi, yeniden review bekliyor. **Migration yok.**

## Amaç
Tek gemi ekranı için oynatma (playout) → gösterim hattını uçtan uca kullanılabilir yapmak: CMS oynatma dışa aktarımı → içe aktarma → admin kampanya planı / Gösterim sekmesi / portal başlığı.

## ÖNEMLİ VARSAYIM
Hedef CMS iiSignage² için **API erişimi ve gerçek dışa aktarım örneği yok**. Sütun adları (`Screen ID, Campaign, Start Time, Duration, Plays`), zaman biçimi ve ekran kimliği anlamı **varsayımdır ve doğrulanmalıdır**. Bu yüzden eşleme yapılandırılabilir; gerçek dosya geldiğinde yalnız profil değerleri değişir, kod değişmez. Doğrulama listesi: (1) ekran sütunu CMS'in hangi kimliğini taşıyor, (2) zaman dilimi/biçim, (3) süre birimi, (4) satır = tek oynatma mı toplu sayaç mı, (5) kampanya/kreatif başvurusu Protarget kodlarıyla örtüşüyor mu, (6) satır kimliği var mı.

## Denetim: import ile kampanya rakamları arasında eksikler
| Boşluk | Durum |
|---|---|
| Delivery import yalnız genel Protarget sütunlarını biliyordu; CMS dışa aktarımı için eşleme yoktu | Çözüldü: `delivery-mapping.ts` |
| Ekran eşleme: `ScreenExternalMapping` içe aktarmada hiç kullanılmıyordu (yalnız `screen_code`) | Çözüldü: ekran kodu ya da CMS başvurusu (`connector` + `externalInventoryId`) |
| Admin kampanya planı yalnız planlanan değerleri gösteriyordu; teslim, %, kalan/fazla yoktu | Çözüldü: `PlanDeliveryPanel` (genel sekme, plan altında) |
| Veri yokken "neden boş / nereden alınır" belirsizdi | Çözüldü: `NoPlayoutData` (panel + Gösterim sekmesi) → `/admin/addons/proofOfPlay` |
| Gösterim sekmesi ve portal başlığı | Boşluk yok: ikisi de `reporting` servisinin aynı `deliveryRecord` toplamını kullanır; içe aktarılan kayıtlar kendiliğinden yansır. Portal kodu değişmedi (ham oynatma/çarpan portala girmez, testler geçer). |
| Ön koşul: kampanya yayına alınmış (`launchedAt`) olmalı | Mevcut kural (`CAMPAIGN_NOT_LAUNCHED`); boş durum metni bunu söyler |

## Eşleme profili (CSV)
- Tipler/varsayılan: `packages/shared/src/delivery.ts` (`PlayoutMappingProfile`, `IISIGNAGE_PLAYOUT_PROFILE`). Saf dönüştürücü: `apps/api/src/modules/delivery/delivery-mapping.ts`.
- API: `POST /delivery/imports/preview` ve `/delivery/imports` gövdesine isteğe bağlı `mapping`. Yoksa dosya genel sütunlarla (`campaign_code, screen_code, ...`) okunur (eski davranış). `DECLARED_IMPRESSION` ile `mapping` 400.
- `mapping` alanları: `columns{screen,startTime,campaign,creative,duration,count,externalId}` (başlık adları, büyük/küçük harf duyarsız), `campaignCode` (sütun yoksa tüm satırlar için), `screenMatch` (`EITHER|CODE|CMS_REFERENCE`), `connector` (varsayılan `iisignage`), `timestampFormat` (`ISO|EPOCH_SECONDS`), `utcOffset` (saat dilimsiz zamanlar için, `Z`/`+03:00`) ya da `timeZone` (IANA, ör. `Europe/Istanbul`, yaz saatini uygular; verilirse `utcOffset`'e üstündür; var olmayan yerel saat = DST boşluğu reddedilir, tekrarlanan saat ilk oluşuma gider), `durationUnit` (`SECONDS|MILLISECONDS`).
- Varsayılan sütunu kapatmak için `columns: { x: null }` (ör. `count: null` → her satır 1 oynatma); `undefined`/boş değer varsayılanı korur. Servise çözümlenmiş profil değil **ham `mapping`** geçer: varsayılan olup dosyada olmayan sütun yok sayılır, çağıranın adlandırdığı sütun yoksa hata.
- `campaignCode` yalnız dosyada kampanya sütunu yokken geçerli; her ikisi birden (sütun dosyada var ya da açıkça adlandırılmış) `MAPPING_CAMPAIGN_CONFLICT` ile reddedilir, sessiz öncelik yok.
- Zaman ayrıştırma katı: gerçek takvim tarihi (31 Şubat reddedilir), saat 0-23/dakika/saniye 0-59, saniyeden sonra yalnız kesir (ms'e kesilir) ve isteğe bağlı bölge; `MAPPING_INVALID_OFFSET` geçersiz IANA adını da kapsar.
- Ekran aramaları silinmiş ekranları (`deletedAt`) hariç tutar (kod ve CMS eşlemesi).
- Önizleme `firstPlayedAtUtc` döner (ilk çözümlenen satırın UTC zamanı).
- Varsayılan profilin isteğe bağlı sütunu (`Duration`, `Plays`) dosyada yoksa yok sayılır; **açıkça verilen** sütun dosyada yoksa hata (yazım hatası sessizce "her satır 1 oynatma" üretmesin). `count` yoksa satır = 1 oynatma. `creative` varsayılan profilde kapalı (CMS kreatif adı Protarget kreatif koduyla genelde eşleşmez; verilirse kampanyadaki kodla eşleşmelidir).
- Akış: dosya → ekran başvuruları tek sorguyla aranır → genel CSV'ye çevrilir (satır numaraları özgün dosyayla aynı kalır; reddedilen satır boş satır olur) → mevcut `parseDeliveryCsv` + `resolveDeliveryRows`. Tüm doğrulama, tekilleştirme ve "hata varsa hiçbir şey yazılmaz" kuralı aynen geçerli.
- Eşleşmeyen satırlar: satır hata kodu `SCREEN_UNMATCHED` (ayrıca `SCREEN_AMBIGUOUS`, `INVALID_VALUE`, `MAPPING_MISSING_COLUMN`, `MAPPING_INVALID_OFFSET`, `MAPPING_NO_CAMPAIGN`); önizlemede `unmatchedScreens` (tekil başvurular, en çok 50). Hata varsa içe aktarma reddedilir, önizleme düzeltilecek satırları listeler.
- Tekrar (idempotency): dedupe anahtarı değişmedi (kaynak+kampanya+ekran+kreatif+saniye+`externalId`). Aynı dosya SHA ile reddedilir; eşlemeli dosyada SHA içeriğe ek olarak kanonik (çözümlenmiş, anahtar sıralı) eşlemeyi kapsar, böylece aynı baytlar başka saat dilimiyle yeniden içe aktarılabilir (eşlemesiz dosyada hash değişmedi); çakışan dosyalardaki aynı oynatma "duplicate" sayılır; aynı anahtarda farklı rakam `CONFLICTING_DUPLICATE`. Eşleme deterministiktir.
- UI: Delivery içe aktarma formunda "CMS dışa aktarımı" kutusu (saat dilimi/UTC farkı **zorunlu, varsayılan yok** + sabit kampanya kodu; `+03:00`/`Z` biçimi `utcOffset`, diğerleri IANA `timeZone` olarak gönderilir; önizleme ilk çözümlenen UTC zamanını gösterir). Sütun adı geçersiz kılma yalnız API'dedir (gerçek biçim bilinince UI'ya taşınabilir).

## Admin: plana göre teslimat (`PlanDeliveryPanel`)
Veri `GET /reports/campaigns/:id/impressions` (reporting eklentisi, yalnız ADMIN) — API'ye yeni uç eklenmedi. Kaynaklar ayrı satır, toplanmaz.
- Oynatma kaynakları (CMS_VERIFIED, OPERATOR_DECLARED): teslim = gerçek oynatma; % ve kalan/fazla = oynatma **vs planın `requiredPlayouts`'u** (`playoutProgress`, BigInt, yarım yukarı; plan yoksa oynatma kaynağında yüzde/kalan "—", gösterim hedefi rakamlarına düşülmez; kalan 0 → nötr "Tamamlandı"; bozuk rakam sayfayı kırmaz); küçük satırda çarpanlı gösterim ve kısmi (çarpansız) uyarısı.
- DECLARED_IMPRESSION: rapordaki `deliveryPct`/`remainingOrExcess` (hedef gösterime göre).
- Veri yok → açıklayıcı boş durum + "Oynatma verisini içe aktar" bağlantısı; eklenti kapalı → bilgi metni.
- `playoutProgress(delivered, required)` `impression-plan.ts`'te, `requiredPlayouts` 0 ise % null.

## Testler
- `apps/api/test/mapping.unit-spec.ts` (+ `fixtures/iisignage-playout-sample.csv`): profil birleştirme, ekran başvuruları, zaman biçimleri, eşleme + satır numaraları + eşleşmeyen satır raporu, tekrar/idempotency (aynı dosya içinde ve ikinci içe aktarımda), CODE/CMS_REFERENCE/ambiguous, sabit kampanya + ms süre + epoch, bozuk eşleme, katı zaman ayrıştırma (31 Şubat, fazlalık), IANA/DST, `campaignCode`+Campaign çakışması, `null` ile sütun kapatma, eşleme-duyarlı dosya hash'i, servis seviyesi testler (Duration/Plays sütunsuz dosya kabul, açık sütun eksikse hata, çakışma, silinmiş ekran filtresi).
- `impression-plan.unit-spec.ts`: `playoutProgress`.
- Mevcut portal güvenlik testleri değişmedi, geçiyor.

## Kapsam dışı / açık
- Gerçek iiSignage² biçimi ve API (varsayımlar yukarıda). Ekran başına ağırlıklı çarpan, DB tarafı toplulaştırma, içe aktarma satır limitleri (2.000 satır / 60 KB) mevcut haliyle.
- Ekran CMS eşlemesi (`ScreenExternalMapping`) yönetimi başka yerde; `connector` değeri (`iisignage`) eşleme kayıtlarında aynı olmalı.
- Migration: yok (yalnız kod; `DeliveryRecord` şeması değişmedi).

### Code Review Findings — Tur 1 (2026-11-26) → Düzeltildi (yeniden review bekliyor)
- [patch/high] mapExport: varsayılan sütunlar açık (explicit) sayılıyor → Duration/Plays yoksa hata. Ham dto.mapping geçir; servis seviyesi test.
- [patch/high] campaignCode yalnız Campaign sütunu yoksa; ikisi birden → MAPPING_* hata. Test.
- [patch/high] UTC offset: UI'da varsayılan yok, zorunlu; önizlemede ilk çözümlenen UTC zamanı göster. Mümkünse IANA timezone desteği.
- [patch/med] fileSha256 eşlemeyi kapsamıyor → mapped CSV (veya normalized+kanonik mapping) hash'i.
- [patch/med] ISO_LIKE gevşek: saniyeden sonra yalnız (\.\d+)?; tarih round-trip kontrolü (31 Şubat reddi).
- [patch/med] Silinmiş ekranlar eşleşiyor: deletedAt:null her iki aramada.
- [patch/med] PlanDeliveryPanel: plan null iken playout kaynağında yüzde "—"; find(...)! ve playoutProgress koruması (try/catch, ?.); kalan 0 → nötr "Tamamlandı".
- [patch/low] columns:{x:null} varsayılanı kapatabilsin.
