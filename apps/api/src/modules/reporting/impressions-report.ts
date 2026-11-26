import { Prisma } from '@prisma/client';
import {
  DELIVERY_SOURCES, type AdjustedFigures, type AdjustedSourceRow, type CampaignDeliveryReport,
  type DeliverySource, type ImpressionsBreakdownRow, type RealFigures, type RealSourceRow, type ScreenMultiplierVersions, type SourceFigures,
} from '@protarget/shared';
import type { ReportRecord, ReportScreen } from './delivery-report';
import { profileAt } from './delivery-report';

/** Çarpan versiyonu bilgisi dahil onaylı tüm-ekran profili. */
export interface VersionedMultiplier { screenId: string; value: Prisma.Decimal; validFrom: Date; validTo: Date | null; version: number }

const real = (f: SourceFigures): RealFigures => ({ playouts: f.playouts, declaredImpressions: f.declaredImpressions });
/** Doğrudan beyan çarpansızdır; oynatma kaynağında çarpanlı değer = oynatma × çarpan. */
const adjusted = (f: SourceFigures): AdjustedFigures => ({ impressions: f.declaredImpressions ?? f.estimatedImpressions, uncoveredPlayouts: f.uncoveredPlayouts });
const rows = <T>(input: CampaignDeliveryReport['byScreen'], pick: (f: SourceFigures) => T): ImpressionsBreakdownRow<T>[] => input.map(row => ({
  key: row.key, label: row.label, detail: row.detail,
  figures: Object.fromEntries(DELIVERY_SOURCES.map(s => [s, pick(row.figures[s])])) as Record<DeliverySource, T>,
}));

/** Ekran başına, kayıtların oynatma tarihinde geçerli olan çarpan versiyonları (yalnız oynatma kaynakları). */
export function appliedMultiplierVersions(records: ReportRecord[], multipliers: VersionedMultiplier[], screens: ReportScreen[]): ScreenMultiplierVersions[] {
  const byScreen = new Map<string, VersionedMultiplier[]>();
  for (const m of multipliers) (byScreen.get(m.screenId) ?? byScreen.set(m.screenId, []).get(m.screenId)!).push(m);
  const used = new Map<string, Map<number, VersionedMultiplier>>();
  const uncovered = new Map<string, number>();
  for (const record of records) {
    if (record.source === 'DECLARED_IMPRESSION' || record.count === null) continue;
    const profiles = byScreen.get(record.screenId) ?? [];
    // Değeri üreten profil, rapordaki hesapla aynı deterministik seçimle (validFrom desc, version desc) bulunur.
    const hit = profileAt(profiles, record.playedAt);
    if (!hit) { uncovered.set(record.screenId, (uncovered.get(record.screenId) ?? 0) + record.count); continue; }
    (used.get(record.screenId) ?? used.set(record.screenId, new Map()).get(record.screenId)!).set(hit.version, hit);
  }
  const names = new Map(screens.map(s => [s.id, s.code]));
  return [...new Set([...used.keys(), ...uncovered.keys()])].map(screenId => ({
    screenId, code: names.get(screenId) ?? screenId, uncoveredPlayouts: uncovered.get(screenId) ?? 0,
    versions: [...(used.get(screenId)?.values() ?? [])].sort((a, b) => a.version - b.version).map(p => ({
      version: p.version, value: p.value.toDecimalPlaces(4).toFixed(), validFrom: p.validFrom.toISOString(), validTo: p.validTo?.toISOString() ?? null })),
  })).sort((a, b) => a.code.localeCompare(b.code));
}

/** Mevcut teslimat raporundan iki ayrı görünüm üretir; hedef/kalan/fazla/% ortak `impression-plan` fonksiyonlarıyla. */
export function buildImpressionsReport(report: CampaignDeliveryReport, multipliers: ScreenMultiplierVersions[]) {
  const target = report.campaign.targetImpressions === null ? null : new Prisma.Decimal(report.campaign.targetImpressions);
  return {
    campaign: { id: report.campaign.id, code: report.campaign.code, name: report.campaign.name, status: report.campaign.status,
      targetImpressions: report.campaign.targetImpressions },
    generatedAt: report.generatedAt,
    real: {
      sources: report.sources.map((s): RealSourceRow => ({ source: s.source, ...real(s) })),
      byScreen: rows(report.byScreen, real), byDay: rows(report.byDay, real),
    },
    adjusted: {
      sources: report.sources.map((s): AdjustedSourceRow => {
        const figures = adjusted(s);
        const usable = figures.impressions !== null && !(figures.uncoveredPlayouts ?? 0) && target !== null && target.gt(0);
        // Decimal: büyük hedeflerde Number() hassasiyet kaybı olmaz.
        const value = usable ? new Prisma.Decimal(figures.impressions!) : null;
        return { source: s.source, ...figures,
          deliveryPct: value === null ? null : value.div(target!).mul(1000).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).div(10).toNumber(),
          remainingOrExcess: value === null ? null : value.minus(target!).toDecimalPlaces(4).toFixed() };
      }),
      byScreen: rows(report.byScreen, adjusted), byDay: rows(report.byDay, adjusted),
    },
    multipliers,
  };
}
