import { Prisma } from '@prisma/client';
import {
  DELIVERY_SOURCES, type AdjustedFigures, type AdjustedSourceRow, type CampaignDeliveryReport,
  type DeliverySource, type ImpressionsBreakdownRow, type RealFigures, type RealSourceRow, type SourceFigures,
} from '@protarget/shared';
import { impressionDeliveryPct } from './delivery-report';

/** Ham hacim kaynağa göre: beyan → impressions (ölçülen kişi), oynatma kaynakları → count. Veri yoksa null. */
const rawVolume = (f: SourceFigures): string | null => f.declaredImpressions ?? (f.playouts === null ? null : String(f.playouts));
const real = (f: SourceFigures): RealFigures => ({ playouts: f.playouts, declaredImpressions: f.declaredImpressions, rawVolume: rawVolume(f) });
/** Gerçekleşen = ham hacim × kampanya çarpanı (hesap `delivery-report` içinde); eksik çarpan → null. */
const adjusted = (f: SourceFigures): AdjustedFigures => ({ impressions: f.adjustedImpressions });
const rows = <T>(input: CampaignDeliveryReport['byScreen'], pick: (f: SourceFigures) => T): ImpressionsBreakdownRow<T>[] => input.map(row => ({
  key: row.key, label: row.label, detail: row.detail,
  figures: Object.fromEntries(DELIVERY_SOURCES.map(s => [s, pick(row.figures[s])])) as Record<DeliverySource, T>,
}));

/**
 * Mevcut teslimat raporundan iki görünüm üretir: "gerçek" (ham hacim, oynatma) ve "gerçekleşen" (ham hacim × kampanya çarpanı).
 * Kaynaklar yan yana kalır, toplanmaz; başlık kaynağı veri veren ilk kaynaktır (çift sayım yok).
 */
export function buildImpressionsReport(report: CampaignDeliveryReport, multiplier: string | null, suggestedMultiplier: string | null) {
  const target = report.campaign.targetImpressions === null ? null : new Prisma.Decimal(report.campaign.targetImpressions);
  const headline = report.sources.find(s => rawVolume(s) !== null);
  return {
    campaign: { id: report.campaign.id, code: report.campaign.code, name: report.campaign.name, status: report.campaign.status,
      targetImpressions: report.campaign.targetImpressions },
    generatedAt: report.generatedAt,
    impressionMultiplier: multiplier, suggestedMultiplier, headlineSource: headline?.source ?? null,
    real: {
      sources: report.sources.map((s): RealSourceRow => ({ source: s.source, ...real(s) })),
      byScreen: rows(report.byScreen, real), byDay: rows(report.byDay, real),
    },
    adjusted: {
      sources: report.sources.map((s): AdjustedSourceRow => {
        const figures = adjusted(s);
        const usable = figures.impressions !== null && target !== null && target.gt(0);
        // Decimal: büyük hedeflerde Number() hassasiyet kaybı olmaz.
        const value = usable ? new Prisma.Decimal(figures.impressions!) : null;
        return { source: s.source, ...figures,
          deliveryPct: value === null ? null : impressionDeliveryPct(value, target),
          remainingOrExcess: value === null ? null : value.minus(target!).toDecimalPlaces(4).toFixed() };
      }),
      byScreen: rows(report.byScreen, adjusted), byDay: rows(report.byDay, adjusted),
    },
  };
}
