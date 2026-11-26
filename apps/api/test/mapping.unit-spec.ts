import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IISIGNAGE_PLAYOUT_PROFILE } from '@protarget/shared';
import { parseDeliveryCsv } from '../src/modules/delivery/delivery-csv';
import { canonicalProfile, extractScreenRefs, mapPlayoutExport, parsePlayoutTime, resolveProfile, type ScreenLookup } from '../src/modules/delivery/delivery-mapping';
import { deliveryFileHash, DeliveryService, resolveDeliveryRows, type DeliveryCampaignRef } from '../src/modules/delivery/delivery.service';

const sample = readFileSync(join(__dirname, 'fixtures', 'iisignage-playout-sample.csv'), 'utf8');
const now = new Date('2026-11-13T12:00:00Z');
const lookup: ScreenLookup = { byCode: new Map([['SCR-1', 'SCR-1']]), byReference: new Map([['IIS-1001', 'SCR-1']]) };
const profile = { utcOffset: '+03:00' };
const campaign: DeliveryCampaignRef = {
  id: 'c1', startAt: new Date('2026-11-01T00:00:00Z'), endAt: new Date('2026-12-01T00:00:00Z'), launchedAt: new Date('2026-11-01T00:00:00Z'),
  screens: new Map([['SCR-1', 's1']]), creatives: new Map(),
};

describe('Playout export column mapping (iiSignage²-style, assumed format)', () => {
  it('has a documented default profile and merges overrides over it', () => {
    expect(IISIGNAGE_PLAYOUT_PROFILE.columns).toMatchObject({ screen: 'Screen ID', startTime: 'Start Time' });
    const merged = resolveProfile({ columns: { screen: 'Player', count: undefined }, utcOffset: '-05:00' });
    expect(merged.columns).toMatchObject({ screen: 'Player', startTime: 'Start Time', count: 'Plays' });
    expect(merged).toMatchObject({ utcOffset: '-05:00', connector: 'iisignage', screenMatch: 'EITHER' });
  });
  it('lists the distinct screen references of the file', () => {
    expect(extractScreenRefs(sample).sort()).toEqual(['IIS-1001', 'IIS-9999', 'SCR-1']);
    expect(extractScreenRefs('a,b\n1,2')).toEqual([]);
  });
  it('parses wall-clock, offset and epoch timestamps to UTC and rejects junk', () => {
    expect(parsePlayoutTime('2026-11-10 10:00:00', { timestampFormat: 'ISO', utcOffset: '+03:00' })).toBe('2026-11-10T07:00:00.000Z');
    expect(parsePlayoutTime('2026-11-10T10:00:00Z', { timestampFormat: 'ISO', utcOffset: '+03:00' })).toBe('2026-11-10T10:00:00.000Z');
    expect(parsePlayoutTime('2026-11-10T10:00:00+0300', { timestampFormat: 'ISO', utcOffset: 'Z' })).toBe('2026-11-10T07:00:00.000Z');
    expect(parsePlayoutTime('1773136800', { timestampFormat: 'EPOCH_SECONDS', utcOffset: 'Z' })).toBe('2026-03-10T10:00:00.000Z');
    expect(parsePlayoutTime('10/11/2026', { timestampFormat: 'ISO', utcOffset: 'Z' })).toBeNull();
  });
  it('maps CMS references and codes to screen codes, keeping original line numbers, and reports unmatched rows', () => {
    const mapped = mapPlayoutExport(sample, profile, lookup);
    expect(mapped.fatal).toBe(false);
    expect(mapped.lineCount).toBe(6);
    expect(mapped.errors).toEqual([{ line: 5, code: 'SCREEN_UNMATCHED', column: 'Screen ID' }, { line: 6, code: 'INVALID_VALUE', column: 'Start Time' }]);
    expect(mapped.unmatchedScreens).toEqual(['IIS-9999']);
    const parsed = parseDeliveryCsv(mapped.csv, 'CMS_VERIFIED', now);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.map(r => [r.line, r.screenCode, r.playedAt.toISOString(), r.count, r.durationSeconds, r.creativeCode]))
      .toEqual([[2, 'SCR-1', '2026-11-10T07:00:00.000Z', 4, '15', null], [3, 'SCR-1', '2026-11-10T08:00:00.000Z', 4, '15', null],
        [4, 'SCR-1', '2026-11-10T07:00:00.000Z', 4, '15', null], [7, 'SCR-1', '2026-11-10T09:00:00.000Z', 1, '15', null]]);
  });
  it('is idempotent: the same playout twice in or across files is one delivery, and mapping is deterministic', () => {
    const run = () => resolveDeliveryRows('CMS_VERIFIED', parseDeliveryCsv(mapPlayoutExport(sample, profile, lookup).csv, 'CMS_VERIFIED', now).rows,
      new Map([['CMP-1', campaign]]), new Map());
    const first = run();
    expect(mapPlayoutExport(sample, profile, lookup).csv).toBe(mapPlayoutExport(sample, profile, lookup).csv);
    expect(first.accepted.map(r => r.line)).toEqual([2, 3, 7]);
    expect(first.duplicates).toBe(1);
    expect(first.errors).toEqual([]);
    // Second import of the same rows: everything already exists, nothing new is accepted.
    const again = resolveDeliveryRows('CMS_VERIFIED', parseDeliveryCsv(mapPlayoutExport(sample, profile, lookup).csv, 'CMS_VERIFIED', now).rows,
      new Map([['CMP-1', campaign]]), new Map(first.accepted.map(r => [r.dedupeKey, { count: r.count, impressions: null, durationSeconds: r.durationSeconds }])));
    expect(again.accepted).toHaveLength(0);
    expect(again.duplicates).toBe(4);
  });
  it('honours CODE-only / CMS_REFERENCE-only matching and flags ambiguous references', () => {
    const csv = 'Screen ID,Campaign,Start Time\nIIS-1001,CMP-1,2026-11-10T10:00:00Z\nSCR-1,CMP-1,2026-11-10T10:00:00Z\nDUP,CMP-1,2026-11-10T10:00:00Z';
    const full: ScreenLookup = { ...lookup, byReference: new Map([['IIS-1001', 'SCR-1'], ['DUP', 'SCR-1']]), ambiguous: new Set(['DUP']) };
    const codeOnly = mapPlayoutExport(csv, { columns: {}, screenMatch: 'CODE' }, full);
    expect(codeOnly.errors.map(e => [e.line, e.code])).toEqual([[2, 'SCREEN_UNMATCHED'], [4, 'SCREEN_UNMATCHED']]);
    const refOnly = mapPlayoutExport(csv, { screenMatch: 'CMS_REFERENCE' }, full);
    expect(refOnly.errors.map(e => [e.line, e.code])).toEqual([[3, 'SCREEN_UNMATCHED'], [4, 'SCREEN_AMBIGUOUS']]);
  });
  it('supports a fixed campaign code, ms durations and custom columns', () => {
    const csv = 'Player,Played,Ms\nIIS-1001,1773136800,12345';
    const mapped = mapPlayoutExport(csv, { columns: { screen: 'Player', startTime: 'Played', duration: 'Ms', campaign: undefined, count: undefined },
      campaignCode: 'CMP-9', timestampFormat: 'EPOCH_SECONDS', durationUnit: 'MILLISECONDS' }, lookup);
    expect(mapped.errors).toEqual([]);
    expect(mapped.csv.split('\n')[1]).toBe('CMP-9,SCR-1,2026-03-10T10:00:00.000Z,,,12.345,');
  });
  it('fails the whole file on a mapping that cannot work, with no rows written', () => {
    expect(mapPlayoutExport('a,b\n1,2', profile, lookup)).toMatchObject({ fatal: true, csv: '',
      errors: [{ code: 'MAPPING_MISSING_COLUMN', column: 'Screen ID' }, { code: 'MAPPING_MISSING_COLUMN', column: 'Start Time' }, { code: 'MAPPING_MISSING_COLUMN', column: 'Campaign' }] });
    // An explicitly named optional column that the file lacks is an error (a typo must not silently count 1 per row).
    expect(mapPlayoutExport(sample, { columns: { count: 'Playz' } }, lookup).errors).toEqual([{ line: 1, code: 'MAPPING_MISSING_COLUMN', column: 'Playz' }]);
    expect(mapPlayoutExport(sample, { utcOffset: '+25:00' }, lookup).errors).toEqual([{ line: 0, code: 'MAPPING_INVALID_OFFSET' }]);
    expect(mapPlayoutExport('', profile, lookup).errors).toEqual([{ line: 0, code: 'EMPTY_FILE' }]);
  });

  it('parses timestamps strictly: real dates, nothing after the seconds but a fraction, valid zones', () => {
    const t = (value: string, extra: object = {}) => parsePlayoutTime(value, { timestampFormat: 'ISO', utcOffset: 'Z', ...extra });
    expect(t('2026-02-31 10:00:00')).toBeNull();
    expect(t('2026-13-01 10:00:00')).toBeNull();
    expect(t('2026-11-10 24:00:00')).toBeNull();
    expect(t('2026-11-10 10:60:00')).toBeNull();
    expect(t('2026-11-10 10:00:00 junk')).toBeNull();
    expect(t('2026-11-10 10:00:00987')).toBeNull();
    expect(t('2026-11-10T10:00:00+99:99')).toBeNull();
    expect(t('2026-02-28 10:00:00.1234567')).toBe('2026-02-28T10:00:00.123Z');
    expect(t('2028-02-29 10:00:00')).toBe('2028-02-29T10:00:00.000Z');
  });
  it('applies an IANA zone, including DST, and rejects wall times that do not exist', () => {
    const zone = { timeZone: 'Europe/Berlin' };
    expect(parsePlayoutTime('2026-01-15 12:00:00', { timestampFormat: 'ISO', utcOffset: 'Z', ...zone })).toBe('2026-01-15T11:00:00.000Z');
    expect(parsePlayoutTime('2026-07-15 12:00:00', { timestampFormat: 'ISO', utcOffset: 'Z', ...zone })).toBe('2026-07-15T10:00:00.000Z');
    expect(parsePlayoutTime('2026-03-29 02:30:00', { timestampFormat: 'ISO', utcOffset: 'Z', ...zone })).toBeNull(); // spring-forward gap
    expect(parsePlayoutTime('2026-07-15 12:00:00+05:00', { timestampFormat: 'ISO', utcOffset: 'Z', ...zone })).toBe('2026-07-15T07:00:00.000Z');
    const csv = 'Screen ID,Campaign,Start Time\nSCR-1,CMP-1,2026-11-10 10:00:00';
    const mapped = mapPlayoutExport(csv, { timeZone: 'Europe/Istanbul' }, lookup);
    expect(mapped.firstPlayedAt).toBe('2026-11-10T07:00:00.000Z');
    expect(mapPlayoutExport(csv, { timeZone: 'Mars/Base' }, lookup).errors).toEqual([{ line: 0, code: 'MAPPING_INVALID_OFFSET' }]);
  });
  it('reports the first parsed UTC time of a mapped file', () => {
    expect(mapPlayoutExport(sample, profile, lookup).firstPlayedAt).toBe('2026-11-10T07:00:00.000Z');
  });
  it('rejects a fixed campaignCode together with a campaign column, but allows it when the file has none', () => {
    const withColumn = 'Screen ID,Campaign,Start Time\nSCR-1,CMP-1,2026-11-10T10:00:00Z';
    expect(mapPlayoutExport(withColumn, { campaignCode: 'CMP-9' }, lookup)).toMatchObject({ fatal: true, csv: '', errors: [{ code: 'MAPPING_CAMPAIGN_CONFLICT', column: 'Campaign' }] });
    expect(mapPlayoutExport('Screen ID,Start Time\nSCR-1,2026-11-10T10:00:00Z', { campaignCode: 'CMP-9', columns: { campaign: 'Campaign' } }, lookup).errors[0].code).toBe('MAPPING_CAMPAIGN_CONFLICT');
    expect(mapPlayoutExport('Screen ID,Start Time\nSCR-1,2026-11-10T10:00:00Z', { campaignCode: 'CMP-9' }, lookup).errors).toEqual([]);
    expect(mapPlayoutExport('Screen ID,Start Time\nSCR-1,2026-11-10T10:00:00Z', { campaignCode: 'CMP-9', columns: { campaign: null } }, lookup).errors).toEqual([]);
  });
  it('lets null switch an optional default column off, while undefined keeps the default', () => {
    expect(resolveProfile({ columns: { count: null, duration: null } }).columns).toEqual({ screen: 'Screen ID', startTime: 'Start Time', campaign: 'Campaign' });
    expect(resolveProfile({ columns: { count: undefined } }).columns.count).toBe('Plays');
    const csv = 'Screen ID,Campaign,Start Time,Plays\nSCR-1,CMP-1,2026-11-10T10:00:00Z,7';
    expect(parseDeliveryCsv(mapPlayoutExport(csv, { columns: { count: null } }, lookup).csv, 'CMS_VERIFIED', now).rows[0].count).toBe(1);
    expect(parseDeliveryCsv(mapPlayoutExport(csv, {}, lookup).csv, 'CMS_VERIFIED', now).rows[0].count).toBe(7);
  });
  it('hashes a mapped file together with its mapping, an unmapped one by content alone', () => {
    const plain = deliveryFileHash('x');
    expect(deliveryFileHash('x', undefined)).toBe(plain);
    const a = deliveryFileHash('x', { utcOffset: '+03:00' }), b = deliveryFileHash('x', { utcOffset: '+02:00' });
    expect(new Set([plain, a, b]).size).toBe(3);
    expect(deliveryFileHash('x', { timeZone: 'Europe/Istanbul' })).not.toBe(a);
    expect(deliveryFileHash('x', { columns: { count: null } })).not.toBe(deliveryFileHash('x', {}));
    // Key order and defaults spelled out do not change the hash.
    expect(canonicalProfile({ utcOffset: 'Z', screenMatch: 'EITHER' })).toBe(canonicalProfile({ screenMatch: 'EITHER', utcOffset: 'Z' }));
    expect(deliveryFileHash('x', {})).toBe(deliveryFileHash('x', { columns: { screen: 'Screen ID' } }));
  });

  describe('DeliveryService with a mapping (service level)', () => {
    const screenQueries: unknown[] = [];
    const build = (csvCampaign = campaign) => {
      screenQueries.length = 0;
      const tx = {
        screen: { findMany: jest.fn(async (args: unknown) => { screenQueries.push(args); return [{ screenId: 'SCR-1' }]; }) },
        screenExternalMapping: { findMany: jest.fn(async (args: unknown) => { screenQueries.push(args); return []; }) },
        campaign: { findMany: jest.fn(async () => [{ id: csvCampaign.id, code: 'CMP-1', startAt: csvCampaign.startAt, endAt: csvCampaign.endAt, launchedAt: csvCampaign.launchedAt,
          screens: [{ screenId: 's1', screen: { screenId: 'SCR-1' } }], creatives: [] }]) },
        deliveryRecord: { findMany: jest.fn(async () => []) },
      };
      const db = { serializable: async (work: (t: unknown) => unknown) => work(tx) };
      const service = new DeliveryService(db as never, { append: jest.fn() } as never, { requireAdmin: jest.fn() } as never, { requireEnabled: jest.fn() } as never);
      return { service, tx };
    };
    const admin = { user: { id: 'u1' } } as never;
    const dto = (csv: string, mapping?: object) => ({ source: 'CMS_VERIFIED', filename: 'f.csv', csv, mapping }) as never;

    it('accepts a default-profile file that has no Duration/Plays columns (each row = 1 playout)', async () => {
      const { service } = build();
      const csv = 'Screen ID,Campaign,Start Time\nSCR-1,CMP-1,2026-11-10 10:00:00\nSCR-1,CMP-1,2026-11-10 11:00:00';
      const preview = await service.preview(admin, dto(csv, { utcOffset: '+03:00' }), now);
      expect(preview.errors).toEqual([]);
      expect(preview).toMatchObject({ rowCount: 2, accepted: 2, playouts: 2, firstPlayedAtUtc: '2026-11-10T07:00:00.000Z' });
    });
    it('still rejects an explicitly named column that the file lacks', async () => {
      const { service } = build();
      const csv = 'Screen ID,Campaign,Start Time\nSCR-1,CMP-1,2026-11-10T10:00:00Z';
      const preview = await service.preview(admin, dto(csv, { columns: { count: 'Plays' } }), now);
      expect(preview.errors).toEqual([{ line: 1, code: 'MAPPING_MISSING_COLUMN', column: 'Plays' }]);
    });
    it('reports a campaignCode + Campaign column conflict', async () => {
      const { service } = build();
      const csv = 'Screen ID,Campaign,Start Time\nSCR-1,CMP-1,2026-11-10T10:00:00Z';
      const preview = await service.preview(admin, dto(csv, { campaignCode: 'CMP-1' }), now);
      expect(preview.errors.map(e => e.code)).toEqual(['MAPPING_CAMPAIGN_CONFLICT']);
      expect(preview.accepted).toBe(0);
    });
    it('looks screens up among non-deleted screens only, in both lookups', async () => {
      const { service } = build();
      await service.preview(admin, dto('Screen ID,Campaign,Start Time\nSCR-1,CMP-1,2026-11-10T10:00:00Z', { utcOffset: 'Z' }), now);
      expect(screenQueries[0]).toMatchObject({ where: { deletedAt: null } });
      expect(screenQueries[1]).toMatchObject({ where: { screen: { deletedAt: null } } });
    });
    it('rejects a mapping for DECLARED_IMPRESSION', async () => {
      const { service } = build();
      await expect(service.preview(admin, { source: 'DECLARED_IMPRESSION', filename: 'f', csv: 'x', mapping: {} } as never, now)).rejects.toMatchObject({ status: 400 });
    });
  });
});
