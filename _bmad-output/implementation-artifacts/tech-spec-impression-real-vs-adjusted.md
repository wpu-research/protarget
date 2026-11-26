# Tech-Spec: impression-real-vs-adjusted

Story `impression-real-vs-adjusted` (docs/PLAN-2026-11-26-handoff.md, Faz A). Durum: uygulandı, review bekliyor. Migration yok.

## Karar
Toplantı kararı: gerçek veri olduğu gibi saklanır; çarpanlı ("manipüle") sayı ayrı bir admin sekmesinde gösterilir; müşteri yalnız çarpanlıyı görür.

## API
`GET /reports/campaigns/:id/impressions` (`@Roles(ADMIN)`, `requireAdmin` + oturum kontrolü), `ReportingController` içinde.
- **Add-on kapısı:** mevcut konvansiyon: `reporting` ek özelliği kapalıysa 404 `ADDON_DISABLED` (admin teslimat raporuyla aynı). Veri kaynağı `DeliveryRecord` (proofOfPlay içe aktarımı) olduğundan ayrı bir kapı eklenmedi. UI kapalıyken açıklayıcı mesaj gösterir.
- Veri: mevcut `ReportingService.load` (eski `build` refaktörü; davranış aynı) → `CampaignDeliveryReport` + kayıtlar + çarpan profilleri. Yeni DB sorgusu yok (profil seçiminde yalnız `version` eklendi).
- `impressions-report.ts` (saf): `buildImpressionsReport` iki ayrı seri üretir; `appliedMultiplierVersions` ekran başına, oynatma tarihinde geçerli onaylı tüm-ekran profillerinin versiyonlarını ve çarpansız oynatma sayısını verir.
- Tipler: `packages/shared/src/impressions-report.ts` (`CampaignImpressionsReport`).

## Seriler
| Seri | İçerik |
|---|---|
| `real` | Kaynak / ekran / gün (UTC) kırılımında ham `playouts` ve (yalnız DECLARED_IMPRESSION) `declaredImpressions`. Çarpan alanı yok. |
| `adjusted` | Aynı kırılım: `impressions` = beyan ?? oynatma × çarpan, `uncoveredPlayouts`; kaynak özetinde ayrıca `deliveryPct` ve `remainingOrExcess` (`impression-plan.ts` içindeki `deliveryPct`, `remainingOrExcess`). |
| `multipliers` | Uygulanan çarpan versiyonları (versiyon, değer, geçerlilik) ekran başına. |

Kurallar: kaynaklar asla toplanmaz; hedef yok/0 ya da kısmi (çarpansız oynatma var) ise `deliveryPct`/`remainingOrExcess` null (uydurma 0 yok). Hiçbir oynatmanın çarpanı yoksa çarpanlı `impressions` da null ("0" değil). Çakışan çarpan profillerinde seçim deterministik (`validFrom desc, version desc`) ve raporlanan versiyon değeri üreten profildir. Yüzde/kalan Decimal ile hesaplanır. Doğrudan beyan edilen gösterim çarpılmaz. `remainingOrExcess < 0` eksik, `>= 0` fazla.

## UI
`CampaignDetail.tsx` yeni "Gösterim" sekmesi (`ImpressionsTab.tsx`, lazy yükleme). İçinde "Gerçek" / "Çarpanlı" düğmeleriyle iki ayrı görünüm; aynı hücrede ikisi birlikte gösterilmez. i18n: `imp.*`, `booking.tab.impressions` (TR/EN).

## Portal
Değişmedi: `toPortalReport` beyaz liste. `impressions-report.unit-spec.ts` portal çıktısında `real/raw/playouts/declared/estimated/uncovered/multipliers/version/remainingOrExcess` anahtarlarının olmadığını ve portal kaynaklarının yeni builder/rotayı içermediğini doğrular; rota ADMIN-only olarak statik doğrulanır.

## Testler
`apps/api/test/impressions-report.unit-spec.ts` (gerçek vs çarpanlı, versiyonlar, fazla/eksik, null durumları, portal güvenliği). `portal-campaigns`, `impression-plan`, `reporting` speclerine dokunulmadı.

## Kapsam dışı / açık
- Çarpan versiyonu yalnız tüm-ekran onaylı profilden (rapor kuralıyla aynı); daypart profilleri yok.
- Eski portal riski (`impression-plan` notu): portal artık hiçbir ham alan döndürmüyor, bölerek çarpan türetilemez.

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
