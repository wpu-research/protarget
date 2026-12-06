import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma } from '@prisma/client';
import type { ApiError } from '../src/common/api-error';
import { CampaignQueryDto } from '../src/modules/campaigns/campaigns.dto';
import { CampaignsService } from '../src/modules/campaigns/campaigns.service';
import { DeliveryService } from '../src/modules/delivery/delivery.service';
import { OrganizationsService } from '../src/modules/organizations/organizations.service';
import { buildDeliveryReport, impressionDeliveryPct } from '../src/modules/reporting/delivery-report';
import { ScreensService } from '../src/modules/screens/screens.service';
import { UpdateScreenDto } from '../src/modules/screens/screens.dto';

const admin = { user: { id: 'u1', orgId: 'o1', role: 'ADMIN' } } as never;
const dbOf = (tx: object) => ({ serializable: async (work: (t: unknown) => unknown) => work(tx) });
const rejection = async (promise: Promise<unknown>) => {
  try { await promise; } catch (error) { return error as ApiError; }
  throw new Error('expected a rejection');
};
const noop = { requireAdmin: jest.fn(), append: jest.fn() };

describe('error codes: duplicates are not generic state transitions', () => {
  it('POST /screens with an existing screenId -> 409 DUPLICATE_SCREEN_ID', async () => {
    const tx = { venue: { findUnique: async () => ({ active: true }) }, screen: { findUnique: async () => ({ id: 'x' }), create: jest.fn() } };
    const service = new ScreensService(dbOf(tx) as never, noop as never, noop as never);
    const error = await rejection(service.create(admin, { screenId: 'SCR-1', name: 'n', venueId: 'v', timezone: 'Europe/Istanbul' } as never));
    expect(error).toMatchObject({ status: 409, code: 'DUPLICATE_SCREEN_ID' });
    expect(tx.screen.create).not.toHaveBeenCalled();
  });
  it('re-importing a delivery file -> 409 DUPLICATE_IMPORT', async () => {
    const tx = { deliveryImportBatch: { findUnique: async () => ({ id: 'b1' }) } };
    const service = new DeliveryService(dbOf(tx) as never, noop as never, noop as never, { requireEnabled: jest.fn() } as never);
    const error = await rejection(service.import(admin, { source: 'CMS_VERIFIED', filename: 'f.csv', csv: 'a,b\n1,2' } as never));
    expect(error).toMatchObject({ status: 409, code: 'DUPLICATE_IMPORT' });
  });
  describe('campaign addScreens', () => {
    const run = (existingIds: string[]) => {
      const tx = {
        screen: { findMany: jest.fn()
          .mockResolvedValueOnce([]) // etkin ekran yok
          .mockResolvedValueOnce(existingIds.map(id => ({ id }))) },
      };
      const service = new CampaignsService(dbOf(tx) as never, noop as never, noop as never);
      // load() ayrıntılarına bağlı kalmamak için planEdit atlanır; iş fonksiyonu doğrudan çalışır.
      (service as unknown as { planEdit: unknown }).planEdit =
        (_actor: unknown, _id: unknown, work: (t: unknown, r: unknown) => Promise<boolean>) => work(tx, { id: 'c1' });
      return service.addScreens(admin, 'c1', { screenIds: ['s1', 's2'] } as never);
    };
    it('unknown screen ids -> 404 NOT_FOUND listing them', async () => {
      const error = await rejection(run(['s1']));
      expect(error).toMatchObject({ status: 404, code: 'NOT_FOUND', details: { unknown: ['s2'] } });
    });
    it('existing but inactive screens -> 409 SCREEN_NOT_AVAILABLE, no "ships" wording', async () => {
      const error = await rejection(run(['s1', 's2']));
      expect(error).toMatchObject({ status: 409, code: 'SCREEN_NOT_AVAILABLE', details: { unavailable: ['s1', 's2'] } });
      expect(error.message).not.toMatch(/ship/i);
    });
  });
});

describe('screenIdLocked also follows delivery records', () => {
  const row = { id: 's1', screenId: 'SCR-1', screenIdLocked: false, venueId: 'v1',
    venue: { id: 'v1', active: true, createdAt: new Date(), updatedAt: new Date() }, createdAt: new Date(), updatedAt: new Date() };
  const build = (records: { screenId: string }[]) => {
    const tx = { screen: { findFirst: async () => row, update: jest.fn(async ({ data }: { data: object }) => ({ ...row, ...data })) },
      deliveryRecord: { findMany: jest.fn(async () => records) } };
    return { tx, service: new ScreensService(dbOf(tx) as never, noop as never, noop as never) };
  };
  it('rejects a screenId change once delivery records exist', async () => {
    const { tx, service } = build([{ screenId: 's1' }]);
    const error = await rejection(service.update(admin, 's1', plainToInstance(UpdateScreenDto, { screenId: 'SCR-2' })));
    expect(error).toMatchObject({ status: 409 });
    expect(tx.screen.update).not.toHaveBeenCalled();
  });
  it('still allows other edits and reports the lock in the response', async () => {
    const { service } = build([{ screenId: 's1' }]);
    const after = await service.update(admin, 's1', plainToInstance(UpdateScreenDto, { name: 'New' }));
    expect(after.screenIdLocked).toBe(true);
  });
  it('allows the change when there is no delivery and no flag', async () => {
    const { service } = build([]);
    const after = await service.update(admin, 's1', plainToInstance(UpdateScreenDto, { screenId: 'SCR-2' }));
    expect(after).toMatchObject({ screenId: 'SCR-2', screenIdLocked: false });
  });
});

describe('campaign list text search', () => {
  it('accepts a trimmed q up to 100 characters and rejects longer ones', async () => {
    const ok = plainToInstance(CampaignQueryDto, { q: '  acme  ' });
    expect(ok.q).toBe('acme');
    expect(await validate(ok)).toHaveLength(0);
    expect(await validate(plainToInstance(CampaignQueryDto, { q: 'x'.repeat(101) }))).not.toHaveLength(0);
  });
  it('matches code, name and advertiser name case-insensitively', async () => {
    const findMany = jest.fn(async (_args: { where: { OR: object[] } }) => []);
    const tx = { campaign: { findMany, count: async () => 0 } };
    const service = new CampaignsService(dbOf(tx) as never, noop as never, noop as never);
    await service.list(admin, plainToInstance(CampaignQueryDto, { q: 'Acme' }));
    expect(findMany.mock.calls[0][0].where.OR).toEqual([
      { name: { contains: 'Acme', mode: 'insensitive' } },
      { code: { contains: 'Acme', mode: 'insensitive' } },
      { advertiser: { name: { contains: 'Acme', mode: 'insensitive' } } },
    ]);
  });
});

describe('duplicate organization names', () => {
  const build = (clash: object | null) => {
    const before = { id: 'o2', name: 'Old', type: 'ADVERTISER' };
    const tx = { organization: { findFirst: jest.fn(async () => clash), findUnique: async () => before,
      create: jest.fn(async ({ data }: { data: object }) => ({ id: 'new', ...data })),
      update: jest.fn(async ({ data }: { data: object }) => ({ ...before, ...data })) },
    user: { findMany: async () => [] } };
    return { tx, service: new OrganizationsService(dbOf(tx) as never, noop as never, noop as never) };
  };
  it('create: same name and type (case/space-insensitive) -> 409 DUPLICATE_ORGANIZATION', async () => {
    const { tx, service } = build({ id: 'o9' });
    const error = await rejection(service.create(admin, { name: ' ACME ', type: 'ADVERTISER' } as never));
    expect(error).toMatchObject({ status: 409, code: 'DUPLICATE_ORGANIZATION' });
    expect(tx.organization.findFirst).toHaveBeenCalledWith({ where: { type: 'ADVERTISER', name: { equals: 'ACME', mode: 'insensitive' } }, select: { id: true } });
    expect(tx.organization.create).not.toHaveBeenCalled();
  });
  it('create: a free name passes', async () => {
    const { tx, service } = build(null);
    await service.create(admin, { name: 'Acme', type: 'ADVERTISER' } as never);
    expect(tx.organization.create).toHaveBeenCalled();
  });
  it('rename excludes itself and conflicts with another organization', async () => {
    const { tx, service } = build({ id: 'o9' });
    const error = await rejection(service.update(admin, 'o2', { name: 'Taken' } as never));
    expect(error).toMatchObject({ status: 409, code: 'DUPLICATE_ORGANIZATION' });
    expect(tx.organization.findFirst).toHaveBeenCalledWith({
      where: { type: 'ADVERTISER', name: { equals: 'Taken', mode: 'insensitive' }, id: { not: 'o2' } }, select: { id: true } });
  });
  it('an unrelated edit (active flag) does not run the name check', async () => {
    const { tx, service } = build({ id: 'o9' });
    await service.update(admin, 'o2', { active: true } as never);
    expect(tx.organization.findFirst).not.toHaveBeenCalled();
  });
});

describe('admin and portal agree on impression delivery %', () => {
  const d = (iso: string) => new Date(iso);
  it.each([[1, 2000n], [3, 8000n], [7, 30000n], [1, 3n], [999, 1000n]])('%s playouts vs target %s', (count, target) => {
    const report = buildDeliveryReport({
      records: [{ source: 'CMS_VERIFIED', screenId: 's1', playedAt: d('2026-11-10T10:00:00Z'), count, impressions: null }],
      screens: [], multiplier: '1', goal: { primaryGoal: 'IMPRESSIONS', targetPlayouts: null, targetImpressions: target },
      startAt: d('2026-11-01T00:00:00Z'), endAt: d('2026-11-21T00:00:00Z'), now: d('2026-11-11T00:00:00Z'),
    });
    expect(report.sources[0].deliveryPct).toBe(impressionDeliveryPct(new Prisma.Decimal(count), target.toString()));
  });
});
