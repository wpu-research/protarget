import { Prisma } from '@prisma/client';
import {
  type PortalCampaignDetail, type PortalCampaignListItem, type PortalCreativeView,
  type PortalDeliveryReport, type PortalScreenView,
} from '@protarget/shared';
import { portalStatus } from '../reporting/portal-report';

/**
 * Yalnız müşterinin görebileceği alanlar seçilir. Birim fiyat YALNIZ CPM modelinde CPM göstermek için okunur
 * ve sunucuda kalır; bütçe/sözleşme tutarı hiç seçilmez (CPM tutardan türetilmez). Çarpan, oynatma ve CMS/denetim alanları hiç seçilmez.
 */
export const portalListSelect = {
  id: true, code: true, name: true, status: true, startAt: true, endAt: true, timezone: true, targetImpressions: true,
  advertiser: { select: { name: true } }, agency: { select: { name: true } },
  _count: { select: { screens: true } },
} satisfies Prisma.CampaignSelect;
export const portalDetailSelect = {
  id: true, code: true, name: true, status: true, startAt: true, endAt: true, timezone: true, targetImpressions: true,
  currency: true, pricingModel: true, unitPrice: true,
  advertiser: { select: { name: true } }, agency: { select: { name: true } },
  screens: { where: { screen: { deletedAt: null } }, orderBy: { screen: { screenId: 'asc' } }, select: { active: true, screen: { select: {
    id: true, screenId: true, name: true, active: true, locationLabel: true, venue: { select: { name: true, type: true, city: true } } } } } },
  // Yalnız onaylı kreatifler; depolama anahtarı, sağlama, ret/iptal nedeni seçilmez.
  creatives: { where: { creative: { status: 'APPROVED' } }, orderBy: { priority: 'asc' }, select: { creative: { select: {
    id: true, code: true, originalFilename: true, mime: true, durationSeconds: true, width: true, height: true,
    storageKey: true } } } },
} satisfies Prisma.CampaignSelect;
type ListRow = Prisma.CampaignGetPayload<{ select: typeof portalListSelect }>;
type DetailRow = Prisma.CampaignGetPayload<{ select: typeof portalDetailSelect }>;

export function presentPortalListItem(row: ListRow): PortalCampaignListItem {
  return {
    id: row.id, code: row.code, name: row.name, status: portalStatus(row.status),
    startAt: row.startAt.toISOString(), endAt: row.endAt.toISOString(), timezone: row.timezone,
    advertiser: row.advertiser.name, agency: row.agency?.name ?? null, screenCount: row._count.screens,
    targetImpressions: row.targetImpressions?.toString() ?? null,
  };
}

/**
 * CPM yalnız `pricingModel=CPM` iken sözleşmedeki birim fiyattan gelir. Bütçe/sözleşme tutarından türetilmez
 * (tutar × hedef gösterimden geri elde edilebilir); CPM modeli değilse ya da fiyat yoksa null.
 */
export function portalCpm(row: Pick<DetailRow, 'pricingModel' | 'unitPrice'>): string | null {
  return row.pricingModel === 'CPM' && row.unitPrice != null ? row.unitPrice.toFixed(2) : null;
}

/**
 * Teslimat başlığı: tam (kısmi olmayan) veri veren ilk kaynak (rapordaki kaynak sırası); kaynaklar toplanmaz.
 * Tam kaynak yoksa değer ve yüzde null döner, yalnız `partial` işaretlenir (eksik çarpanlı değer başlıkta gösterilmez).
 */
export function headlineDelivery(report: PortalDeliveryReport | null) {
  const source = report?.sources.find(s => s.impressions !== null && !s.partial);
  return { delivered: source?.impressions ?? null, pct: source?.deliveryPct ?? null, source: source?.source ?? null,
    partial: !source && (report?.sources.some(s => s.partial) ?? false) };
}

export function presentPortalDetail(row: DetailRow, report: PortalDeliveryReport | null): PortalCampaignDetail {
  const { delivered, pct, partial, source: headlineSource } = headlineDelivery(report);
  const { screenCount: _omit, ...base } = presentPortalListItem({ ...row, _count: { screens: row.screens.length } });
  const screens: PortalScreenView[] = row.screens.map(item => ({
    id: item.screen.id, code: item.screen.screenId, name: item.screen.name,
    location: { venue: item.screen.venue.name, venueType: item.screen.venue.type, city: item.screen.venue.city, label: item.screen.locationLabel },
    status: item.active && item.screen.active ? 'ACTIVE' : 'INACTIVE',
  }));
  const creatives: PortalCreativeView[] = row.creatives.map(({ creative }) => ({
    id: creative.id, code: creative.code, name: creative.originalFilename,
    durationSeconds: creative.durationSeconds?.toFixed() ?? null, format: creative.mime,
    width: creative.width, height: creative.height,
    // Yalnız dosyası olan (storageKey) onaylı kreatif önizlenebilir; anahtarın kendisi yanıta girmez.
    previewUrl: creative.storageKey ? `/api/v1/portal/campaigns/${row.id}/creatives/${creative.id}/file` : null,
  }));
  return {
    ...base, deliveredImpressions: delivered, deliveryPct: pct, headlineSource,
    cpm: portalCpm(row), currency: row.currency,
    // Decimal ile hesaplanır (Number() hassasiyet kaybı yok).
    remainingOrExcess: delivered !== null && row.targetImpressions != null
      ? new Prisma.Decimal(delivered).minus(row.targetImpressions.toString()).toDecimalPlaces(4).toFixed() : null,
    deliveryPartial: partial, screens, creatives, report,
  };
}
