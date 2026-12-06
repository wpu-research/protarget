/**
 * Impression planı: hedef gösterim ↔ oynatma dönüşümü. Saf fonksiyonlar, yan etkisiz.
 * Çarpan (multiplier) YALNIZ admin tarafında kullanılır; portal yanıtlarına asla girmez.
 * Hesap tam sayı (BigInt, çarpan × 10^4) ile yapılır; ondalık kayma yoktur.
 */

/** Çarpan en çok 4 ondalık basamak taşır (DB Decimal(12,4)). */
const SCALE = 10_000n;
/** Depolama sınırı (DB Decimal(12,4)): iş kuralı değil; taşma 500 yerine 400 olsun diye. */
const MULTIPLIER_STORAGE_MAX = 99_999_999n * SCALE + 9_999n;

export type MultiplierCheck = { ok: true; value: string } | { ok: false; reason: 'EMPTY' | 'NOT_A_NUMBER' | 'NOT_POSITIVE' | 'TOO_PRECISE' | 'TOO_LARGE' };

/** Çarpan > 0 ve en çok 4 ondalıklı olmalı; iş kuralı üst sınırı YOK (kampanya çarpanı 102 olabilir). Tek sınır depolama: Decimal(12,4) en çok 99999999.9999 taşır (aşan değer TOO_LARGE). Boş / sayı olmayan / üstel gösterim reddedilir. Tek doğrulama kuralı (DTO da bunu kullanır). */
export function checkMultiplier(input: string | number | null | undefined): MultiplierCheck {
  if (input === null || input === undefined || String(input).trim() === '') return { ok: false, reason: 'EMPTY' };
  const raw = String(input).trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) return { ok: false, reason: 'NOT_A_NUMBER' };
  const [whole, frac = ''] = raw.split('.');
  const scaled = BigInt(whole) * SCALE + BigInt((frac + '0000').slice(0, 4));
  // 4 ondalıktan sonra kesilince 0 kalan değer (0.00001) pozitif sayılmaz; kalan fazla basamak reddedilir.
  if (scaled === 0n) return { ok: false, reason: 'NOT_POSITIVE' };
  if (frac.length > 4) return { ok: false, reason: 'TOO_PRECISE' };
  if (scaled > MULTIPLIER_STORAGE_MAX) return { ok: false, reason: 'TOO_LARGE' };
  return { ok: true, value: raw };
}
export const isValidMultiplier = (input: string | number | null | undefined) => checkMultiplier(input).ok;

/** Hesap yalnız > 0 ve biçimi arar (üst sınır yoktur). */
function scaledMultiplier(multiplier: string | number): bigint {
  const raw = String(multiplier).trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) throw new RangeError('Invalid multiplier: NOT_A_NUMBER');
  const [whole, frac = ''] = raw.split('.');
  const scaled = BigInt(whole) * SCALE + BigInt((frac + '0000').slice(0, 4));
  if (scaled === 0n) throw new RangeError('Invalid multiplier: NOT_POSITIVE');
  return scaled;
}
/** 10^4 ile ölçekli tam sayıyı ondalık metne çevirir (gereksiz sıfırlar atılır). */
function formatScaled(scaled: bigint): string {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const frac = String(abs % SCALE).padStart(4, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${abs / SCALE}${frac ? `.${frac}` : ''}`;
}
/** Ondalık metni (en çok 4 ondalık) 10^4 ile ölçekli tam sayıya çevirir; fazla ondalık yarım yukarı yuvarlanır. */
function scaledDecimal(value: number | string | bigint, name: string): bigint {
  const raw = String(value).trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) throw new RangeError(`${name} must be a non-negative decimal`);
  const [whole, frac = ''] = raw.split('.');
  const base = BigInt(whole) * SCALE + BigInt((frac + '0000').slice(0, 4));
  return frac.length > 4 && frac[4] >= '5' ? base + 1n : base;
}
/**
 * Gerçekleşen gösterim = ham hacim × kampanya çarpanı (BigInt ölçekli; ondalık kayma yok). Sonuç en çok 4 ondalık, yarım yukarı.
 * Ham hacim kaynağa göre verilir (DECLARED_IMPRESSION: ölçülen kişi, CMS_VERIFIED/OPERATOR_DECLARED: oynatma).
 */
export function applyMultiplier(rawVolume: number | string | bigint, multiplier: string | number): string {
  const product = scaledDecimal(rawVolume, 'rawVolume') * scaledMultiplier(multiplier); // ölçek 10^8
  return formatScaled((product + SCALE / 2n) / SCALE);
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
/**
 * Gerçekleşen oynatmanın plana (gerekli oynatma) göre ilerlemesi. BigInt; yuvarlama yarım yukarı, bir ondalık.
 * `remainingOrExcess` = teslim − gerekli (< 0 kalan, ≥ 0 fazla). Gerekli ≤ 0 ise yüzde null.
 */
export function playoutProgress(delivered: number | string | bigint, required: number | string | bigint):
  { pct: number | null; remainingOrExcess: string } {
  const d = count(delivered, 'delivered'), r = count(required, 'required');
  const diff = d - r;
  if (r === 0n) return { pct: null, remainingOrExcess: diff.toString() };
  return { pct: Number((d * 1000n * 2n + r) / (r * 2n)) / 10, remainingOrExcess: diff.toString() };
}
/**
 * Hedef gösterim = bütçe / CPM × 1000, yukarı yuvarlanır (200000 / 1200 × 1000 = 166666,67 → 166667).
 * Tam sayı aritmetiği (en çok 4 ondalık); bütçe/CPM eksik, geçersiz ya da CPM 0 ise null.
 */
export function targetImpressionsFromBudget(budget: string | null, cpm: string | null): string | null {
  const parse = (v: string | null) => {
    if (v === null || !/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(v.trim())) return null;
    const [w, f = ''] = v.trim().split('.');
    return BigInt(w) * SCALE + BigInt((f + '0000').slice(0, 4));
  };
  const b = parse(budget); const c = parse(cpm);
  if (b === null || c === null || c === 0n || b === 0n) return null;
  return ((b * 1000n + c - 1n) / c).toString();
}
/** CPM = tutar / gösterim × 1000; gösterim 0/yok ise null. */
export function cpmOf(amount: number, impressions: number): number | null {
  if (!(impressions > 0) || !Number.isFinite(amount)) return null;
  return Math.round((amount / impressions) * 1000 * 100) / 100;
}

export interface ImpressionPlan {
  targetImpressions: string;
  /** Etkin çarpan: kampanya çarpanı varsa o, yoksa önerilen değer (ekran çarpanlarının ortalaması). */
  multiplier: string;
  /** CAMPAIGN: elle girilen kampanya çarpanı; SUGGESTED: yalnız öneri (kampanya çarpanı girilmedi, plan yaklaşıktır). */
  multiplierSource: 'CAMPAIGN' | 'SUGGESTED';
  /** Ekranların geçerli onaylı çarpanlarının basit ortalaması (4 ondalık); hiçbirinde çarpan yoksa null. Yalnız öneri, otomatik yazılmaz. */
  suggestedMultiplier: string | null;
  /** Çarpanı olan / olmayan ekran sayısı. */
  screensWithMultiplier: number; screensWithoutMultiplier: number;
  /** true: kampanya çarpanı yok ve bazı ekranların çarpanı da yok; plan eksik veriye dayanır ve yalnız yaklaşıktır (UI belirgin uyarır). */
  incomplete: boolean;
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
  const total = values.reduce((sum, value) => { const [w, f = ''] = value.split('.'); return sum + BigInt(w) * SCALE + BigInt((f + '0000').slice(0, 4)); }, 0n);
  const n = BigInt(values.length);
  const avg = (total + n / 2n) / n;
  return `${avg / SCALE}.${String(avg % SCALE).padStart(4, '0')}`;
}

export interface ImpressionPlanInput {
  targetImpressions: bigint | number | string | null;
  /** Her ekranın geçerli onaylı çarpanı; çarpanı olmayan ekran için null. */
  screenMultipliers: (string | null)[];
  /** Kampanyaya elle girilen çarpan (Campaign.impressionMultiplier); yoksa null. */
  campaignMultiplier?: string | null;
  pricingModel: 'CPM' | 'CPP' | 'FIXED' | 'PG' | null;
  unitPrice: string | null; contractedAmount: string | null; budget: string | null; currency: string;
}
/** Hedef gösterim yoksa/0 ise, onluk tam sayı değilse ya da hiçbir ekranın çarpanı yoksa null (uydurma sayı üretilmez). */
export function buildImpressionPlan(input: ImpressionPlanInput): ImpressionPlan | null {
  if (input.targetImpressions == null) return null;
  // Geçersiz hedef (ör. "abc", ondalık) 500 değil null döner; tutarlar uçtan uca BigInt/string kalır.
  let target: bigint;
  const rawTarget = input.targetImpressions;
  // Yalnız onluk tam sayı: BigInt("0x10") / "0b1" / " 5 " gibi girdiler ve güvenli olmayan number'lar reddedilir.
  if (typeof rawTarget === 'string' ? !/^\d+$/.test(rawTarget) : typeof rawTarget === 'number' && !Number.isSafeInteger(rawTarget)) return null;
  try { target = BigInt(rawTarget); } catch { return null; }
  const known = input.screenMultipliers.filter((value): value is string => value !== null);
  const suggested = averageMultiplier(known);
  const campaign = input.campaignMultiplier ?? null;
  const avg = campaign ?? suggested;
  if (target <= 0n || avg === null || Number(avg) <= 0) return null;
  const m = scaledMultiplier(avg);
  const playouts = (target * SCALE + m - 1n) / m;
  const plannedScaled = playouts * m;
  let cpm: number | null = null; let cpmSource: ImpressionPlan['cpmSource'] = null;
  if (input.pricingModel === 'CPM' && input.unitPrice != null) { cpm = Number(input.unitPrice); cpmSource = 'UNIT_PRICE'; }
  else {
    const amount = input.contractedAmount ?? input.budget;
    if (amount != null) { cpm = cpmOf(Number(amount), Number(target)); cpmSource = cpm === null ? null : 'DERIVED'; }
  }
  return {
    targetImpressions: target.toString(), multiplier: avg,
    multiplierSource: campaign !== null ? 'CAMPAIGN' : 'SUGGESTED', suggestedMultiplier: suggested,
    screensWithMultiplier: known.length, screensWithoutMultiplier: input.screenMultipliers.length - known.length,
    incomplete: campaign === null && input.screenMultipliers.length - known.length > 0,
    multiplierVaries: new Set(known.map(value => scaledMultiplier(value))).size > 1,
    requiredPlayouts: playouts.toString(), plannedImpressions: formatScaled(plannedScaled),
    remainingOrExcess: formatScaled(plannedScaled - target * SCALE),
    cpm: cpm === null ? null : cpm.toFixed(2), cpmSource, currency: input.currency,
  };
}
