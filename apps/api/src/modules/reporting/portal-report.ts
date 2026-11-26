import { Logger } from '@nestjs/common';
import {
  type CampaignStatus, type CampaignDeliveryReport, type PortalCampaignStatus, type PortalDeliveryReport, type PortalSourceFigures, type SourceFigures,
} from '@protarget/shared';
import { impressionDeliveryPct } from './delivery-report';

const logger = new Logger('PortalReport');
/** Derleme zamanı kapsam denetimi `never` ile kalır; çalışma anında bilinmeyen durum portalı 500'e düşürmez: loglanır, güvenli taraf READY. */
function unknownStatus(value: never): PortalCampaignStatus {
  logger.error(`Unhandled campaign status: ${String(value)}`);
  return 'READY';
}
/**
 * Operatör/CMS durumları müşteriye ana duruma indirgenir. Switch kapsamlıdır: yeni bir CampaignStatus eklenirse derleme hatası verir.
 * DRAFT/READY_FOR_REVIEW portal sorgusunda dışlanır (portalCampaignWhere); buraya gelirse güvenli taraf READY.
 */
export function portalStatus(status: CampaignStatus): PortalCampaignStatus {
  switch (status) {
    case 'LIVE': case 'LIVE_WITH_EXTERNAL_ERROR': case 'PAUSING': case 'RESUMING': return 'LIVE';
    case 'PAUSED': case 'PAUSED_WITH_EXTERNAL_ERROR': return 'PAUSED';
    case 'COMPLETED': case 'CANCELLED': case 'READY': return status;
    case 'DRAFT': case 'READY_FOR_REVIEW': return 'READY';
    default: return unknownStatus(status);
  }
}

/** Yalnız çarpanlı gösterim ve "kısmi" bayrağı; ham oynatma sayısı ve kapsanmayan sayı atılır. */
export function portalFigures(f: SourceFigures): PortalSourceFigures {
  return { impressions: f.declaredImpressions ?? f.estimatedImpressions, partial: (f.uncoveredPlayouts ?? 0) > 0 };
}
/**
 * Beyaz liste: yeni bir alan admin raporuna eklense bile müşteriye geçmez.
 * deliveryPct/pacing burada çarpanlı gösterim ÷ hedef gösterimden yeniden hesaplanır (oynatma hedefi/oranı kullanılmaz);
 * kısmi (eksik çarpan) veride null döner. Ekran/gün kırılımı portala verilmez: kırılım toplamlarından çarpan/oynatma türetilebilir.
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
      const target = c.targetImpressions;
      const pct = figures.impressions === null || figures.partial ? null : impressionDeliveryPct(figures.impressions, target);
      const pacing = pct === null || report.elapsedPct <= 0 ? null : Math.round((pct / report.elapsedPct) * 100) / 100;
      return { source: s.source, ...figures, deliveryPct: pct, pacing };
    }),
  };
}
