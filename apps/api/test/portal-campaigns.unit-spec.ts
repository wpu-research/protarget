// @nestjs/common ships ESM only; on Node < 24 jest cannot load it. The service needs only the decorator no-ops.
jest.mock('@nestjs/common', () => new Proxy({}, { get: (_t, name) => name === '__esModule' ? true : name === 'ParseUUIDPipe' ? class {} : name === 'Logger' ? class { error() {} } : () => () => undefined }));
import { Prisma } from '@prisma/client';
import { CampaignStatus, clampPage, type CampaignDeliveryReport } from '@protarget/shared';
import { headlineDelivery, portalCpm, portalDetailSelect, portalListSelect, presentPortalDetail, presentPortalListItem } from '../src/modules/portal/portal-campaigns';
import { PortalCampaignsService } from '../src/modules/portal/portal-campaigns.service';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createServer } from 'node:http';
import type { Response } from 'express';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { AuthGuard } from '../src/modules/auth/auth.guard';
import { LocalDiskStorage, parseRangeHeader, RangeNotSatisfiableError, S3Storage } from '../src/common/storage/object-storage';
import { ConcurrencyLimiter, sendRangeNotSatisfiable, sendStoredObject } from '../src/modules/portal/portal-stream';
import { portalStatus, toPortalReport } from '../src/modules/reporting/portal-report';
import { impressionDeliveryPct } from '../src/modules/reporting/delivery-report';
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
  creatives: [{ creative: { id: 'k1', code: 'CRV-1', originalFilename: 'spot.mp4', mime: 'video/mp4', durationSeconds: dec('15'), width: 1920, height: 1080, storageKey: 'creatives/a/b' } }],
};
const adminReport: CampaignDeliveryReport = {
  campaign: { id: 'c1', code: 'CMP-1', name: 'Kampanya', status: 'LIVE_WITH_EXTERNAL_ERROR' as const, startAt: '2026-11-01T00:00:00.000Z', endAt: '2026-11-21T00:00:00.000Z',
    timezone: 'Europe/Istanbul', primaryGoal: 'PLAYOUTS', targetPlayouts: '400', targetImpressions: '1000000', advertiser: 'Marka', agency: 'Ajans' },
  generatedAt: '2026-11-11T00:00:00.000Z', elapsedPct: 50, voidedRecords: 3,
  sources: [
    { source: 'CMS_VERIFIED', playouts: 100, declaredImpressions: null, adjustedImpressions: '250000', deliveryPct: 25, pacing: 0.5 },
    { source: 'OPERATOR_DECLARED', playouts: 5, declaredImpressions: null, adjustedImpressions: '12500', deliveryPct: null, pacing: null },
    { source: 'DECLARED_IMPRESSION', playouts: null, declaredImpressions: '9000', adjustedImpressions: null, deliveryPct: null, pacing: null },
  ],
  byScreen: [{ key: 's1', label: 'SCR-1', detail: 'Ön · Vapur', figures: {
    CMS_VERIFIED: { playouts: 100, declaredImpressions: null, adjustedImpressions: '250000' },
    OPERATOR_DECLARED: { playouts: null, declaredImpressions: null, adjustedImpressions: null },
    DECLARED_IMPRESSION: { playouts: null, declaredImpressions: '9000', adjustedImpressions: null } } }],
  byDay: [],
};

describe('portal campaign serializer', () => {
  it('detail response has no forbidden key at any depth and no financial/raw values', () => {
    const detail = presentPortalDetail(detailRow, toPortalReport(adminReport));
    expect(leaks(detail)).toEqual([]);
    const json = JSON.stringify(detail);
    for (const secret of ['48123', '61777', '"playouts"', 'uncovered', '48.12']) expect(json).not.toContain(secret);
    expect(detail).toMatchObject({ status: 'LIVE', targetImpressions: '1000000', deliveredImpressions: '250000', deliveryPct: 25,
      remainingOrExcess: '-750000', cpm: null, creatives: [{ name: 'spot.mp4', durationSeconds: '15', previewUrl: '/api/v1/portal/campaigns/c1/creatives/k1/file' }] });
    expect(detail.screens[0]).toMatchObject({ code: 'SCR-1', status: 'ACTIVE', location: { venue: 'Vapur 1', city: 'İstanbul' } });
  });
  it('list item has no forbidden key and maps operator statuses to customer statuses', () => {
    const item = presentPortalListItem({ ...detailRow, _count: { screens: 1 } });
    expect(leaks(item)).toEqual([]);
    expect(item.status).toBe('LIVE');
    expect((['PAUSED_WITH_EXTERNAL_ERROR', 'PAUSING', 'RESUMING', 'READY', 'COMPLETED'] as const).map(portalStatus)).toEqual(['PAUSED', 'LIVE', 'LIVE', 'READY', 'COMPLETED']);
  });
  it('portal delivery report drops raw volume, playouts, multiplier and playout targets; admin report keeps them', () => {
    const portal = toPortalReport(adminReport);
    expect(leaks(portal)).toEqual([]);
    expect(portal.sources.map(s => s.impressions)).toEqual(['250000', '12500', null]);
    // percentages are impression-based (playouts x multiplier / target): 12500 / 1,000,000; declared persons give none
    expect(portal.sources[1].deliveryPct).toBe(1.3);
    expect(portal.sources[2].deliveryPct).toBeNull();
    expect(JSON.stringify(portal)).not.toMatch(/9000|partial|multiplier/i);
    expect(JSON.stringify(portal)).not.toMatch(/\b100\b|"400"/);
    expect(keysDeep(adminReport).some(k => k.endsWith('.playouts'))).toBe(true);
  });
  it('selects no multiplier / ops / audit relations and never reads secrets such as storage keys', () => {
    // storageKey is selected only server-side to decide previewUrl; the serialized output is scanned for it below.
    const selected = keysDeep({ a: portalListSelect, b: portalDetailSelect }).map(k => k.split('.').pop()!);
    for (const banned of ['multipliers', 'proofsOfPlay', 'cmsOperations', 'dailyDelivery', 'deliveryRecords', 'permissions', 'internalOwner',
      'checksum', 'notes', 'scheduledSlots', 'deals', 'floorCpm', 'directRate']) expect(selected).not.toContain(banned);
  });
});

describe('portal CPM (option A: unit price of a CPM contract only)', () => {
  it('is the CPM unit price; null for every other pricing model, never derived from budget / contracted amount', () => {
    expect(portalCpm({ pricingModel: 'CPM', unitPrice: dec('4.5') })).toBe('4.50');
    expect(portalCpm({ pricingModel: 'CPM', unitPrice: null })).toBeNull();
    for (const pricingModel of ['FIXED', 'CPP', 'PG'] as const) expect(portalCpm({ pricingModel, unitPrice: dec('4.5') })).toBeNull();
    const detail = presentPortalDetail({ ...detailRow, pricingModel: 'CPM', unitPrice: null }, null);
    expect(detail.cpm).toBeNull();
    // amount / target x 1000 = 48.123 / 61.777 must not be recoverable from the response
    expect(JSON.stringify(presentPortalDetail(detailRow, null))).not.toMatch(/48\.12|61\.78|48123|61777/);
  });
  it('the detail query selects neither budget nor contracted amount', () => {
    const selected = keysDeep(portalDetailSelect).map(k => k.split('.').pop()!);
    expect(selected).not.toContain('budget');
    expect(selected).not.toContain('contractedAmount');
  });
});

describe('portal headline (single source, no double counting)', () => {
  const src = (source: string, impressions: string | null, deliveryPct: number | null) => ({ source, impressions, deliveryPct, pacing: null });
  const report = (sources: ReturnType<typeof src>[]) => ({ ...toPortalReport(adminReport), sources } as never);
  it('uses the first source that has a value (priority order) and never sums sources', () => {
    const r = report([src('CMS_VERIFIED', '100', 0.1), src('OPERATOR_DECLARED', '9000', 0.9), src('DECLARED_IMPRESSION', '5000', 0.5)]);
    expect(headlineDelivery(r)).toEqual({ delivered: '100', pct: 0.1, source: 'CMS_VERIFIED' });
    expect(presentPortalDetail(detailRow, r)).toMatchObject({ deliveredImpressions: '100', headlineSource: 'CMS_VERIFIED' });
  });
  it('skips a source without value (no campaign multiplier / no data) and falls to the next', () => {
    expect(headlineDelivery(report([src('CMS_VERIFIED', null, null), src('OPERATOR_DECLARED', '9000', 0.9)])))
      .toEqual({ delivered: '9000', pct: 0.9, source: 'OPERATOR_DECLARED' });
  });
  it('no multiplier entered: delivered, pct and remaining/excess are null (the page shows "—"), not an error', () => {
    const r = report([src('CMS_VERIFIED', null, null), src('OPERATOR_DECLARED', null, null)]);
    expect(headlineDelivery(r)).toEqual({ delivered: null, pct: null, source: null });
    expect(presentPortalDetail(detailRow, r)).toMatchObject({ deliveredImpressions: null, deliveryPct: null, remainingOrExcess: null, headlineSource: null });
    expect(JSON.stringify(presentPortalDetail(detailRow, r))).not.toContain('deliveryPartial');
  });
  it('no data at all', () => expect(headlineDelivery(null)).toEqual({ delivered: null, pct: null, source: null }));
  it('remaining/excess keeps precision for huge targets', () => {
    const detail = presentPortalDetail({ ...detailRow, targetImpressions: 9_007_199_254_740_993n }, report([src('CMS_VERIFIED', '9007199254740993', 100)]));
    expect(detail.remainingOrExcess).toBe('0');
  });
});

describe('portal report has no per-screen / per-day breakdown', () => {
  it('only source totals remain, even when the admin report has breakdowns', () => {
    const portal = toPortalReport(adminReport);
    expect(Object.keys(portal).sort()).toEqual(['campaign', 'elapsedPct', 'generatedAt', 'sources']);
    expect(JSON.stringify(portal)).not.toMatch(/byScreen|byDay|SCR-1/);
  });
  it('a source without campaign multiplier has null impressions and pct (never "0")', () => {
    const portal = toPortalReport({ ...adminReport, sources: [{ ...adminReport.sources[1], adjustedImpressions: null }] });
    expect(portal.sources[0]).toMatchObject({ impressions: null, deliveryPct: null, pacing: null });
    expect(Object.keys(portal.sources[0]).sort()).toEqual(['deliveryPct', 'impressions', 'pacing', 'source']);
  });
});

describe('portalStatus is exhaustive', () => {
  it.each([
    ['READY', 'READY'], ['LIVE', 'LIVE'], ['LIVE_WITH_EXTERNAL_ERROR', 'LIVE'], ['PAUSING', 'LIVE'], ['RESUMING', 'LIVE'],
    ['PAUSED', 'PAUSED'], ['PAUSED_WITH_EXTERNAL_ERROR', 'PAUSED'], ['COMPLETED', 'COMPLETED'], ['CANCELLED', 'CANCELLED'],
    ['DRAFT', 'READY'], ['READY_FOR_REVIEW', 'READY'],
  ] as const)('%s -> %s', (status, expected) => expect(portalStatus(status)).toBe(expected));
  it('every CampaignStatus value is mapped; an unknown value does not throw (portal must not 500) and falls back to READY', () => {
    for (const status of Object.values(CampaignStatus)) expect(() => portalStatus(status)).not.toThrow();
    expect(portalStatus('NEW_STATUS' as never)).toBe('READY');
  });
});

describe('shared delivery % helper', () => {
  it('Decimal based, one decimal, half-up; null without a positive target', () => {
    expect(impressionDeliveryPct('9000', '1000000')).toBe(0.9);
    expect(impressionDeliveryPct(new Prisma.Decimal('1'), 3n.toString())).toBe(33.3);
    expect(impressionDeliveryPct('9007199254740993', '9007199254740993')).toBe(100);
    expect(impressionDeliveryPct('5', null)).toBeNull();
    expect(impressionDeliveryPct('5', '0')).toBeNull();
  });
  it('portal report percentage comes from the same helper', () => {
    expect(toPortalReport(adminReport).sources[1].deliveryPct).toBe(impressionDeliveryPct('12500', adminReport.campaign.targetImpressions));
  });
});

describe('page clamp', () => {
  it('clamps to [1, last page]', () => {
    expect(clampPage(9, 100, 50)).toBe(2);
    expect(clampPage(1, 0, 50)).toBe(1);
    expect(clampPage(3, 0, 50)).toBe(1);
    expect(clampPage(0, 10, 50)).toBe(1);
    expect(clampPage(2, 100, 50)).toBe(2);
  });
});

describe('documented exception (spec: CPM model)', () => {
  it('in the CPM model cpm x target equals the contract amount; accepted, the customer already knows their own CPM', () => {
    const detail = presentPortalDetail({ ...detailRow, pricingModel: 'CPM', unitPrice: dec('4.5'), targetImpressions: 1_000_000n }, null);
    expect(Number(detail.cpm) * Number(detail.targetImpressions) / 1000).toBe(4500);
    // The exception is limited to the CPM model: other models never expose a CPM.
    expect(presentPortalDetail({ ...detailRow, pricingModel: 'FIXED' }, null).cpm).toBeNull();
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
    const svc = new PortalCampaignsService(db as never, reporting as never, addons as never, audit as never, null);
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

describe('portal creative preview file', () => {
  const KEY = 'creatives/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222';
  const links = [
    { campaignId: 'own', creativeId: 'ok', creative: { status: 'APPROVED', storageKey: KEY, mime: 'video/mp4', originalFilename: 'spot.mp4' } },
    { campaignId: 'own', creativeId: 'pending', creative: { status: 'VALIDATING', storageKey: KEY, mime: 'video/mp4', originalFilename: 'p.mp4' } },
    { campaignId: 'other', creativeId: 'unlinked', creative: { status: 'APPROVED', storageKey: KEY, mime: 'video/mp4', originalFilename: 'u.mp4' } },
  ];
  function build(orgId: string) {
    const audit = { recordSecurity: jest.fn() };
    const get = jest.fn(async (_key: string, range?: string) => ({ stream: {} as never, size: 10, ...(range ? { contentRange: 'bytes 0-9/100' } : {}) }));
    const tx = {
      campaign: { findFirst: jest.fn(async (args: { where: { id: string } }) => args.where.id === 'own' && orgId === 'orgA' ? { id: 'own' } : null) },
      campaignCreative: { findFirst: jest.fn(async (args: { where: { campaignId: string; creativeId: string; creative: { status: string } } }) =>
        links.find(l => l.campaignId === args.where.campaignId && l.creativeId === args.where.creativeId && l.creative.status === args.where.creative.status) ?? null) },
    };
    const db = { serializable: (work: (t: unknown) => unknown) => work(tx), campaign: { count: jest.fn(async () => 1) } };
    const reporting = { requireViewer: jest.fn(async () => undefined) };
    const svc = new PortalCampaignsService(db as never, reporting as never, {} as never, audit as never, { driver: 's3', get } as never);
    return { svc, audit, get, actor: { sessionId: 's', accessHash: 'h', user: { id: 'u1', orgId } } as never };
  }
  it('streams an approved, linked creative of a visible campaign (range forwarded)', async () => {
    const { svc, actor, get } = build('orgA');
    await expect(svc.creativeFile(actor, 'own', 'ok', 'bytes=0-9')).resolves.toMatchObject({ mime: 'video/mp4', size: 10, contentRange: 'bytes 0-9/100' });
    expect(get).toHaveBeenCalledWith(KEY, 'bytes=0-9');
  });
  it("foreign organisation's campaign is 404, records a security event and never touches storage", async () => {
    const { svc, actor, audit, get } = build('orgB');
    await expect(svc.creativeFile(actor, 'own', 'ok')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(audit.recordSecurity).toHaveBeenCalledWith(expect.objectContaining({ action: 'UNAUTHORIZED_PORTAL_ACCESS', entityId: 'own' }));
    expect(get).not.toHaveBeenCalled();
  });
  it('creative not linked to that campaign is 404', async () => {
    const { svc, actor, get } = build('orgA');
    await expect(svc.creativeFile(actor, 'own', 'unlinked')).rejects.toMatchObject({ status: 404 });
    expect(get).not.toHaveBeenCalled();
  });
  it('non-APPROVED creative is 404', async () => {
    const { svc, actor, get } = build('orgA');
    await expect(svc.creativeFile(actor, 'own', 'pending')).rejects.toMatchObject({ status: 404 });
    expect(get).not.toHaveBeenCalled();
  });
  it('detail response only carries the portal path: no storage key, bucket, checksum; forbidden-key scan passes', () => {
    const detail = presentPortalDetail(detailRow, null);
    expect(leaks(detail)).toEqual([]);
    const json = JSON.stringify(detail);
    for (const secret of ['creatives/', 'storage', 'bucket', 'sha256']) expect(json.replace('/creatives/k1/file', '')).not.toContain(secret);
    expect(detail.creatives[0].previewUrl).toBe('/api/v1/portal/campaigns/c1/creatives/k1/file');
  });
  it('parseRangeHeader accepts single ranges only', () => {
    expect([parseRangeHeader('bytes=0-9'), parseRangeHeader('bytes=5-'), parseRangeHeader('bytes=-5')]).toEqual(['bytes=0-9', 'bytes=5-', 'bytes=-5']);
    expect([parseRangeHeader('bytes=0-1,3-4'), parseRangeHeader('bytes=-'), parseRangeHeader('bytes=9-1'), parseRangeHeader(undefined)]).toEqual([null, null, null, null]);
  });
});

describe('portal creative file: roles, storage, ranges, streaming', () => {
  const KEY = 'creatives/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222';
  it('route is AGENCY/ADVERTISER only (source) and the guard answers ADMIN with 403', async () => {
    // Decorators are no-ops in this jest setup, so the route's @Roles is checked on the source, the guard behaviourally.
    const src = readFileSync(join(__dirname, '../src/modules/portal/portal.controller.ts'), 'utf8');
    expect(/@Get\('campaigns\/:id\/creatives\/:creativeId\/file'\) @Roles\(Role\.AGENCY, Role\.ADVERTISER\)/.test(src)).toBe(true);
    const reflector = { getAllAndOverride: (key: string) => key === 'phase0:roles' ? ['AGENCY', 'ADVERTISER'] : false };
    const sessions = { authenticate: async () => ({ user: { id: 'a1', role: 'ADMIN' } }) };
    const audit = { recordSecurity: jest.fn() };
    const guard = new AuthGuard(reflector as never, { values: { webOrigin: 'x' } } as never, sessions as never, audit as never);
    const ctx = { switchToHttp: () => ({ getRequest: () => ({ method: 'GET', headers: {}, path: '/api/v1/portal/campaigns/x/creatives/y/file', params: {} }) }),
      getHandler: () => undefined, getClass: () => undefined };
    await expect(guard.canActivate(ctx as never)).rejects.toMatchObject({ status: 403 });
  });
  it('storage not configured -> 503 STORAGE_UNAVAILABLE', async () => {
    const tx = { campaign: { findFirst: async () => ({ id: 'own' }) },
      campaignCreative: { findFirst: async () => ({ creative: { storageKey: KEY, mime: 'video/mp4', originalFilename: 'a.mp4' } }) } };
    const db = { serializable: (work: (t: unknown) => unknown) => work(tx) };
    const svc = new PortalCampaignsService(db as never, { requireViewer: async () => undefined } as never, {} as never, {} as never, null);
    await expect(svc.creativeFile({ user: { id: 'u', orgId: 'o' } } as never, 'own', 'ok')).rejects.toMatchObject({ status: 503, code: 'STORAGE_UNAVAILABLE' });
  });
  it('previewUrl is null for an approved creative without a storage key', () => {
    const row = { ...detailRow, creatives: [{ creative: { ...detailRow.creatives[0].creative, storageKey: null as string | null } }] } as never;
    expect(presentPortalDetail(row as typeof detailRow, null).creatives[0].previewUrl).toBeNull();
  });
  it('parseRangeHeader rejects numbers longer than 15 digits', () => {
    expect(parseRangeHeader('bytes=0-1234567890123456')).toBeNull();
    expect(parseRangeHeader('bytes=123456789012345-')).toBe('bytes=123456789012345-');
  });

  describe('LocalDiskStorage.get(range)', () => {
    async function store() {
      const root = await mkdtemp(join(tmpdir(), 'ptg-'));
      const storage = new LocalDiskStorage(root);
      const src = join(root, 'src.bin'); await writeFile(src, '0123456789');
      await storage.put(KEY, src, 'video/mp4');
      return storage;
    }
    const read = async (s: Readable) => { let out = ''; for await (const c of s) out += c; return out; };
    it('closed, open-ended and suffix ranges give 206 data', async () => {
      const st = await store();
      const a = await st.get(KEY, 'bytes=2-4'); expect([a.contentRange, a.size, await read(a.stream)]).toEqual(['bytes 2-4/10', 3, '234']);
      const b = await st.get(KEY, 'bytes=7-'); expect([b.contentRange, await read(b.stream)]).toEqual(['bytes 7-9/10', '789']);
      const c = await st.get(KEY, 'bytes=-3'); expect([c.contentRange, await read(c.stream)]).toEqual(['bytes 7-9/10', '789']);
      const d = await st.get(KEY, 'bytes=8-99'); expect([d.contentRange, await read(d.stream)]).toEqual(['bytes 8-9/10', '89']);
    });
    it('no range -> whole object; start past the end -> RangeNotSatisfiableError(size)', async () => {
      const st = await store();
      const full = await st.get(KEY); expect([full.contentRange, full.size, await read(full.stream)]).toEqual([undefined, 10, '0123456789']);
      await expect(st.get(KEY, 'bytes=10-')).rejects.toMatchObject({ name: 'RangeNotSatisfiableError', size: 10 });
      await expect(st.get(KEY, 'bytes=-0')).rejects.toBeInstanceOf(RangeNotSatisfiableError);
    });
  });

  it('S3 InvalidRange -> RangeNotSatisfiableError with the object size from HEAD', async () => {
    const send = jest.fn(async (cmd: { constructor: { name: string } }) => {
      if (cmd.constructor.name === 'GetObjectCommand') throw Object.assign(new Error('x'), { name: 'InvalidRange' });
      return { ContentLength: 42 };
    });
    const st = new S3Storage({ bucket: 'b', region: 'r', accessKeyId: 'a', secretAccessKey: 's', forcePathStyle: true }, { send } as never);
    await expect(st.get(KEY, 'bytes=99-')).rejects.toMatchObject({ size: 42 });
  });

  describe('HTTP: status is not overwritten (206) and 416', () => {
    // Minimal express-like response (status()) over node:http: the helpers only use setHeader/status/end and the stream API.
    const app = (handler: (res: Response) => Promise<void>) => createServer((_req, raw) => {
      const res = Object.assign(raw, { status(code: number) { raw.statusCode = code; return raw; } }) as unknown as Response;
      handler(res).catch(() => { if (!raw.headersSent) raw.statusCode = 500; raw.end(); });
    });
    it('206 + Content-Range + hardened headers reach the client; 200 without a range', async () => {
      const partial = app(res => sendStoredObject(res, { stream: Readable.from([Buffer.from('234')]), size: 3, contentRange: 'bytes 2-4/10', mime: 'video/mp4', disposition: 'inline' }));
      const r = await request(partial).get('/f');
      expect(r.status).toBe(206);
      expect(r.headers).toMatchObject({ 'content-range': 'bytes 2-4/10', 'accept-ranges': 'bytes', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
      expect(r.headers['content-security-policy']).toContain("default-src 'none'");
      const full = app(res => sendStoredObject(res, { stream: Readable.from([Buffer.from('0123456789')]), size: 10, mime: 'video/mp4', disposition: 'inline' }));
      expect((await request(full).get('/f')).status).toBe(200);
    });
    it('416 carries Content-Range bytes */size', async () => {
      const r = await request(app(async res => sendRangeNotSatisfiable(res, new RangeNotSatisfiableError(10)))).get('/f');
      expect(r.status).toBe(416);
      expect(r.headers['content-range']).toBe('bytes */10');
    });
    it('destroys the source stream when the client closes the connection', async () => {
      let source!: Readable;
      const server = app(res => {
        source = new Readable({ read() { this.push(Buffer.alloc(1024)); } });
        return sendStoredObject(res, { stream: source, size: null, mime: 'video/mp4', disposition: 'inline' });
      }).listen(0);
      try {
        const { port } = server.address() as { port: number };
        const http = await import('node:http');
        await new Promise<void>(resolve => {
          const req = http.get({ port, path: '/f' }, res => { res.once('data', () => { req.destroy(); resolve(); }); });
          req.on('error', () => undefined);
        });
        for (let i = 0; i < 50 && !source.destroyed; i++) await new Promise(r => setTimeout(r, 20));
        expect(source.destroyed).toBe(true);
      } finally { server.close(); }
    });
  });

  it('ConcurrencyLimiter: per-user cap -> 429, release frees a slot, release is idempotent', () => {
    const lim = new ConcurrencyLimiter(2);
    const r1 = lim.acquire('u'); lim.acquire('u');
    expect(() => lim.acquire('u')).toThrow(expect.objectContaining({ status: 429, code: 'RATE_LIMITED' }));
    expect(() => lim.acquire('other')).not.toThrow();
    r1(); r1();
    expect(() => lim.acquire('u')).not.toThrow();
    expect(() => lim.acquire('u')).toThrow(expect.objectContaining({ status: 429 }));
  });
});
