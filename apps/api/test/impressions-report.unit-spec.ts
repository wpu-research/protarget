import { Prisma } from '@prisma/client';
import { buildDeliveryReport } from '../src/modules/reporting/delivery-report';
import { buildImpressionsReport } from '../src/modules/reporting/impressions-report';
import { toPortalReport } from '../src/modules/reporting/portal-report';
import { readFileSync } from 'fs';
import { join } from 'path';

const d = (iso: string) => new Date(iso);
const dec = (v: string) => new Prisma.Decimal(v);
const screens = [{ id: 's1', code: 'SCR-1', name: 'Ön', venue: 'Vapur' }, { id: 's2', code: 'SCR-2', name: 'Arka', venue: 'Vapur' }];
const records = [
  { source: 'CMS_VERIFIED' as const, screenId: 's1', playedAt: d('2026-11-09T10:00:00Z'), count: 4, impressions: null },
  { source: 'CMS_VERIFIED' as const, screenId: 's1', playedAt: d('2026-11-10T10:00:00Z'), count: 6, impressions: null },
  { source: 'DECLARED_IMPRESSION' as const, screenId: 's2', playedAt: d('2026-11-10T11:00:00Z'), count: null, impressions: dec('40') },
];
function admin(targetImpressions: bigint | null, multiplier: string | null = '2.5', recs = records) {
  const goal = { primaryGoal: 'IMPRESSIONS' as const, targetPlayouts: null, targetImpressions };
  const core = buildDeliveryReport({ records: recs, multiplier, screens, goal, startAt: d('2026-11-01T00:00:00Z'), endAt: d('2026-11-21T00:00:00Z'), now: d('2026-11-11T00:00:00Z') });
  return { campaign: { id: 'c1', code: 'CMP-1', name: 'K', status: 'LIVE' as const, startAt: '2026-11-01T00:00:00.000Z', endAt: '2026-11-21T00:00:00.000Z', timezone: 'UTC',
    primaryGoal: 'IMPRESSIONS' as const, targetPlayouts: null, targetImpressions: targetImpressions?.toString() ?? null, advertiser: 'A', agency: null },
    generatedAt: '2026-11-11T00:00:00.000Z', voidedRecords: 0, ...core };
}

describe('impressions report (raw volume vs campaign-multiplier adjusted)', () => {
  const view = buildImpressionsReport(admin(100n), '2.5', '1.8');
  it('real series holds raw volume per source; adjusted = raw x campaign multiplier', () => {
    expect(view.real.sources[0]).toEqual({ source: 'CMS_VERIFIED', playouts: 10, declaredImpressions: null, rawVolume: '10' });
    expect(view.real.sources[2]).toEqual({ source: 'DECLARED_IMPRESSION', playouts: null, declaredImpressions: '40', rawVolume: '40' });
    // 10 oynatma x 2.5 = 25; beyan edilen kişi (40) oynatma değildir, çarpılmaz
    expect(view.adjusted.sources[0]).toMatchObject({ impressions: '25', deliveryPct: 25, remainingOrExcess: '-75' });
    expect(view.adjusted.sources[2]).toMatchObject({ impressions: null, deliveryPct: null, remainingOrExcess: null });
    expect(view.adjusted.byDay.map(r => r.key)).toEqual(['2026-11-09', '2026-11-10']);
    expect(view.adjusted.byDay[0].figures.CMS_VERIFIED.impressions).toBe('10');
    expect(view.impressionMultiplier).toBe('2.5');
    expect(view.suggestedMultiplier).toBe('1.8');
  });
  it('headline source is the first playout source with data; sources are never summed (no double counting)', () => {
    expect(view.headlineSource).toBe('CMS_VERIFIED');
    const onlyDeclared = buildImpressionsReport(admin(100n, '2.5', [records[2]]), '2.5', null);
    expect(onlyDeclared.headlineSource).toBeNull();
    expect(buildImpressionsReport(admin(100n, '2.5', []), '2.5', null).headlineSource).toBeNull();
  });
  it('multiplier above the old limit of 5 is accepted (102)', () => {
    const v = buildImpressionsReport(admin(1000n, '102'), '102', null);
    expect(v.adjusted.sources[0]).toMatchObject({ impressions: '1020', deliveryPct: 102 });
  });
  it('no multiplier gives null figures and null %, never 0 and never an error', () => {
    const v = buildImpressionsReport(admin(100n, null), null, '1.8');
    expect(v.impressionMultiplier).toBeNull();
    expect(v.adjusted.sources.every(s => s.impressions === null && s.deliveryPct === null && s.remainingOrExcess === null)).toBe(true);
    expect(v.real.sources[0].rawVolume).toBe('10');
  });
  it('excess is positive; no target gives null instead of a made-up number', () => {
    expect(buildImpressionsReport(admin(20n), '2.5', null).adjusted.sources[0]).toMatchObject({ remainingOrExcess: '5', deliveryPct: 125 });
    expect(buildImpressionsReport(admin(null), '2.5', null).adjusted.sources[0]).toMatchObject({ impressions: '25', deliveryPct: null, remainingOrExcess: null });
  });
  it('big targets keep precision in remaining/excess', () => {
    expect(buildImpressionsReport(admin(9_007_199_254_740_993n), '2.5', null).adjusted.sources[0].remainingOrExcess).toBe('-9007199254740968');
  });
  it('empty campaign yields nulls, never 0', () => {
    const v = buildImpressionsReport(admin(100n, '2.5', []), '2.5', null);
    expect(v.real.sources.every(s => s.playouts === null && s.declaredImpressions === null && s.rawVolume === null)).toBe(true);
    expect(v.adjusted.sources.every(s => s.impressions === null && s.deliveryPct === null)).toBe(true);
  });
});

describe('portal never carries real/raw fields', () => {
  const portal = toPortalReport(admin(1000n, '2.5'));
  const keys = (v: unknown): string[] => Array.isArray(v) ? v.flatMap(keys) : v && typeof v === 'object'
    ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : [];
  it('portal report has only the adjusted impressions field set', () => {
    const all = keys(portal);
    for (const banned of ['real', 'raw', 'playouts', 'declaredImpressions', 'adjustedImpressions', 'rawVolume', 'impressionMultiplier', 'suggestedMultiplier', 'multiplier', 'uncoveredPlayouts', 'partial', 'adjusted', 'remainingOrExcess'])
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
