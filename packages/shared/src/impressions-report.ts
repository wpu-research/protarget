import type { DeliverySource } from './delivery';

/**
 * Yalnız ADMIN: "Gerçek" (ham hacim) ile "Gerçekleşen" (ham hacim × kampanya çarpanı) yan yana, ayrı iki görünüm.
 * Müşteri (portal) bu tipleri hiçbir zaman almaz; portal yalnız çarpanlı değeri `PortalDeliveryReport` içinde görür.
 */
export interface RealFigures {
  /** Ham oynatma sayısı; DECLARED_IMPRESSION kaynağında null. */
  playouts: number | null;
  /** Yalnız DECLARED_IMPRESSION: ölçülen kişi (çarpan uygulanmaz). */
  declaredImpressions: string | null;
  /** Ham hacim: kaynağa göre (beyan → impressions, oynatma kaynakları → count); veri yoksa null. */
  rawVolume: string | null;
}
export interface AdjustedFigures {
  /** Gerçekleşen gösterim = ham hacim × kampanya çarpanı; çarpan girilmedi ya da veri yoksa null. */
  impressions: string | null;
}
export interface RealSourceRow extends RealFigures { source: DeliverySource }
export interface AdjustedSourceRow extends AdjustedFigures {
  source: DeliverySource;
  /** Gerçekleşen ÷ hedef gösterim (%, bir ondalık); çarpansız/hedefsiz → null. */
  deliveryPct: number | null;
  /** Gerçekleşen − hedef; < 0 eksik, ≥ 0 fazla. Çarpansız/hedefsiz → null. */
  remainingOrExcess: string | null;
}
export interface ImpressionsBreakdownRow<T> { key: string; label: string; detail: string | null; figures: Record<DeliverySource, T> }
export interface CampaignImpressionsReport {
  campaign: { id: string; code: string; name: string; status: string; targetImpressions: string | null };
  generatedAt: string;
  /** Kampanya çarpanı (elle girilen); null: "çarpan girilmedi". Hesap okuma anında yapılır; değişince tüm geçmiş yeniden hesaplanır. */
  impressionMultiplier: string | null;
  /** Önerilen değer: ekranların geçerli onaylı çarpan ortalaması; yalnız ipucu. */
  suggestedMultiplier: string | null;
  /**
   * Başlık kaynağı: veri veren ilk kaynak (CMS_VERIFIED > OPERATOR_DECLARED > DECLARED_IMPRESSION). Kaynaklar toplanmaz (çift sayım yok);
   * başlık yalnız bu tek kaynağın ham hacmini kullanır.
   */
  headlineSource: DeliverySource | null;
  real: { sources: RealSourceRow[]; byScreen: ImpressionsBreakdownRow<RealFigures>[]; byDay: ImpressionsBreakdownRow<RealFigures>[] };
  adjusted: { sources: AdjustedSourceRow[]; byScreen: ImpressionsBreakdownRow<AdjustedFigures>[]; byDay: ImpressionsBreakdownRow<AdjustedFigures>[] };
}
