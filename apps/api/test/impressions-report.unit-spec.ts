import { Prisma } from '@prisma/client';
import { buildDeliveryReport } from '../src/modules/reporting/delivery-report';
import { appliedMultiplierVersions, buildImpressionsReport } from '../src/modules/reporting/impressions-report';
import { toPortalReport } from '../src/modules/reporting/portal-report';
import { readFileSync } from 'fs';
import { join } from 'path';

const d = (iso: string) => new Date(iso);
const dec = (v: string) => new Prisma.Decimal(v);
const screens = [{ id: 's1', code: 'SCR-1', name: 'Ön', venue: 'Vapur' }, { id: 's2', code: 'SCR-2', name: 'Arka', venue: 'Vapur' }];
const multipliers = [
  { screenId: 's1', value: dec('2.5'), validFrom: d('2026-11-01T00:00:00Z'), validTo: d('2026-11-10T00:00:00Z'), version: 1 },
  { screenId: 's1', value: dec('3'), validFrom: d('2026-11-10T00:00:00Z'), validTo: null, version: 2 },
];
const records = [
  { source: 'CMS_VERIFIED' as const, screenId: 's1', playedAt: d('2026-11-09T10:00:00Z'), count: 4, impressions: null },
  { source: 'CMS_VERIFIED' as const, screenId: 's1', playedAt: d('2026-11-10T10:00:00Z'), count: 6, impressions: null },
  { source: 'DECLARED_IMPRESSION' as const, screenId: 's2', playedAt: d('2026-11-10T11:00:00Z'), count: null, impressions: dec('40') },
];
function admin(targetImpressions: bigint | null, recs = records, mult = multipliers) {
  const goal = { primaryGoal: 'IMPRESSIONS' as const, targetPlayouts: null, targetImpressions };
  const core = buildDeliveryReport({ records: recs, multipliers: mult, screens, goal, startAt: d('2026-11-01T00:00:00Z'), endAt: d('2026-11-21T00:00:00Z'), now: d('2026-11-11T00:00:00Z') });
  return { campaign: { id: 'c1', code: 'CMP-1', name: 'K', status: 'LIVE' as const, startAt: '2026-11-01T00:00:00.000Z', endAt: '2026-11-21T00:00:00.000Z', timezone: 'UTC',
    primaryGoal: 'IMPRESSIONS' as const, targetPlayouts: null, targetImpressions: targetImpressions?.toString() ?? null, advertiser: 'A', agency: null },
    generatedAt: '2026-11-11T00:00:00.000Z', voidedRecords: 0, ...core };
}

describe('impressions report (real vs adjusted)', () => {
  const report = admin(100n);
  const view = buildImpressionsReport(report, appliedMultiplierVersions(records, multipliers, screens));
  it('real series holds raw playouts only; adjusted holds playouts x multiplier', () => {
    expect(view.real.sources[0]).toEqual({ source: 'CMS_VERIFIED', playouts: 10, declaredImpressions: null });
    expect(view.real.sources[2]).toEqual({ source: 'DECLARED_IMPRESSION', playouts: null, declaredImpressions: '40' });
    expect(JSON.stringify(view.real)).not.toMatch(/estimated|multiplier|"28"/);
    // 4 x 2.5 + 6 x 3 = 28; declared 40 is not multiplied
    expect(view.adjusted.sources[0]).toMatchObject({ impressions: '28', uncoveredPlayouts: 0, deliveryPct: 28, remainingOrExcess: '-72' });
    expect(view.adjusted.sources[2]).toMatchObject({ impressions: '40', deliveryPct: 40 });
    expect(view.adjusted.byDay.map(r => r.key)).toEqual(['2026-11-09', '2026-11-10']);
    expect(view.real.byDay[1].figures.CMS_VERIFIED.playouts).toBe(6);
    expect(view.adjusted.byScreen[0].figures.CMS_VERIFIED.impressions).toBe('28');
  });
  it('reports the multiplier versions that applied, per screen', () => {
    expect(view.multipliers).toEqual([{ screenId: 's1', code: 'SCR-1', uncoveredPlayouts: 0, versions: [
      { version: 1, value: '2.5', validFrom: '2026-11-01T00:00:00.000Z', validTo: '2026-11-10T00:00:00.000Z' },
      { version: 2, value: '3', validFrom: '2026-11-10T00:00:00.000Z', validTo: null }] }]);
  });
  it('excess is positive; no target or partial coverage gives null instead of a made-up number', () => {
    expect(buildImpressionsReport(admin(20n), []).adjusted.sources[0]).toMatchObject({ remainingOrExcess: '8', deliveryPct: 140 });
    expect(buildImpressionsReport(admin(null), []).adjusted.sources[0]).toMatchObject({ impressions: '28', deliveryPct: null, remainingOrExcess: null });
    const partial = admin(100n, records, []);
    const v = buildImpressionsReport(partial, appliedMultiplierVersions(records, [], screens));
    expect(v.adjusted.sources[0]).toMatchObject({ uncoveredPlayouts: 10, deliveryPct: null, remainingOrExcess: null });
    expect(v.multipliers).toEqual([{ screenId: 's1', code: 'SCR-1', uncoveredPlayouts: 10, versions: [] }]);
  });
  it('a fully uncovered playout row is null, never "0"', () => {
    const v = buildImpressionsReport(admin(100n, records, []), []);
    expect(v.adjusted.sources[0]).toMatchObject({ impressions: null, uncoveredPlayouts: 10, deliveryPct: null, remainingOrExcess: null });
    expect(v.adjusted.byScreen[0].figures.CMS_VERIFIED.impressions).toBeNull();
    expect(v.adjusted.byDay[0].figures.CMS_VERIFIED.impressions).toBeNull();
    // declared impressions are not affected by missing multipliers
    expect(v.adjusted.sources[2].impressions).toBe('40');
  });
  it('overlapping profiles resolve deterministically (validFrom desc, version desc), independent of input order', () => {
    const a = { screenId: 's1', value: dec('2'), validFrom: d('2026-11-01T00:00:00Z'), validTo: null, version: 1 };
    const b = { screenId: 's1', value: dec('3'), validFrom: d('2026-11-01T00:00:00Z'), validTo: null, version: 2 };
    const c = { screenId: 's1', value: dec('4'), validFrom: d('2026-11-05T00:00:00Z'), validTo: null, version: 1 };
    const one = [records[0]];
    for (const order of [[a, b], [b, a]]) {
      const r = admin(100n, one, order);
      expect(buildImpressionsReport(r, appliedMultiplierVersions(one, order, screens)).adjusted.sources[0].impressions).toBe('12');
      expect(appliedMultiplierVersions(one, order, screens)[0].versions.map(v => [v.version, v.value])).toEqual([[2, '3']]);
    }
    for (const order of [[a, b, c], [c, b, a]]) {
      const r = admin(100n, one, order);
      // playedAt 2026-11-09 -> newest validFrom (c) wins; the reported version is the one that produced the value
      expect(buildImpressionsReport(r, appliedMultiplierVersions(one, order, screens)).adjusted.sources[0].impressions).toBe('16');
      expect(appliedMultiplierVersions(one, order, screens)[0].versions.map(v => [v.version, v.value])).toEqual([[1, '4']]);
    }
  });
  it('big targets keep precision in % and remaining/excess', () => {
    const v = buildImpressionsReport(admin(9_007_199_254_740_993n, records, multipliers), []);
    expect(v.adjusted.sources[0].remainingOrExcess).toBe('-9007199254740965');
  });
  it('empty campaign yields nulls, never 0', () => {
    const v = buildImpressionsReport(admin(100n, []), []);
    expect(v.real.sources.every(s => s.playouts === null && s.declaredImpressions === null)).toBe(true);
    expect(v.adjusted.sources.every(s => s.impressions === null && s.deliveryPct === null)).toBe(true);
  });
});

describe('portal never carries real/raw fields', () => {
  const portal = toPortalReport(admin(1000n));
  const keys = (v: unknown): string[] => Array.isArray(v) ? v.flatMap(keys) : v && typeof v === 'object'
    ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : [];
  it('portal report has only the adjusted impressions field set', () => {
    const all = keys(portal);
    for (const banned of ['real', 'raw', 'playouts', 'declaredImpressions', 'estimatedImpressions', 'uncoveredPlayouts', 'multipliers', 'version', 'adjusted', 'remainingOrExcess'])
      expect(all).not.toContain(banned);
    expect(JSON.stringify(portal)).not.toContain('"40.0"');
  });
  it('portal sources never import the admin-only impressions builder or route', () => {
    const src = (f: string) => readFileSync(join(__dirname, '../src/modules', f), 'utf8');
    for (const file of ['portal/portal.controller.ts', 'portal/portal-campaigns.service.ts', 'portal/portal-campaigns.ts', 'reporting/portal-report.ts']) {
      expect(src(file)).not.toMatch(/impressions-report|impressionsReport|reports\/campaigns\/:id\/impressions/);
    }
    expect(src('reporting/reporting.controller.ts')).toMatch(/@Get\('reports\/campaigns\/:id\/impressions'\) @Roles\(Role\.ADMIN\)/);
  });
});
