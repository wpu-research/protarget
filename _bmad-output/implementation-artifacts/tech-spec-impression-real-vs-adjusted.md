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

Kurallar: kaynaklar asla toplanmaz; hedef yok/0 ya da kısmi (çarpansız oynatma var) ise `deliveryPct`/`remainingOrExcess` null (uydurma 0 yok). Doğrudan beyan edilen gösterim çarpılmaz. `remainingOrExcess < 0` eksik, `>= 0` fazla.

## UI
`CampaignDetail.tsx` yeni "Gösterim" sekmesi (`ImpressionsTab.tsx`, lazy yükleme). İçinde "Gerçek" / "Çarpanlı" düğmeleriyle iki ayrı görünüm; aynı hücrede ikisi birlikte gösterilmez. i18n: `imp.*`, `booking.tab.impressions` (TR/EN).

## Portal
Değişmedi: `toPortalReport` beyaz liste. `impressions-report.unit-spec.ts` portal çıktısında `real/raw/playouts/declared/estimated/uncovered/multipliers/version/remainingOrExcess` anahtarlarının olmadığını ve portal kaynaklarının yeni builder/rotayı içermediğini doğrular; rota ADMIN-only olarak statik doğrulanır.

## Testler
`apps/api/test/impressions-report.unit-spec.ts` (gerçek vs çarpanlı, versiyonlar, fazla/eksik, null durumları, portal güvenliği). `portal-campaigns`, `impression-plan`, `reporting` speclerine dokunulmadı.

## Kapsam dışı / açık
- Çarpan versiyonu yalnız tüm-ekran onaylı profilden (rapor kuralıyla aynı); daypart profilleri yok.
- Eski portal riski (`impression-plan` notu): portal artık hiçbir ham alan döndürmüyor, bölerek çarpan türetilemez.
