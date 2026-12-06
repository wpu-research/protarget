# Tech spec — multiplier-commitment-rework

Kaynak karar: docs/PLAN-2026-11-26-handoff.md "Karar — çarpan düzeltmesi". Kullanıcı cevapları (2026-11-28):
- ~~Ham hacim kaynağa göre~~ → **2026-12-06 müşteri netleştirmesiyle değişti:** gerçekleşen gösterim = gerçekleşen **oynatma** × kampanya çarpanı (yalnız CMS_VERIFIED / OPERATOR_DECLARED `count`). DECLARED_IMPRESSION çarpılmaz, admin'e ham gösterilir.
- Çarpan değişince **tüm kampanya yeniden hesaplanır** (tek çarpan, tarihçe yok; hesap okuma anında).

## Model
- `targetImpressions` = müşteriye taahhüt. Boş bırakılırsa CPM modelinde bütçe / CPM × 1000, yukarı yuvarlanır (200000/1200 → 166667); elle değer önceliklidir.
- Yeni `Campaign.impressionMultiplier Decimal(12,4)?` — kampanya bazında, elle, değiştirilebilir, > 0, ≤ 4 ondalık, **üst sınır yok**.
- Önerilen değer = ekranların geçerli onaylı çarpan ortalaması (mevcut `ImpressionPlan.multiplier` hesabı). Yalnız öneri; otomatik yazılmaz.
- Ham hacim = Σ kaynağa göre (yukarıdaki kural).
- Gerçekleşen gösterim = ham hacim × impressionMultiplier (BigInt ölçekli hesap, impression-plan.ts deseni).
- Oran = gerçekleşen / hedef (`deliveryPct`).
- Oynatma sayısı ayrı metrik (admin).
- Çarpan null → gerçekleşen ve oran null ("çarpan girilmedi"), hata değil.

## Değişecekler
1. Prisma + migration: `impression_multiplier numeric(12,4) NULL`, CHECK > 0. Backfill YOK.
2. `checkMultiplier`: `MULTIPLIER_MAX` / TOO_LARGE kaldırılır (ekran çarpanı dahil).
3. Kampanya DTO/servis: oluştur/güncelle'de `impressionMultiplier` (ADMIN). Değişiklik audit_logs'a eski→yeni değerle yazılır.
4. Plan (impression-plan): requiredPlayouts/plannedImpressions kampanya çarpanını kullanır; yoksa önerilen değerle "öneri" olarak gösterilir.
5. Raporlama (impressions-report, delivery-report): "adjusted" görünüm = ham hacim × kampanya çarpanı. Ekran bazlı ImpressionEvent / profileAt hesabı raporda kullanılmaz (tablo kalır, silinmez). Kaynakların çift sayılmaması mevcut birincil kaynak mantığına uyar.
6. Portal (portal-campaigns): yalnız targetImpressions, actualImpressions, deliveryPct. Çarpan, ham hacim, oynatma YASAK (mevcut test korunur/genişler).
7. Admin UI: kampanya formunda çarpan alanı + "önerilen: X" ipucu; raporda ham hacim, çarpan, gerçekleşen, oran, oynatma.

## Canlı veri etkisi
Canlıdaki kampanyalarda çarpan null olacağı için portalda gerçekleşen/oran "—" görünür, admin girene kadar. Story bitince: canlıda targetImpressions dolu kampanya sayısı raporlanır; backfill kararı kullanıcıda.

## Kabul
- Unit testler: üst sınırsız çarpan (102 kabul), kaynak kuralı, null çarpan, çarpan değişince geçmiş günlerin de değişmesi, portalda yasak alan yok.
- Tüm API testleri geçer; shared build + web typecheck temiz.

### Code Review Findings — Tur 1 (2026-12-06) → Düzeltildi
Kaynak: müşterinin çarpan netleştirmesi (2026-12-06).
- **intent_gap / high** — `delivery-report.ts` `figures()`: DECLARED_IMPRESSION kişi sayısı çarpanla çarpılıyordu; kural "oynatma × çarpan". Düzeltme: beyan kaynağında `adjustedImpressions = null`; `impressions-report` başlık kaynağı yalnız oynatma kaynakları.
- **intent_gap / medium** — `CampaignWizard.tsx`: hedef gösterim yalnız elle giriliyordu. Düzeltme: shared `targetImpressionsFromBudget` (BigInt, yukarı yuvarlama); alan boşsa CPM modelinde otomatik doldurulur; ipucu metni eklendi.
- Not: NestJS içeren 12 test suite'i yerelde Node 24 olmadığı için koşmadı (Node 20/22'de ESM hatası, değişiklikten bağımsız). Beklenen değerler elle güncellendi; Node 24 ortamında doğrulanmalı.

### Code Review Findings — Tur 2 (2026-12-06) → Düzeltildi
Kaynak: canlı uçtan uca test + müşteri kuralı.
- **intent_gap / high** — `booking-rules.ts` `validateBooking`: IMPRESSIONS hedefinde ekran çarpanı olmayan ekranlar `MISSING_MULTIPLIER` ile bloklanıyordu. Düzeltme: blokaj yalnız kampanya çarpanı yoksa (ekran listesi boş); ekran çarpanı sorgusu validate'ten kaldırıldı.
- **intent_gap / medium** — portal `cpm`/`currency`: müşteri yalnız hedef/gerçekleşen/oran görür. Düzeltme: portal detayından CPM ve para birimi, select'ten `pricingModel/unitPrice/currency` kaldırıldı; yasak anahtar listesine `cpm/currency/price` eklendi.

### Code Review Findings — Tur 3 (2026-12-06) ✅ Onaylandı
Bağımsız inceleme (main...HEAD): 0 kritik hata. Düzeltilenler:
- patch/low: portal select testi her alanı tek tek doğrular (budget, contractedAmount, unitPrice, pricingModel, currency, impressionMultiplier).
- intent_gap/medium: önerilen çarpan plandan bağımsız `CampaignDetail.suggestedMultiplier` (hedef girilmeden görünür).
- intent_gap/low: yalnız çarpan değişikliği iptal edilmiş kampanyada reddedilir; tamamlanmışta (son rapor düzeltmesi) serbest, audit'li.
Geçersiz: sihirbaz 0 çarpanı zaten `positive` kontrolüyle reddediyor.
Ertelenen: hedef otomatik doldurma sonrası bütçe değişince eskimesi (spec "boşsa" diyor); admin/portal yüzde yuvarlama farkı (.x5); yalnız beyan verisi olan kampanyada portal "—".
