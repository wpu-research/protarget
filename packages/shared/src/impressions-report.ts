import type { DeliverySource } from './delivery';

/**
 * Yalnız ADMIN: "Gerçek" (ham oynatma / beyan edilen gösterim) ile "Çarpanlı" (oynatma × çarpan) yan yana, ayrı iki görünüm.
 * Müşteri (portal) bu tipleri hiçbir zaman almaz; portal yalnız çarpanlı değeri `PortalDeliveryReport` içinde görür.
 */
export interface RealFigures {
  /** Ham oynatma; DECLARED_IMPRESSION kaynağında null. */
  playouts: number | null;
  /** Yalnız DECLARED_IMPRESSION: doğrudan beyan edilen gösterim (çarpan uygulanmaz). */
  declaredImpressions: string | null;
}
export interface AdjustedFigures {
  /** Çarpanlı gösterim (oynatma × çarpan) ya da doğrudan beyan; veri yoksa null. */
  impressions: string | null;
  /** Çarpanı olmayan oynatma; > 0 ise çarpanlı değer kısmidir. */
  uncoveredPlayouts: number | null;
}
export interface RealSourceRow extends RealFigures { source: DeliverySource }
export interface AdjustedSourceRow extends AdjustedFigures {
  source: DeliverySource;
  /** Çarpanlı gösterim ÷ hedef gösterim (%, bir ondalık); kısmi/hedefsiz → null. */
  deliveryPct: number | null;
  /** Çarpanlı gösterim − hedef; < 0 eksik, ≥ 0 fazla. Kısmi/hedefsiz → null. */
  remainingOrExcess: string | null;
}
export interface ImpressionsBreakdownRow<T> { key: string; label: string; detail: string | null; figures: Record<DeliverySource, T> }
export interface AppliedMultiplierVersion { version: number; value: string; validFrom: string; validTo: string | null }
export interface ScreenMultiplierVersions { screenId: string; code: string; versions: AppliedMultiplierVersion[]; uncoveredPlayouts: number }
export interface CampaignImpressionsReport {
  campaign: { id: string; code: string; name: string; status: string; targetImpressions: string | null };
  generatedAt: string;
  real: { sources: RealSourceRow[]; byScreen: ImpressionsBreakdownRow<RealFigures>[]; byDay: ImpressionsBreakdownRow<RealFigures>[] };
  adjusted: { sources: AdjustedSourceRow[]; byScreen: ImpressionsBreakdownRow<AdjustedFigures>[]; byDay: ImpressionsBreakdownRow<AdjustedFigures>[] };
  /** Çarpanlı değerde kullanılan onaylı çarpan versiyonları (ekran başına; oynatma tarihine göre). */
  multipliers: ScreenMultiplierVersions[];
}
