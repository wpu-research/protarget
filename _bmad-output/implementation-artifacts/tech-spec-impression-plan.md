# Tech-Spec: impression-plan

Story `impression-plan` (docs/PLAN-2026-11-26-handoff.md, Faz A). Durum: uygulandı, review bekliyor. Migration yok.

> **Güncel kural (2026-12-06 müşteri kararıyla değişti):** çarpan üst sınırı (`≤ 5`) kaldırıldı; çarpan kampanya bazında elle girilir, `> 0`, en çok 4 ondalık. Ekran çarpanı yalnız öneridir. Aşağıda bu kuralı içeren satırlar güncellendi.

## Amaç
Hedef gösterimi (imp) çarpan ile oynatma sayısına çevirmek; admin kampanya özetinde plan sayılarını göstermek; çarpanı yalnız `> 0` ve en çok 4 ondalık ile doğrulamak. Çarpan müşteriye hiçbir zaman görünmez.

## Hesaplar (packages/shared/src/impression-plan.ts, saf)
| Fonksiyon | Tanım |
|---|---|
| `requiredPlayouts(target, m)` | `ceil(target / m)` |
| `plannedImpressions(playouts, m)` | `playouts × m` |
| `remainingOrExcess(planned, target)` | `planned − target` (< 0 eksik, ≥ 0 fazla) |
| `deliveryPct(delivered, target)` | `delivered / target × 100`, bir ondalık; hedef 0/yok → `null` |
| `cpmOf(amount, imp)` | `amount / imp × 1000`; imp 0 → `null` |
| `checkMultiplier / isValidMultiplier` | `0 < m`, en çok 4 ondalık, üst sınır yok (1.00001 `TOO_PRECISE`; 0.00001 `NOT_POSITIVE`; eski `≤ 5` / `TOO_LARGE` kaldırıldı). DTO da aynı tek kuralı kullanır. |

Aritmetik BigInt ile (çarpan × 10^4); `1000 / 0.1` gibi kayan nokta sapması yok. Hesap fonksiyonları yalnız `> 0` arar.

## Çarpan doğrulaması
- API: `CreateMultiplierDto.value` (`POST /screens/:id/multipliers`) `@Validate(MultiplierRange)` ile 400 `VALIDATION_FAILED` döner. Güncelleme endpoint'i yoktur (yeni versiyon = yeni taslak), yani tek giriş noktası budur.
- Web: `Inventory.tsx` `DraftEditor` aynı `isValidMultiplier` ile istemcide reddeder; `inventory.error.multiplierValidation` (TR/EN) aralığı söyler.
- DB'deki `value > 0` CHECK kalır; `<= 5` için migration eklenmedi (eski satırları bozmamak için). Seed (`prisma/seed.cjs`) çarpan oluşturmaz. Yerel/Railway DB'de mevcut satırlar sorgulanmadı; `value > 5` artık geçerli bir değerdir; eski `> 5` kontrol sorgusu gerekmez (2026-12-06 kararıyla).

## Etkin çarpan (kampanya özeti)
`CampaignsService.currentMultipliers` mevcut çözümünü kullanır (çakışan profillerde `validFrom desc, version desc`, ekran başına ilk satır — deterministik): ekranın onaylı, tüm-ekran profili, `max(şimdi, uçuş başlangıcı)` anında geçerli (`validFrom <= t < validTo`). Birden çok ekran varsa **basit ortalama** (`averageMultiplier`, 4 ondalık, yarı yukarı). Gerekçe: koddaki ekran başına oynatma dağılımı henüz bilinmiyor, ağırlıklı yaklaşım için veri yok. Çarpanı olmayan ekranlar ortalamaya girmez, sayısı gösterilir; ekranlar farklıysa `multiplierVaries` ile "yaklaşık" uyarısı verilir.

## Çıktı: `CampaignDetail.impressionPlan` (`ImpressionPlan | null`)
`targetImpressions, multiplier, screensWith/WithoutMultiplier, incomplete (= çarpanı olmayan ekran var; UI belirgin uyarı), multiplierVaries, requiredPlayouts, plannedImpressions, remainingOrExcess, cpm, cpmSource, currency`.
Hesap BigInt/string uçtan uca (büyük hedefte hassasiyet kaybı yok); geçersiz hedef (sayı olmayan/ondalık) 500 değil `null` plan verir.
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
