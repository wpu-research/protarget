import { Prisma } from '@prisma/client';
import {
  applyMultiplier, DELIVERY_SOURCES, type DeliveryBreakdownRow, type DeliverySource, type SourceFigures, type SourceSummary,
} from '@protarget/shared';

export interface ReportRecord {
  source: DeliverySource; screenId: string; playedAt: Date; count: number | null; impressions: Prisma.Decimal | null;
}
export interface ReportScreen { id: string; code: string; name: string; venue: string }

const PLAYOUT_SOURCES: readonly DeliverySource[] = ['CMS_VERIFIED', 'OPERATOR_DECLARED'];
const zero = () => new Prisma.Decimal(0);
const decimalString = (value: Prisma.Decimal) => value.toDecimalPlaces(4).toFixed();

/** `rows`: records seen; `invalid`: records missing their figure (DB CHECKs forbid it; defensive). */
interface Accumulator { rows: number; invalid: number; playouts: number; declared: Prisma.Decimal }
const emptyAcc = (): Accumulator => ({ rows: 0, invalid: 0, playouts: 0, declared: zero() });
const UNKNOWN: SourceFigures = { playouts: null, declaredImpressions: null, adjustedImpressions: null };

/**
 * Gerçekleşen gösterim = gerçekleşen oynatma × kampanya çarpanı (yalnız CMS_VERIFIED / OPERATOR_DECLARED count toplamı).
 * DECLARED_IMPRESSION oynatma taşımaz: beyan edilen kişi admin'e ham olarak gösterilir, çarpılmaz, gerçekleşen null.
 * Hesap (tek çarpan, okuma anında; çarpan değişince tüm geçmiş değişir). Çarpan yoksa null.
 * Kayıt yok ya da rakamı eksik kayıt → bilinmiyor (null), asla 0 değil.
 */
function figures(source: DeliverySource, acc: Accumulator, multiplier: string | null): SourceFigures {
  if (!acc.rows || acc.invalid) return UNKNOWN;
  if (!PLAYOUT_SOURCES.includes(source)) {
    const declared = decimalString(acc.declared);
    return { playouts: null, declaredImpressions: declared, adjustedImpressions: null };
  }
  return { playouts: acc.playouts, declaredImpressions: null,
    adjustedImpressions: multiplier === null ? null : applyMultiplier(acc.playouts, multiplier) };
}

const round1 = (value: number) => Math.round(value * 10) / 10;
/** Unrounded share (0–1) of the flight elapsed at `now`. */
function elapsedRatio(startAt: Date, endAt: Date, now: Date): number {
  const span = endAt.getTime() - startAt.getTime();
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (now.getTime() - startAt.getTime()) / span));
}
/** Share of the flight already elapsed at `now`, in percent (0–100, one decimal). */
export function elapsedPct(startAt: Date, endAt: Date, now: Date): number {
  return round1(elapsedRatio(startAt, endAt, now) * 100);
}

/**
 * Delivery % against the campaign goal, per source, never across sources:
 * PLAYOUTS goal → playouts / target; IMPRESSIONS goal → gerçekleşen (ham hacim × kampanya çarpanı) / target; çarpan yoksa null.
 */
export function deliveryPct(source: DeliverySource, f: SourceFigures, goal: DeliveryGoal): number | null {
  return percentOf(f, goal, deliveryRatio(f, goal));
}
/** Gösterim hedefinde portal ile aynı Decimal/yarım-yukarı yuvarlama (impressionDeliveryPct); oynatma hedefinde round1. */
function percentOf(f: SourceFigures, goal: DeliveryGoal, ratio: number | null): number | null {
  if (ratio === null) return null;
  if (goal.primaryGoal === 'IMPRESSIONS' && f.adjustedImpressions !== null) return impressionDeliveryPct(f.adjustedImpressions, goal.targetImpressions?.toString());
  return round1(ratio * 100);
}
type DeliveryGoal = { primaryGoal: 'PLAYOUTS' | 'IMPRESSIONS' | null; targetPlayouts: bigint | null; targetImpressions: bigint | null };
/** Unrounded delivered / target, or null. */
function deliveryRatio(f: SourceFigures, goal: DeliveryGoal): number | null {
  if (goal.primaryGoal === 'PLAYOUTS') {
    if (!goal.targetPlayouts || f.playouts === null) return null;
    return f.playouts / Number(goal.targetPlayouts);
  }
  if (goal.primaryGoal === 'IMPRESSIONS') {
    if (!goal.targetImpressions) return null;
    const delivered = f.adjustedImpressions;
    if (delivered === null) return null;
    return new Prisma.Decimal(delivered).div(goal.targetImpressions.toString()).toNumber();
  }
  return null;
}

/**
 * Gösterim bazlı teslimat %: teslim ÷ hedef × 100, Decimal ile (büyük hedeflerde Number() kaybı yok), bir ondalığa yarım yukarı yuvarlanır.
 * Hedef yok/≤0 ise null. Admin gösterim raporu ve müşteri portalı bu tek fonksiyonu kullanır.
 */
export function impressionDeliveryPct(delivered: Prisma.Decimal.Value, target: Prisma.Decimal.Value | null | undefined): number | null {
  if (target === null || target === undefined) return null;
  const t = new Prisma.Decimal(target);
  if (t.lte(0)) return null;
  return new Prisma.Decimal(delivered).div(t).mul(1000).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).div(10).toNumber();
}

export function buildDeliveryReport(input: {
  records: ReportRecord[]; screens: ReportScreen[];
  /** Campaign.impressionMultiplier (decimal string); null: girilmedi → gerçekleşen/oran null. */
  multiplier: string | null;
  goal: { primaryGoal: 'PLAYOUTS' | 'IMPRESSIONS' | null; targetPlayouts: bigint | null; targetImpressions: bigint | null };
  startAt: Date; endAt: Date; now: Date;
}): { elapsedPct: number; sources: SourceSummary[]; byScreen: DeliveryBreakdownRow[]; byDay: DeliveryBreakdownRow[] } {
  const bySource = new Map<DeliverySource, Accumulator>(DELIVERY_SOURCES.map(s => [s, emptyAcc()]));
  const screenAcc = new Map<string, Map<DeliverySource, Accumulator>>();
  const dayAcc = new Map<string, Map<DeliverySource, Accumulator>>();
  const bucket = (map: Map<string, Map<DeliverySource, Accumulator>>, key: string, source: DeliverySource) => {
    let row = map.get(key);
    if (!row) { row = new Map(DELIVERY_SOURCES.map(s => [s, emptyAcc()])); map.set(key, row); }
    return row.get(source)!;
  };
  for (const record of input.records) {
    const targets = [bySource.get(record.source)!, bucket(screenAcc, record.screenId, record.source),
      bucket(dayAcc, record.playedAt.toISOString().slice(0, 10), record.source)];
    for (const acc of targets) acc.rows++;
    if (record.source === 'DECLARED_IMPRESSION') {
      if (record.impressions === null) { for (const acc of targets) acc.invalid++; continue; }
      for (const acc of targets) acc.declared = acc.declared.add(record.impressions);
      continue;
    }
    if (record.count === null) { for (const acc of targets) acc.invalid++; continue; }
    for (const acc of targets) acc.playouts += record.count;
  }
  const elapsed = elapsedRatio(input.startAt, input.endAt, input.now);
  const sources = DELIVERY_SOURCES.map(source => {
    const f = figures(source, bySource.get(source)!, input.multiplier);
    const ratio = deliveryRatio(f, input.goal);
    // Pacing from unrounded values; rounded once at the end.
    return { source, ...f, deliveryPct: percentOf(f, input.goal, ratio),
      pacing: ratio === null || elapsed === 0 ? null : Math.round((ratio / elapsed) * 100) / 100 };
  });
  const rows = (map: Map<string, Map<DeliverySource, Accumulator>>, label: (key: string) => { label: string; detail: string | null }) =>
    [...map.entries()].map(([key, accs]) => ({ key, ...label(key),
      figures: Object.fromEntries(DELIVERY_SOURCES.map(s => [s, figures(s, accs.get(s)!, input.multiplier)])) as Record<DeliverySource, SourceFigures> }));
  const screens = new Map(input.screens.map(s => [s.id, s]));
  const byScreen = rows(screenAcc, key => { const s = screens.get(key); return { label: s?.code ?? key, detail: s ? `${s.name} · ${s.venue}` : null }; })
    .sort((a, b) => a.label.localeCompare(b.label));
  const byDay = rows(dayAcc, key => ({ label: key, detail: null })).sort((a, b) => a.key.localeCompare(b.key));
  return { elapsedPct: round1(elapsed * 100), sources, byScreen, byDay };
}
