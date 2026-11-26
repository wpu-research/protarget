import type { DeliverySource } from './delivery';

/**
 * Müşteri (AGENCY/ADVERTISER) portalı: salt okunur kampanya görünümü.
 * YASAK alanlar (asla eklenmez): bütçe, sözleşme tutarı, çarpan (multiplier), ham/gerçek oynatma sayısı
 * (playouts, requiredPlayouts, uncoveredPlayouts, targetPlayouts), envanter kapasitesi, başka müşteri, CMS/denetim alanları.
 * Gösterim değerleri her zaman çarpanlıdır; çarpan ve oynatma sayısı birlikte ifşa edilirse biri diğerinden türetilebilir.
 */
export const PORTAL_CAMPAIGN_STATUSES = ['READY', 'LIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'] as const;
export type PortalCampaignStatus = typeof PORTAL_CAMPAIGN_STATUSES[number];

export interface PortalSourceFigures {
  /** Çarpanlı gösterim (beyan edilen ya da oynatma × çarpan, decimal string); veri yoksa null. */
  impressions: string | null;
  /** true: bazı oynatmaların geçerli çarpanı yok, değer eksik olabilir. Ham sayı verilmez. */
  partial: boolean;
}
export interface PortalSourceSummary extends PortalSourceFigures {
  source: DeliverySource;
  deliveryPct: number | null;
  pacing: number | null;
}
export interface PortalBreakdownRow { key: string; label: string; detail: string | null; figures: Record<DeliverySource, PortalSourceFigures> }

/** Müşteriye dönen teslimat raporu: oynatma sayısı, çarpan ve kapsanmayan oynatma yoktur. */
export interface PortalDeliveryReport {
  campaign: {
    id: string; code: string; name: string; status: PortalCampaignStatus; startAt: string; endAt: string; timezone: string;
    targetImpressions: string | null; advertiser: string; agency: string | null;
  };
  generatedAt: string;
  elapsedPct: number;
  sources: PortalSourceSummary[];
  byScreen: PortalBreakdownRow[];
  byDay: PortalBreakdownRow[];
}

export interface PortalCampaignListItem {
  id: string; code: string; name: string; status: PortalCampaignStatus; startAt: string; endAt: string; timezone: string;
  advertiser: string; agency: string | null; screenCount: number;
  targetImpressions: string | null;
}
export interface PortalScreenView {
  id: string; code: string; name: string;
  /** Konum: venue adı (örn. vapur/hat) + şehir + ekran konum etiketi. */
  location: { venue: string; venueType: string; city: string; label: string | null };
  status: 'ACTIVE' | 'INACTIVE';
}
export interface PortalCreativeView {
  id: string; code: string; name: string; durationSeconds: string | null; format: string;
  width: number | null; height: number | null;
  /** Güvenli, müşteriye açık önizleme mekanizması yok; her zaman null. */
  previewUrl: string | null;
}
export interface PortalCampaignDetail extends Omit<PortalCampaignListItem, 'screenCount'> {
  /** Teslim edilen çarpanlı gösterim (ilk veri olan kaynak: CMS_VERIFIED > OPERATOR_DECLARED > DECLARED_IMPRESSION); veri yoksa null. */
  deliveredImpressions: string | null; deliveryPct: number | null;
  cpm: string | null; currency: string;
  /** Teslim edilen − hedef: ≥ 0 fazla (excess), < 0 kalan (remaining). Veri yoksa null. */
  remainingOrExcess: string | null;
  /** Teslimat verisi eksik çarpan yüzünden kısmi olabilir. */
  deliveryPartial: boolean;
  screens: PortalScreenView[];
  creatives: PortalCreativeView[];
  /** Ek özellik "reporting" kapalıysa null. */
  report: PortalDeliveryReport | null;
}
