/**
 * Impression planı: hedef gösterim ↔ oynatma dönüşümü. Saf fonksiyonlar, yan etkisiz.
 * Çarpan (multiplier) YALNIZ admin tarafında kullanılır; portal yanıtlarına asla girmez.
 * Hesap tam sayı (BigInt, çarpan × 10^4) ile yapılır; ondalık kayma yoktur.
 */

export const MULTIPLIER_MAX = 5;
/** Çarpan en çok 4 ondalık basamak taşır (DB Decimal(12,4)). */
const SCALE = 10_000n;

export type MultiplierCheck = { ok: true; value: string } | { ok: false; reason: 'EMPTY' | 'NOT_A_NUMBER' | 'NOT_POSITIVE' | 'TOO_LARGE' };

/** Çarpan > 0 ve ≤ MULTIPLIER_MAX olmalı. Boş / sayı olmayan / üstel gösterim reddedilir. */
export function checkMultiplier(input: string | number | null | undefined): MultiplierCheck {
  if (input === null || input === undefined || String(input).trim() === '') return { ok: false, reason: 'EMPTY' };
  const raw = String(input).trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) return { ok: false, reason: 'NOT_A_NUMBER' };
  const [whole, frac = ''] = raw.split('.');
  if (!/[1-9]/.test(whole + frac)) return { ok: false, reason: 'NOT_POSITIVE' };
  // Üst sınır: tam kesirle karşılaştır (5.0000 geçerli, 5.0001 değil).
  const scaled = BigInt(whole) * SCALE + BigInt((frac + '0000').slice(0, 4));
  const extra = frac.length > 4 && /[1-9]/.test(frac.slice(4));
  if (scaled > BigInt(MULTIPLIER_MAX) * SCALE || (scaled === BigInt(MULTIPLIER_MAX) * SCALE && extra)) return { ok: false, reason: 'TOO_LARGE' };
  return { ok: true, value: raw };
}
export const isValidMultiplier = (input: string | number | null | undefined) => checkMultiplier(input).ok;

/** Hesap yalnız > 0 ve biçimi arar; üst sınır (≤ 5) girişte checkMultiplier ile uygulanır, eski kayıtlar hesaplanabilsin diye burada değil. */
function scaledMultiplier(multiplier: string | number): bigint {
  const raw = String(multiplier).trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) throw new RangeError('Invalid multiplier: NOT_A_NUMBER');
  const [whole, frac = ''] = raw.split('.');
  const scaled = BigInt(whole) * SCALE + BigInt((frac + '0000').slice(0, 4));
  if (scaled === 0n) throw new RangeError('Invalid multiplier: NOT_POSITIVE');
  return scaled;
}
function count(value: number | string | bigint, name: string): bigint {
  const big = typeof value === 'bigint' ? value : BigInt(value);
  if (big < 0n) throw new RangeError(`${name} must not be negative`);
  return big;
}

/** requiredPlayouts = ceil(targetImpressions / multiplier). */
export function requiredPlayouts(targetImpressions: number | string | bigint, multiplier: string | number): number {
  const target = count(targetImpressions, 'targetImpressions');
  const m = scaledMultiplier(multiplier);
  return Number((target * SCALE + m - 1n) / m);
}
/** plannedImpressions = playouts × multiplier (en çok 4 ondalık). */
export function plannedImpressions(playouts: number | string | bigint, multiplier: string | number): number {
  return Number(count(playouts, 'playouts') * scaledMultiplier(multiplier)) / Number(SCALE);
}
/** Planlanan − hedef: ≥ 0 fazla (excess), < 0 eksik (kalan). */
export function remainingOrExcess(planned: number, targetImpressions: number | string | bigint): number {
  return Math.round((planned - Number(count(targetImpressions, 'targetImpressions'))) * 1e4) / 1e4;
}
/** delivered / target × 100; hedef 0 veya yoksa null. Bir ondalığa yuvarlanır. */
export function deliveryPct(delivered: number, target: number | null | undefined): number | null {
  if (!target || target <= 0 || !Number.isFinite(delivered)) return null;
  return Math.round((delivered / target) * 1000) / 10;
}
/** CPM = tutar / gösterim × 1000; gösterim 0/yok ise null. */
export function cpmOf(amount: number, impressions: number): number | null {
  if (!(impressions > 0) || !Number.isFinite(amount)) return null;
  return Math.round((amount / impressions) * 1000 * 100) / 100;
}

export interface ImpressionPlan {
  targetImpressions: string;
  /** Etkin çarpan: ekranların geçerli onaylı çarpanlarının basit ortalaması (4 ondalık). */
  multiplier: string;
  /** Çarpanı olan / olmayan ekran sayısı. */
  screensWithMultiplier: number; screensWithoutMultiplier: number;
  /** Çarpanı birbirinden farklı mı (ortalama yaklaşıktır). */
  multiplierVaries: boolean;
  requiredPlayouts: string;
  plannedImpressions: string;
  /** < 0: eksik, ≥ 0: fazla. */
  remainingOrExcess: string;
  /** Bilinmiyorsa null. */
  cpm: string | null; cpmSource: 'UNIT_PRICE' | 'DERIVED' | null; currency: string;
}

/** Ekran çarpanlarının basit ortalaması (4 ondalık, tam sayı aritmetiği); boşsa null. */
export function averageMultiplier(values: string[]): string | null {
  if (!values.length) return null;
  // Eski (>5) kayıtlar toleranslı okunur; doğrulama yalnız yeni girişte.
  const total = values.reduce((sum, value) => { const [w, f = ''] = value.split('.'); return sum + BigInt(w) * SCALE + BigInt((f + '0000').slice(0, 4)); }, 0n);
  const n = BigInt(values.length);
  const avg = (total + n / 2n) / n;
  return `${avg / SCALE}.${String(avg % SCALE).padStart(4, '0')}`;
}

export interface ImpressionPlanInput {
  targetImpressions: bigint | number | string | null;
  /** Her ekranın geçerli onaylı çarpanı; çarpanı olmayan ekran için null. */
  screenMultipliers: (string | null)[];
  pricingModel: 'CPM' | 'CPP' | 'FIXED' | 'PG' | null;
  unitPrice: string | null; contractedAmount: string | null; budget: string | null; currency: string;
}
/** Hedef gösterim yoksa/0 ise ya da hiçbir ekranın çarpanı yoksa null (uydurma sayı üretilmez). */
export function buildImpressionPlan(input: ImpressionPlanInput): ImpressionPlan | null {
  if (input.targetImpressions == null) return null;
  const target = BigInt(input.targetImpressions);
  const known = input.screenMultipliers.filter((value): value is string => value !== null);
  const avg = averageMultiplier(known);
  if (target <= 0n || avg === null || Number(avg) <= 0) return null;
  const playouts = requiredPlayouts(target, avg);
  const planned = plannedImpressions(playouts, avg);
  let cpm: number | null = null; let cpmSource: ImpressionPlan['cpmSource'] = null;
  if (input.pricingModel === 'CPM' && input.unitPrice != null) { cpm = Number(input.unitPrice); cpmSource = 'UNIT_PRICE'; }
  else {
    const amount = input.contractedAmount ?? input.budget;
    if (amount != null) { cpm = cpmOf(Number(amount), Number(target)); cpmSource = cpm === null ? null : 'DERIVED'; }
  }
  return {
    targetImpressions: target.toString(), multiplier: avg,
    screensWithMultiplier: known.length, screensWithoutMultiplier: input.screenMultipliers.length - known.length,
    multiplierVaries: new Set(known.map(value => Number(value))).size > 1,
    requiredPlayouts: String(playouts), plannedImpressions: String(planned),
    remainingOrExcess: String(remainingOrExcess(planned, target)),
    cpm: cpm === null ? null : cpm.toFixed(2), cpmSource, currency: input.currency,
  };
}
