import type { DeliverySource } from './delivery';
import type { CampaignStatus } from './enums';

/**
 * Ek özellik "teslimat raporları". Kaynaklar yan yana gösterilir, asla toplanmaz.
 * Gerçekleşen gösterim = ham hacim × Campaign.impressionMultiplier (kampanya bazında, tek çarpan; ekran çarpanı hesapta yok). Hesaplanamayan değer null; finansal alan yoktur (portal yanıtında da).
 */
export interface SourceFigures {
  /** Oynatma sayısı (CMS_VERIFIED / OPERATOR_DECLARED `count` toplamı); DECLARED_IMPRESSION için null. Yalnız admin. */
  playouts: number | null;
  /** Yalnız DECLARED_IMPRESSION: kayıtlardaki ölçülen kişi (`impressions`) toplamı (decimal string). Yalnız admin. */
  declaredImpressions: string | null;
  /**
   * Gerçekleşen gösterim = ham hacim × kampanya çarpanı (ham hacim kaynağa göre: beyan→impressions, oynatma kaynakları→count).
   * Kampanya çarpanı girilmemişse ya da kaynakta veri yoksa null ("çarpan girilmedi"); 0 uydurulmaz.
   */
  adjustedImpressions: string | null;
}
export interface SourceSummary extends SourceFigures {
  source: DeliverySource;
  /** Hedefe göre teslimat yüzdesi (bir ondalık); hedef/veri yoksa null. */
  deliveryPct: number | null;
  /** deliveryPct / geçen uçuş yüzdesi; hesaplanamazsa null. */
  pacing: number | null;
}
export interface DeliveryBreakdownRow { key: string; label: string; detail: string | null; figures: Record<DeliverySource, SourceFigures> }
export interface CampaignDeliveryReport {
  campaign: {
    id: string; code: string; name: string; status: CampaignStatus; startAt: string; endAt: string; timezone: string;
    primaryGoal: 'PLAYOUTS' | 'IMPRESSIONS' | null; targetPlayouts: string | null; targetImpressions: string | null;
    advertiser: string; agency: string | null;
  };
  generatedAt: string;
  /** Uçuşun geçen kısmı (%), bir ondalık. */
  elapsedPct: number;
  sources: SourceSummary[];
  byScreen: DeliveryBreakdownRow[];
  /** UTC gün. */
  byDay: DeliveryBreakdownRow[];
  voidedRecords: number;
}
export interface ReportCampaignListItem { id: string; code: string; name: string; status: string; startAt: string; endAt: string }
