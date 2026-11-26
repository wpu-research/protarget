import type { DeliverySource } from './delivery';

/**
 * Müşteri (AGENCY/ADVERTISER) portalı: salt okunur kampanya görünümü.
 * YASAK alanlar (asla eklenmez): bütçe, sözleşme tutarı, çarpan (multiplier), ham/gerçek oynatma sayısı
 * (playouts, requiredPlayouts, uncoveredPlayouts, targetPlayouts), envanter kapasitesi, başka müşteri, CMS/denetim alanları.
 * Gösterim değerleri her zaman çarpanlıdır; çarpan ve oynatma sayısı birlikte ifşa edilirse biri diğerinden türetilebilir.
 */
export const PORTAL_CAMPAIGN_STATUSES = ['READY', 'LIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'] as const;
export type PortalCampaignStatus = typeof PORTAL_CAMPAIGN_STATUSES[number];

/** Sayfa numarasını [1, ceil(total/pageSize)] aralığına sıkıştırır (boş listede 1). */
export function clampPage(page: number, total: number, pageSize: number): number {
  const last = Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, pageSize)));
  return Math.min(Math.max(1, Math.trunc(page) || 1), last);
}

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

/** Müşteriye dönen teslimat raporu: oynatma sayısı, çarpan, kapsanmayan oynatma ve ekran×gün kırılımı yoktur. */
export interface PortalDeliveryReport {
  campaign: {
    id: string; code: string; name: string; status: PortalCampaignStatus; startAt: string; endAt: string; timezone: string;
    targetImpressions: string | null; advertiser: string; agency: string | null;
  };
  generatedAt: string;
  elapsedPct: number;
  /** Yalnız kaynak toplamları; ekran/gün kırılımı portalda yoktur (oynatma sayısı ve çarpan kırılımdan türetilemesin). */
  sources: PortalSourceSummary[];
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
  /** Onaylı kreatif önizleme yolu (`/api/v1/portal/campaigns/:id/creatives/:creativeId/file`, oturum çerezi ile yetkili, Range destekli). */
  previewUrl: string | null;
}
export interface PortalCampaignDetail extends Omit<PortalCampaignListItem, 'screenCount'> {
  /** Teslim edilen çarpanlı gösterim (kısmi olmayan ilk kaynak: CMS_VERIFIED > OPERATOR_DECLARED > DECLARED_IMPRESSION); yoksa null (kısmi değer başlıkta gösterilmez). */
  deliveredImpressions: string | null; deliveryPct: number | null;
  /** Başlık değerini veren kaynak (kaynak sırası değişirse müşteri fark edebilsin); değer yoksa null. */
  headlineSource: DeliverySource | null;
  cpm: string | null; currency: string;
  /** Teslim edilen − hedef: ≥ 0 fazla (excess), < 0 kalan (remaining). Veri yok ya da kısmi ise null. */
  remainingOrExcess: string | null;
  /** true: tam veri veren kaynak yok, yalnız kısmi (eksik veri) kaynaklar var. */
  deliveryPartial: boolean;
  screens: PortalScreenView[];
  creatives: PortalCreativeView[];
  /** Ek özellik "reporting" kapalıysa null. */
  report: PortalDeliveryReport | null;
}
