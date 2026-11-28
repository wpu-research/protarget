import { Prisma } from '@prisma/client';
import { buildDeliveryReport, deliveryPct, elapsedPct } from '../src/modules/reporting/delivery-report';
import { portalCampaignWhere } from '../src/modules/reporting/reporting.service';

const d = (iso: string) => new Date(iso);
const dec = (value: string) => new Prisma.Decimal(value);
/** Kampanya çarpanı (tek, elle girilen); ekran çarpanı raporda yok. */
const base = {
  screens: [{ id: 's1', code: 'SCR-1', name: 'Ön', venue: 'Vapur' }, { id: 's2', code: 'SCR-2', name: 'Arka', venue: 'Vapur' }],
  multiplier: '2.5',
  startAt: d('2026-11-01T00:00:00Z'), endAt: d('2026-11-21T00:00:00Z'), now: d('2026-11-11T00:00:00Z'),
};

describe('Delivery reporting add-on', () => {
  it('reports each source separately and never sums them', () => {
    const report = buildDeliveryReport({ ...base, goal: { primaryGoal: 'PLAYOUTS', targetPlayouts: 100n, targetImpressions: null },
      records: [
        { source: 'CMS_VERIFIED', screenId: 's1', playedAt: d('2026-11-09T10:00:00Z'), count: 4, impressions: null },
        { source: 'CMS_VERIFIED', screenId: 's1', playedAt: d('2026-11-10T10:00:00Z'), count: 6, impressions: null },
        { source: 'OPERATOR_DECLARED', screenId: 's1', playedAt: d('2026-11-10T10:00:00Z'), count: 6, impressions: null },
        { source: 'DECLARED_IMPRESSION', screenId: 's2', playedAt: d('2026-11-10T11:00:00Z'), count: null, impressions: dec('40.25') },
      ] });
    const [verified, declared, impressions] = report.sources;
    expect(verified).toMatchObject({ source: 'CMS_VERIFIED', playouts: 10, adjustedImpressions: '25', deliveryPct: 10 });
    expect(declared).toMatchObject({ source: 'OPERATOR_DECLARED', playouts: 6, adjustedImpressions: '15', deliveryPct: 6 });
    expect(impressions).toMatchObject({ source: 'DECLARED_IMPRESSION', playouts: null, declaredImpressions: '40.25', adjustedImpressions: '100.625', deliveryPct: null });
    expect(report.elapsedPct).toBe(50);
    expect(verified.pacing).toBe(0.2);
    expect(report.byScreen.map(r => r.label)).toEqual(['SCR-1', 'SCR-2']);
    expect(report.byDay.map(r => r.key)).toEqual(['2026-11-09', '2026-11-10']);
    expect(report.byDay[1].figures.CMS_VERIFIED.playouts).toBe(6);
  });
  it('applies the campaign multiplier to the raw volume of each source (declared: persons, playout sources: count)', () => {
    const report = buildDeliveryReport({ ...base, multiplier: '102', goal: { primaryGoal: 'IMPRESSIONS', targetPlayouts: null, targetImpressions: 10000n },
      records: [
        { source: 'CMS_VERIFIED', screenId: 's2', playedAt: d('2026-11-10T10:00:00Z'), count: 5, impressions: null },
        { source: 'DECLARED_IMPRESSION', screenId: 's2', playedAt: d('2026-11-10T11:00:00Z'), count: null, impressions: dec('250') },
      ] });
    expect(report.sources[0]).toMatchObject({ playouts: 5, adjustedImpressions: '510', deliveryPct: 5.1 });
    expect(report.sources[2]).toMatchObject({ declaredImpressions: '250', adjustedImpressions: '25500', deliveryPct: 255 });
  });
  it('no campaign multiplier: adjusted figure and impression delivery % are null (not an error, never 0)', () => {
    const report = buildDeliveryReport({ ...base, multiplier: null, goal: { primaryGoal: 'IMPRESSIONS', targetPlayouts: null, targetImpressions: 1000n },
      records: [
        { source: 'CMS_VERIFIED', screenId: 's2', playedAt: d('2026-11-10T10:00:00Z'), count: 5, impressions: null },
        { source: 'DECLARED_IMPRESSION', screenId: 's2', playedAt: d('2026-11-10T11:00:00Z'), count: null, impressions: dec('250') },
      ] });
    expect(report.sources[0]).toMatchObject({ playouts: 5, adjustedImpressions: null, deliveryPct: null, pacing: null });
    expect(report.sources[2]).toMatchObject({ declaredImpressions: '250', adjustedImpressions: null, deliveryPct: null });
  });
  it('changing the multiplier recalculates every past day (computed at read time, no per-day history)', () => {
    const records = [
      { source: 'CMS_VERIFIED' as const, screenId: 's1', playedAt: d('2026-11-02T10:00:00Z'), count: 4, impressions: null },
      { source: 'CMS_VERIFIED' as const, screenId: 's1', playedAt: d('2026-11-10T10:00:00Z'), count: 6, impressions: null },
    ];
    const goal = { primaryGoal: 'IMPRESSIONS' as const, targetPlayouts: null, targetImpressions: 100n };
    const days = (multiplier: string) => buildDeliveryReport({ ...base, multiplier, goal, records }).byDay.map(r => r.figures.CMS_VERIFIED.adjustedImpressions);
    expect(days('2')).toEqual(['8', '12']);
    expect(days('10')).toEqual(['40', '60']);
  });
  it('returns null delivery % without a goal or target instead of 0', () => {
    const empty = { playouts: 0, declaredImpressions: null, adjustedImpressions: '0' };
    expect(deliveryPct('CMS_VERIFIED', empty, { primaryGoal: null, targetPlayouts: 10n, targetImpressions: null })).toBeNull();
    expect(deliveryPct('CMS_VERIFIED', empty, { primaryGoal: 'PLAYOUTS', targetPlayouts: null, targetImpressions: null })).toBeNull();
    expect(deliveryPct('CMS_VERIFIED', empty, { primaryGoal: 'PLAYOUTS', targetPlayouts: 0n, targetImpressions: null })).toBeNull();
  });
  it('bounds flight progress between 0 and 100', () => {
    expect(elapsedPct(base.startAt, base.endAt, d('2026-10-01T00:00:00Z'))).toBe(0);
    expect(elapsedPct(base.startAt, base.endAt, d('2026-12-01T00:00:00Z'))).toBe(100);
  });
  it('scopes portal reports to the viewer organisation and hides drafts', () => {
    const where = portalCampaignWhere({ user: { id: 'u1', orgId: 'o1' } } as never);
    expect(where).toMatchObject({ deletedAt: null, status: { notIn: ['DRAFT', 'READY_FOR_REVIEW'] } });
    expect(where.OR).toEqual([{ advertiserId: 'o1' }, { agencyId: 'o1' },
      { permissions: { some: { OR: [{ orgId: 'o1' }, { userId: 'u1' }] } } }]);
  });
  it('shows a source without records, or with a record missing its figure, as unknown (null) rather than 0', () => {
    const report = buildDeliveryReport({ ...base, goal: { primaryGoal: 'PLAYOUTS', targetPlayouts: 100n, targetImpressions: null },
      records: [
        { source: 'CMS_VERIFIED', screenId: 's1', playedAt: d('2026-11-10T10:00:00Z'), count: 2, impressions: null },
        { source: 'DECLARED_IMPRESSION', screenId: 's2', playedAt: d('2026-11-10T11:00:00Z'), count: null, impressions: null },
      ] });
    const unknown = { playouts: null, declaredImpressions: null, adjustedImpressions: null, deliveryPct: null, pacing: null };
    expect(report.sources[1]).toMatchObject(unknown);
    expect(report.sources[2]).toMatchObject(unknown);
    expect(report.byScreen[0].figures.OPERATOR_DECLARED.playouts).toBeNull();
  });
  it('computes pacing from unrounded values early in a flight', () => {
    const report = buildDeliveryReport({ ...base, now: d('2026-11-01T00:10:00Z'),
      goal: { primaryGoal: 'PLAYOUTS', targetPlayouts: 2880n, targetImpressions: null },
      records: [{ source: 'CMS_VERIFIED', screenId: 's1', playedAt: d('2026-11-01T00:05:00Z'), count: 1, impressions: null }] });
    expect(report.elapsedPct).toBe(0);
    expect(report.sources[0].pacing).toBe(1);
  });
});
