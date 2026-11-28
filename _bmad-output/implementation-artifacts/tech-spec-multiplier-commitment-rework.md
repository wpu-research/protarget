# Tech spec — multiplier-commitment-rework

Kaynak karar: docs/PLAN-2026-11-26-handoff.md "Karar — çarpan düzeltmesi". Kullanıcı cevapları (2026-11-28):
- Ham hacim **kaynağa göre**: DECLARED_IMPRESSION kaydında `impressions` (ölçülen kişi), CMS_VERIFIED / OPERATOR_DECLARED kaydında `count` (oynatma).
- Çarpan değişince **tüm kampanya yeniden hesaplanır** (tek çarpan, tarihçe yok; hesap okuma anında).

## Model
- `targetImpressions` (mevcut alan) = müşteriye taahhüt, elle.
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
