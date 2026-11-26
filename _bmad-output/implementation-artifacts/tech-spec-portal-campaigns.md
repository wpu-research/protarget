# Tech-spec: portal-campaigns (müşteri salt okunur kampanya portalı)

Branch: `story/portal-campaigns` (üstünde `story/impression-plan`). Migration yok.

## API
- `GET /portal/campaigns` (sayfalı) ve `GET /portal/campaigns/:id`; roller yalnız AGENCY/ADVERTISER (ADMIN 403).
- Atama modeli: mevcut `portalCampaignWhere` yeniden kullanıldı. Kampanya, kullanıcının kurumu reklamveren ya da ajans ise
  VEYA `CampaignPermission` (orgId/userId) satırı varsa görünür; DRAFT/READY_FOR_REVIEW ve silinmişler hiç görünmez.
  Predicate her sorgunun parçasıdır (sonradan filtre yok). Başka kurum/olmayan id -> 404 NOT_FOUND; yabancı kampanya
  denemesi `UNAUTHORIZED_PORTAL_ACCESS` güvenlik kaydı bırakır.
- Alanlar: ad/kod, reklamveren, ajans, tarihler, durum (operatör durumları LIVE/PAUSED'a indirgenir; `*_WITH_EXTERNAL_ERROR`,
  PAUSING, RESUMING görünmez), ekranlar (kod, ad, venue/şehir/konum etiketi, aktif/pasif), kreatifler (yalnız APPROVED: ad, süre, biçim, çözünürlük),
  CPM, hedef gösterim, gerçekleşen (çarpanlı), teslimat %, kalan/fazla (= gerçekleşen − hedef), `report`.
- Kreatif önizleme: müşteriye açık güvenli bir akış yok (`/creatives/:id/file` yalnız ADMIN); (Faz 2 uygulandı: bkz. tech-spec-portal-creative-preview.md.)
- Gerçekleşen/teslimat/`report` "reporting" ek özelliği AÇIKSA dolar; kapalıysa `report: null`, gerçekleşen null (hata değil).
  Başlık değeri: tam (kısmi olmayan) veri veren ilk kaynak (CMS_VERIFIED > OPERATOR_DECLARED > DECLARED_IMPRESSION); kaynaklar toplanmaz.
  Tam kaynak yoksa gerçekleşen/teslimat %/kalan-fazla `null`, `deliveryPartial: true` (eksik çarpanlı değer başlıkta gösterilmez).
- CPM (karar A): yalnız `pricingModel = CPM` ise sözleşmedeki `unitPrice`; bütçe/sözleşme tutarından türetilmez (tutar = CPM × hedef geri elde edilebilirdi),
  CPM modeli değilse ya da fiyat yoksa `null`. Bütçe/sözleşme tutarı portal sorgusunda hiç seçilmez; birim fiyat yalnız CPM göstermek için okunur.
- Sayılar uçtan uca string/Decimal (`Number()` yok); web'de ortak `formatCount`/`formatPercent` (TR "%25", EN "25%"). Liste sayfalı: `total` ile önceki/sonraki.

## Sızıntı kapatma (reporting)
Eski portal raporu `playouts` + `estimatedImpressions` birlikte döndürüyordu: oran = çarpan. Artık
`GET /portal/reports/campaigns/:id/delivery` `toPortalReport` (beyaz liste) döndürür: kaynak başına yalnız
`impressions` (beyan ya da çarpanlı; hiçbir oynatmanın çarpanı yoksa `null`, "0" değil), `partial` bayrağı (ham `uncoveredPlayouts` yok), hedef oynatma yok.
Ekran×gün kırılımı (`byScreen`/`byDay`) portal raporundan kaldırıldı: kırılım toplamlarından çarpan türetilebilir; yalnız kaynak toplamları döner.
`deliveryPct`/`pacing` portalda çarpanlı gösterim ÷ hedef gösterimden yeniden hesaplanır. Liste durumu da sadeleştirilir (`portalStatus` kapsamlı switch; yeni CampaignStatus derleme hatası verir).
Admin yanıtı (`/reports/campaigns/:id/delivery`) değişmedi.

## Web
`/portal/campaigns` (liste), `/portal/campaigns/:id` (detay + rapor bölümü, 404 yabancıda), `/portal/reports` PortalReportView kullanır
(CSV yok). Nav'da campaigns/reports `future` kalktı. i18n `portalc.*` TR/EN. Düzenle/duraklat/devam yok.

## Test
`apps/api/test/portal-campaigns.unit-spec.ts`: yasak anahtar derin taraması (detay, liste, rapor), Prisma select taraması,
değer sızıntısı (tutar/oynatma), CPM türetilememesi (FIXED/CPP/PG → null, bütçe/tutar seçilmez), kısmi başlık → null, kırılım yok, `portalStatus` kapsamı, çapraz kurum 404 + güvenlik kaydı, ek özellik kapalıyken `report: null`.
(@nestjs/common ESM olduğu için Node 20'de suite içinde stub'lanır.)

## Açık sorular
- **İstisna (bilinçli kabul, Tur 2):** CPM modelinde `cpm × hedef gösterim = sözleşme tutarı` portaldan geri elde edilebilir; müşteri kendi anlaştığı CPM'i zaten bildiği için kabul edildi (test: `portal-campaigns.unit-spec.ts` "documented exception"). Diğer modellerde CPM gösterilmez.
- CPM, `Organization.spendVisible` bayrağına bağlanmalı mı? (Şimdi CPM modelinde her zaman gösterilir; CPM × hedef = tutar türetilebilir.)
- Liste ekranında gerçekleşen/teslimat % yok (N+1 maliyeti); ileride özet tablo.

### Code Review Findings — Tur 1 (2026-11-26) → Düzeltildi (CR-2)
Kapsam: main..story/impression-real-vs-adjusted (impression-plan + portal-campaigns + impression-real-vs-adjusted). Katmanlar: Blind Hunter, Edge Case Hunter, Acceptance Auditor.

- **[intent_gap→karar A] CPM'den bütçe türetilebiliyor** — `portal-campaigns.ts` `portalCpm`: `contractedAmount ?? budget`. Karar: portal CPM yalnız `pricingModel=CPM` ise `unitPrice`'dan; bütçe/sözleşme tutarından türetilmez, yoksa `null`. Test: fixture tutarı cpm×target'tan geri elde edilemez.
- **[patch/high] Kısmi veride kalan/fazla** — `presentPortalDetail`, `headlineDelivery`: başlık için ilk `!partial` kaynak; yoksa `remainingOrExcess`/`deliveredImpressions` null.
- **[patch/med] Portal ekran×gün kırılımı çarpanı türetilebilir kılıyor** — `portal-report.ts`: byScreen/byDay portaldan kaldır, yalnız kaynak toplamları.
- **[patch/med] Tamamen kapsanmayan satırda "0"** — null döndür.
- **[patch/med] checkMultiplier >4 ondalık / 0.00001** — `impression-plan.ts`: >4 ondalık reddet, scaled==0 → NOT_POSITIVE; DTO ile tek kural.
- **[patch/med] Çakışan profillerde deterministik olmayan seçim** — `campaigns.service.ts currentMultipliers` orderBy validFrom desc, version desc; `impressions-report.ts` versiyon değeri üreten profilden.
- **[patch/med] Eksik çarpanlı plan** — `screensWithoutMultiplier>0` → plan `incomplete: true`, UI belirgin uyarı.
- **[patch/low] portalStatus varsayılan READY** — exhaustive switch.
- **[patch/med] Portal liste sayfalaması yok** — `total` ile önceki/sonraki.
- **[patch/med] Number() ile hassasiyet kaybı / buildImpressionPlan 500** — BigInt/string uçtan uca; geçersiz hedefte null.
- **[patch/low] Sayı/yüzde yerel biçim** — ortak formatter, EN "25%".
- **[patch/low] Müşteri metinlerinde "ölçüm katsayısı"** — portalc.partial / impressionsNote nötr ifade.

### Code Review Findings — Tur 2 (2026-11-26) → ✅ Onaylandı (düzeltmeler CR-3, kullanıcı onayı ile 3. tur atlandı)
Tur 1'in 12 bulgusunun 12'si kapandı (doğrulandı). Yeni bulgular:
- **[patch/med] portalStatus bilinmeyen durumda fırlatıyor** — `portal-report.ts`: derleme zamanı `never` kontrolü kalsın; çalışma anında logla + `READY` döndür (portal 500 vermesin). Testi güncelle.
- **[patch/med] Başlık kaynağı sessizce değişiyor** — `portal-campaigns.ts headlineDelivery`: detaya `headlineSource` ekle; UI'da kaynak etiketi göster.
- **[patch/low] buildImpressionPlan hex/ikili string kabul ediyor** — string girişte `/^\d+$/`, number'da `Number.isSafeInteger`.
- **[patch/low] Sayfa aralık dışı** — `page`'i `ceil(total/pageSize)`'a sıkıştır; boş listede ilk sayfaya bağlantı.
- **[patch/low] Delivery % iki kopya** — tek Decimal tabanlı yardımcı (reporting veya shared) ve iki yerde kullan.
- **[patch/low] profileAt version yoksa sıra bağımlı** — `ReportMultiplier.version` zorunlu ya da id ile son kırıcı.
- **[patch/low] Küçükler** — incomplete uyarısı `role="status"`; `remainingOrExcess` işaret kontrolü `startsWith('-')`; `c.status as CampaignStatus` cast'ını kaldır (tipi düzelt).
- **[kabul] CPM modelinde cpm×hedef = sözleşme tutarı** — Karar A ile bilinçli kabul: müşteri kendi anlaştığı CPM'i zaten bilir. Spec'e istisna olarak yazılsın.
