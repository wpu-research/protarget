import { Prisma } from '@prisma/client';
import {
  cpmOf, remainingOrExcess, type PortalCampaignDetail, type PortalCampaignListItem, type PortalCreativeView,
  type PortalDeliveryReport, type PortalScreenView,
} from '@protarget/shared';
import { portalStatus } from '../reporting/portal-report';

/**
 * Yalnız müşterinin görebileceği alanlar seçilir. Bütçe/sözleşme/fiyat alanları YALNIZ CPM hesabı için okunur
 * ve sunucuda kalır (sunum fonksiyonu bunları döndürmez). Çarpan, oynatma ve CMS/denetim alanları hiç seçilmez.
 */
export const portalListSelect = {
  id: true, code: true, name: true, status: true, startAt: true, endAt: true, timezone: true, targetImpressions: true,
  advertiser: { select: { name: true } }, agency: { select: { name: true } },
  _count: { select: { screens: true } },
} satisfies Prisma.CampaignSelect;
export const portalDetailSelect = {
  id: true, code: true, name: true, status: true, startAt: true, endAt: true, timezone: true, targetImpressions: true,
  currency: true, pricingModel: true, unitPrice: true, contractedAmount: true, budget: true,
  advertiser: { select: { name: true } }, agency: { select: { name: true } },
  screens: { where: { screen: { deletedAt: null } }, orderBy: { screen: { screenId: 'asc' } }, select: { active: true, screen: { select: {
    id: true, screenId: true, name: true, active: true, locationLabel: true, venue: { select: { name: true, type: true, city: true } } } } } },
  // Yalnız onaylı kreatifler; depolama anahtarı, sağlama, ret/iptal nedeni seçilmez.
  creatives: { where: { creative: { status: 'APPROVED' } }, orderBy: { priority: 'asc' }, select: { creative: { select: {
    id: true, code: true, originalFilename: true, mime: true, durationSeconds: true, width: true, height: true } } } },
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

/** CPM: CPM modelinde birim fiyat; aksi halde sözleşme/bütçe ÷ hedef gösterim × 1000. Tutarın kendisi dönmez. */
export function portalCpm(row: Pick<DetailRow, 'pricingModel' | 'unitPrice' | 'contractedAmount' | 'budget' | 'targetImpressions'>): string | null {
  if (row.pricingModel === 'CPM' && row.unitPrice != null) return Number(row.unitPrice).toFixed(2);
  const amount = row.contractedAmount ?? row.budget;
  if (amount == null || row.targetImpressions == null) return null;
  const cpm = cpmOf(Number(amount), Number(row.targetImpressions));
  return cpm === null ? null : cpm.toFixed(2);
}

/** Teslimat başlığı: veri olan ilk kaynak (rapordaki kaynak sırası); kaynaklar toplanmaz. */
export function headlineDelivery(report: PortalDeliveryReport | null) {
  const source = report?.sources.find(s => s.impressions !== null);
  return { delivered: source?.impressions ?? null, pct: source?.deliveryPct ?? null, partial: source?.partial ?? false };
}

export function presentPortalDetail(row: DetailRow, report: PortalDeliveryReport | null): PortalCampaignDetail {
  const { delivered, pct, partial } = headlineDelivery(report);
  const { screenCount: _omit, ...base } = presentPortalListItem({ ...row, _count: { screens: row.screens.length } });
  const screens: PortalScreenView[] = row.screens.map(item => ({
    id: item.screen.id, code: item.screen.screenId, name: item.screen.name,
    location: { venue: item.screen.venue.name, venueType: item.screen.venue.type, city: item.screen.venue.city, label: item.screen.locationLabel },
    status: item.active && item.screen.active ? 'ACTIVE' : 'INACTIVE',
  }));
  const creatives: PortalCreativeView[] = row.creatives.map(({ creative }) => ({
    id: creative.id, code: creative.code, name: creative.originalFilename,
    durationSeconds: creative.durationSeconds?.toFixed() ?? null, format: creative.mime,
    width: creative.width, height: creative.height, previewUrl: null,
  }));
  return {
    ...base, deliveredImpressions: delivered, deliveryPct: pct,
    cpm: portalCpm(row), currency: row.currency,
    remainingOrExcess: delivered !== null && row.targetImpressions != null
      ? String(remainingOrExcess(Number(delivered), row.targetImpressions)) : null,
    deliveryPartial: partial, screens, creatives, report,
  };
}
