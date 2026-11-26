# Tech-Spec: impression-plan

Story `impression-plan` (docs/PLAN-2026-11-26-handoff.md, Faz A). Durum: uygulandı, review bekliyor. Migration yok.

## Amaç
Hedef gösterimi (imp) çarpan ile oynatma sayısına çevirmek; admin kampanya özetinde plan sayılarını göstermek; çarpanı (0, 5] ile sınırlamak. Çarpan müşteriye hiçbir zaman görünmez.

## Hesaplar (packages/shared/src/impression-plan.ts, saf)
| Fonksiyon | Tanım |
|---|---|
| `requiredPlayouts(target, m)` | `ceil(target / m)` |
| `plannedImpressions(playouts, m)` | `playouts × m` |
| `remainingOrExcess(planned, target)` | `planned − target` (< 0 eksik, ≥ 0 fazla) |
| `deliveryPct(delivered, target)` | `delivered / target × 100`, bir ondalık; hedef 0/yok → `null` |
| `cpmOf(amount, imp)` | `amount / imp × 1000`; imp 0 → `null` |
| `checkMultiplier / isValidMultiplier` | `0 < m ≤ 5` (5.0000 geçerli, 5.0001 değil) |

Aritmetik BigInt ile (çarpan × 10^4); `1000 / 0.1` gibi kayan nokta sapması yok. Hesap fonksiyonları yalnız `> 0` arar; üst sınır girişte uygulanır, böylece üst sınırdan önce girilmiş eski kayıtlar hesaplanabilir.

## Çarpan doğrulaması
- API: `CreateMultiplierDto.value` (`POST /screens/:id/multipliers`) `@Validate(MultiplierRange)` ile 400 `VALIDATION_FAILED` döner. Güncelleme endpoint'i yoktur (yeni versiyon = yeni taslak), yani tek giriş noktası budur.
- Web: `Inventory.tsx` `DraftEditor` aynı `isValidMultiplier` ile istemcide reddeder; `inventory.error.multiplierValidation` (TR/EN) aralığı söyler.
- DB'deki `value > 0` CHECK kalır; `<= 5` için migration eklenmedi (eski satırları bozmamak için). Seed (`prisma/seed.cjs`) çarpan oluşturmaz. Yerel/Railway DB'de mevcut satırlar sorgulanmadı; kontrol sorgusu: `SELECT id,"screenId",value FROM multiplier_profiles WHERE value > 5;`. Bulunursa veri değiştirilmez, rapor edilir.

## Etkin çarpan (kampanya özeti)
`CampaignsService.currentMultipliers` mevcut çözümünü kullanır: ekranın onaylı, tüm-ekran profili, `max(şimdi, uçuş başlangıcı)` anında geçerli (`validFrom <= t < validTo`). Birden çok ekran varsa **basit ortalama** (`averageMultiplier`, 4 ondalık, yarı yukarı). Gerekçe: koddaki ekran başına oynatma dağılımı henüz bilinmiyor, ağırlıklı yaklaşım için veri yok. Çarpanı olmayan ekranlar ortalamaya girmez, sayısı gösterilir; ekranlar farklıysa `multiplierVaries` ile "yaklaşık" uyarısı verilir.

## Çıktı: `CampaignDetail.impressionPlan` (`ImpressionPlan | null`)
`targetImpressions, multiplier, screensWith/WithoutMultiplier, multiplierVaries, requiredPlayouts, plannedImpressions, remainingOrExcess, cpm, cpmSource, currency`.
- Hedef imp yok/0 ya da hiçbir ekranın çarpanı yok → `null` (uydurma sayı yok); UI açıklayıcı boş durum gösterir.
- CPM: `pricingModel = CPM` ise `unitPrice` (`UNIT_PRICE`); aksi halde `contractedAmount ?? budget` / hedef imp × 1000 (`DERIVED`, UI'da etiketli); yoksa `null`.
- UI: `ImpressionPlanPanel` (`campaign-ui.tsx`), sihirbaz özet adımında ve kampanya detay "genel" sekmesinde.

## ADMIN-only güvencesi
- `impressionPlan` ve `currentMultiplier` yalnız `CampaignDetail`'de; `CampaignsController` tüm rotalarda `@Roles(Role.ADMIN)`.
- Portal (`PortalController`), katalog ve organizasyon servisi çarpan alanı içermez. Test (`impression-plan.unit-spec.ts` "portal safety") bunu statik doğrular.
- Bilinen kalan risk (bu story dışı, `portal-campaigns` / `impression-real-vs-adjusted`): portal teslimat raporu `estimatedImpressions` ve `playouts` birlikte döndürür; bölünerek çarpan türetilebilir. Müşteri tarafı tasarlanırken yalnız çarpanlı değer + gizlenmiş oynatma yeterli olmalı.

## Testler
`apps/api/test/impression-plan.unit-spec.ts` (hesaplar, sınırlar, plan kurulumu, portal güvenliği). `inventory.unit-spec.ts`'e DTO sınır testleri eklendi (0, 5.0001, 6 reddedilir; 5, 5.0000 geçer).

## Kapsam dışı
Gerçekleşen teslimatla `deliveryPct` bağlama (`playout-import-enable`), gerçek vs çarpanlı sekmeler (`impression-real-vs-adjusted`), portal ekranları.
