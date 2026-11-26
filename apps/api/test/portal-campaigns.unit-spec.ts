// @nestjs/common ships ESM only; on Node < 24 jest cannot load it. The service needs only the decorator no-ops.
jest.mock('@nestjs/common', () => new Proxy({}, { get: (_t, name) => name === '__esModule' ? true : name === 'ParseUUIDPipe' ? class {} : () => () => undefined }));
import { Prisma } from '@prisma/client';
import type { CampaignDeliveryReport } from '@protarget/shared';
import { portalDetailSelect, portalListSelect, presentPortalDetail, presentPortalListItem } from '../src/modules/portal/portal-campaigns';
import { PortalCampaignsService } from '../src/modules/portal/portal-campaigns.service';
import { portalStatus, toPortalReport } from '../src/modules/reporting/portal-report';
import { portalCampaignWhere } from '../src/modules/reporting/reporting.service';

/** Anahtar adları (büyük/küçük harf duyarsız, alt dize) müşteri yanıtında hiçbir derinlikte bulunmamalı. */
const FORBIDDEN = ['budget', 'contracted', 'multiplier', 'playout', 'capacity', 'unitprice', 'floorcpm', 'floorcpp', 'directrate',
  'revenueshare', 'storagekey', 'checksum', 'rejection', 'internalowner', 'cmsname', 'cmsoperation', 'audit', 'notes', 'permissions',
  'uncovered', 'pacingratio', 'sharepct', 'guaranteed', 'frequency'];
function keysDeep(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((item, i) => keysDeep(item, `${path}[${i}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => [`${path}.${key}`, ...keysDeep(item, `${path}.${key}`)]);
  return [];
}
const leaks = (value: unknown) => keysDeep(value).filter(path => FORBIDDEN.some(word => path.split('.').pop()!.toLowerCase().includes(word)));

const dec = (v: string) => new Prisma.Decimal(v);
const d = (iso: string) => new Date(iso);
const detailRow = {
  id: 'c1', code: 'CMP-1', name: 'Kampanya', status: 'LIVE_WITH_EXTERNAL_ERROR' as const,
  startAt: d('2026-11-01T00:00:00Z'), endAt: d('2026-11-21T00:00:00Z'), timezone: 'Europe/Istanbul', targetImpressions: 1_000_000n,
  currency: 'TRY' as const, pricingModel: 'FIXED' as const, unitPrice: null, contractedAmount: dec('48123'), budget: dec('61777'),
  advertiser: { name: 'Marka' }, agency: { name: 'Ajans' },
  screens: [{ active: true, screen: { id: 's1', screenId: 'SCR-1', name: 'Ön', active: true, locationLabel: 'Güverte',
    venue: { name: 'Vapur 1', type: 'ferry' as const, city: 'İstanbul' } } }],
  creatives: [{ creative: { id: 'k1', code: 'CRV-1', originalFilename: 'spot.mp4', mime: 'video/mp4', durationSeconds: dec('15'), width: 1920, height: 1080 } }],
};
const adminReport: CampaignDeliveryReport = {
  campaign: { id: 'c1', code: 'CMP-1', name: 'Kampanya', status: 'LIVE_WITH_EXTERNAL_ERROR', startAt: '2026-11-01T00:00:00.000Z', endAt: '2026-11-21T00:00:00.000Z',
    timezone: 'Europe/Istanbul', primaryGoal: 'PLAYOUTS', targetPlayouts: '400', targetImpressions: '1000000', advertiser: 'Marka', agency: 'Ajans' },
  generatedAt: '2026-11-11T00:00:00.000Z', elapsedPct: 50, voidedRecords: 3,
  sources: [
    { source: 'CMS_VERIFIED', playouts: 100, declaredImpressions: null, estimatedImpressions: '250000', uncoveredPlayouts: 0, deliveryPct: 25, pacing: 0.5 },
    { source: 'OPERATOR_DECLARED', playouts: 5, declaredImpressions: null, estimatedImpressions: '12500', uncoveredPlayouts: 2, deliveryPct: null, pacing: null },
    { source: 'DECLARED_IMPRESSION', playouts: null, declaredImpressions: '9000', estimatedImpressions: null, uncoveredPlayouts: null, deliveryPct: 0.9, pacing: 0.02 },
  ],
  byScreen: [{ key: 's1', label: 'SCR-1', detail: 'Ön · Vapur', figures: {
    CMS_VERIFIED: { playouts: 100, declaredImpressions: null, estimatedImpressions: '250000', uncoveredPlayouts: 0 },
    OPERATOR_DECLARED: { playouts: null, declaredImpressions: null, estimatedImpressions: null, uncoveredPlayouts: null },
    DECLARED_IMPRESSION: { playouts: null, declaredImpressions: '9000', estimatedImpressions: null, uncoveredPlayouts: null } } }],
  byDay: [],
};

describe('portal campaign serializer', () => {
  it('detail response has no forbidden key at any depth and no financial/raw values', () => {
    const detail = presentPortalDetail(detailRow, toPortalReport(adminReport));
    expect(leaks(detail)).toEqual([]);
    const json = JSON.stringify(detail);
    for (const secret of ['48123', '61777', '"playouts"', 'uncovered']) expect(json).not.toContain(secret);
    expect(detail).toMatchObject({ status: 'LIVE', targetImpressions: '1000000', deliveredImpressions: '250000', deliveryPct: 25,
      remainingOrExcess: '-750000', cpm: '48.12', creatives: [{ name: 'spot.mp4', durationSeconds: '15', previewUrl: null }] });
    expect(detail.screens[0]).toMatchObject({ code: 'SCR-1', status: 'ACTIVE', location: { venue: 'Vapur 1', city: 'İstanbul' } });
  });
  it('list item has no forbidden key and maps operator statuses to customer statuses', () => {
    const item = presentPortalListItem({ ...detailRow, _count: { screens: 1 } });
    expect(leaks(item)).toEqual([]);
    expect(item.status).toBe('LIVE');
    expect(['PAUSED_WITH_EXTERNAL_ERROR', 'PAUSING', 'RESUMING', 'READY', 'COMPLETED'].map(portalStatus)).toEqual(['PAUSED', 'LIVE', 'LIVE', 'READY', 'COMPLETED']);
  });
  it('portal delivery report drops raw playouts, uncovered counts and playout targets; admin report keeps them', () => {
    const portal = toPortalReport(adminReport);
    expect(leaks(portal)).toEqual([]);
    expect(portal.sources.map(s => s.impressions)).toEqual(['250000', '12500', '9000']);
    expect(portal.sources[1]).toMatchObject({ partial: true, deliveryPct: null });
    // percentages are impression-based: 9000 / 1,000,000
    expect(portal.sources[2].deliveryPct).toBe(0.9);
    expect(JSON.stringify(portal)).not.toMatch(/\b100\b|"400"/);
    expect(keysDeep(adminReport).some(k => k.endsWith('.playouts'))).toBe(true);
  });
  it('selects no multiplier / ops / audit relations and never reads secrets such as storage keys', () => {
    const selected = keysDeep({ a: portalListSelect, b: portalDetailSelect }).map(k => k.split('.').pop()!);
    for (const banned of ['multipliers', 'proofsOfPlay', 'cmsOperations', 'dailyDelivery', 'deliveryRecords', 'permissions', 'internalOwner',
      'storageKey', 'checksum', 'notes', 'scheduledSlots', 'deals', 'floorCpm', 'directRate']) expect(selected).not.toContain(banned);
  });
});

describe('portal campaign detail tenant isolation', () => {
  const campaigns = [{ ...detailRow, id: 'own', advertiserId: 'orgA', agencyId: null }, { ...detailRow, id: 'foreign', advertiserId: 'orgB', agencyId: 'orgC' }];
  function service(orgId: string, enabled: string[] = []) {
    const audit = { recordSecurity: jest.fn() };
    const where: unknown[] = [];
    const tx = { campaign: { findFirst: jest.fn(async (args: { where: { id: string; AND: [{ OR: Record<string, unknown>[] }] } }) => {
      where.push(args.where);
      // Minimal evaluator of the tenant predicate: advertiser/agency match on the requested id only.
      const row = campaigns.find(c => c.id === args.where.id);
      return row && args.where.AND[0].OR.some(cond => cond.advertiserId === row.advertiserId || (cond.agencyId && cond.agencyId === row.agencyId)) ? row : null;
    }) } };
    const db = { serializable: (work: (t: unknown) => unknown) => work(tx), campaign: { count: jest.fn(async () => 1) } };
    const reporting = { requireViewer: jest.fn(async () => undefined), portalDelivery: jest.fn(async () => toPortalReport(adminReport)) };
    const addons = { enabledKeys: jest.fn(async () => enabled) };
    const svc = new PortalCampaignsService(db as never, reporting as never, addons as never, audit as never);
    const actor = { sessionId: 's', accessHash: 'h', user: { id: 'u1', orgId } } as never;
    return { svc, actor, audit, tx, where, reporting };
  }
  it('predicate: own advertiser/agency or explicit CampaignPermission, never drafts', () => {
    const w = portalCampaignWhere({ user: { id: 'u1', orgId: 'orgA' } } as never);
    expect(w.OR).toEqual(expect.arrayContaining([{ advertiserId: 'orgA' }, { agencyId: 'orgA' }]));
    expect(JSON.stringify(w)).toContain('permissions');
    expect(w.status).toEqual({ notIn: ['DRAFT', 'READY_FOR_REVIEW'] });
  });
  it('returns the own campaign', async () => {
    const { svc, actor } = service('orgA');
    await expect(svc.detail(actor, 'own')).resolves.toMatchObject({ id: 'own', report: null });
  });
  it("answers 404 NOT_FOUND for another organisation's campaign and records a security event", async () => {
    const { svc, actor, audit } = service('orgA');
    await expect(svc.detail(actor, 'foreign')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(audit.recordSecurity).toHaveBeenCalledWith(expect.objectContaining({ action: 'UNAUTHORIZED_PORTAL_ACCESS', entityId: 'foreign' }));
  });
  it('a missing id is the same 404 and the report section appears only when the reporting add-on runs', async () => {
    const off = service('orgA');
    await expect(off.svc.detail(off.actor, 'nope')).rejects.toMatchObject({ status: 404 });
    const on = service('orgA', ['reporting']);
    const detail = await on.svc.detail(on.actor, 'own');
    expect(detail.report).not.toBeNull();
    expect(leaks(detail)).toEqual([]);
  });
});
