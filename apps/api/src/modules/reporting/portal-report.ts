import {
  deliveryPct, DELIVERY_SOURCES, type CampaignDeliveryReport, type DeliveryBreakdownRow, type DeliverySource, type PortalBreakdownRow,
  type PortalCampaignStatus, type PortalDeliveryReport, type PortalSourceFigures, type SourceFigures,
} from '@protarget/shared';

/** Operatör/CMS durumları müşteriye ana duruma indirgenir; DRAFT/READY_FOR_REVIEW portala hiç girmez. */
export function portalStatus(status: string): PortalCampaignStatus {
  switch (status) {
    case 'LIVE': case 'LIVE_WITH_EXTERNAL_ERROR': case 'PAUSING': case 'RESUMING': return 'LIVE';
    case 'PAUSED': case 'PAUSED_WITH_EXTERNAL_ERROR': return 'PAUSED';
    case 'COMPLETED': case 'CANCELLED': case 'READY': return status;
    default: return 'READY';
  }
}

/** Yalnız çarpanlı gösterim ve "kısmi" bayrağı; ham oynatma sayısı ve kapsanmayan sayı atılır. */
export function portalFigures(f: SourceFigures): PortalSourceFigures {
  return { impressions: f.declaredImpressions ?? f.estimatedImpressions, partial: (f.uncoveredPlayouts ?? 0) > 0 };
}
const rows = (input: DeliveryBreakdownRow[]): PortalBreakdownRow[] => input.map(row => ({
  key: row.key, label: row.label, detail: row.detail,
  figures: Object.fromEntries(DELIVERY_SOURCES.map(s => [s, portalFigures(row.figures[s])])) as Record<DeliverySource, PortalSourceFigures>,
}));

/**
 * Beyaz liste: yeni bir alan admin raporuna eklense bile müşteriye geçmez.
 * deliveryPct/pacing burada çarpanlı gösterim ÷ hedef gösterimden yeniden hesaplanır (oynatma hedefi/oranı kullanılmaz);
 * kısmi (eksik çarpan) veride null döner.
 */
export function toPortalReport(report: CampaignDeliveryReport): PortalDeliveryReport {
  const c = report.campaign;
  return {
    campaign: {
      id: c.id, code: c.code, name: c.name, status: portalStatus(c.status), startAt: c.startAt, endAt: c.endAt, timezone: c.timezone,
      targetImpressions: c.targetImpressions, advertiser: c.advertiser, agency: c.agency,
    },
    generatedAt: report.generatedAt, elapsedPct: report.elapsedPct,
    sources: report.sources.map(s => {
      const figures = portalFigures(s);
      const target = c.targetImpressions === null ? null : Number(c.targetImpressions);
      const pct = figures.impressions === null || figures.partial ? null : deliveryPct(Number(figures.impressions), target);
      const pacing = pct === null || report.elapsedPct <= 0 ? null : Math.round((pct / report.elapsedPct) * 100) / 100;
      return { source: s.source, ...figures, deliveryPct: pct, pacing };
    }),
    byScreen: rows(report.byScreen), byDay: rows(report.byDay),
  };
}
