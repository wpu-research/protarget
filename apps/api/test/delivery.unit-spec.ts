import { DELIVERY_BODY_LIMIT_BYTES, DELIVERY_MAX_CSV_BYTES, DELIVERY_MAX_ROWS } from '@protarget/shared';
import { deliveryKey, parseDeliveryCsv, splitCsv } from '../src/modules/delivery/delivery-csv';
import { resolveDeliveryRows, sumDecimals, type DeliveryCampaignRef } from '../src/modules/delivery/delivery.service';

const now = new Date('2026-11-13T12:00:00Z');
const header = 'campaign_code,screen_code,played_at,count,creative_code,external_id';
const campaign = (over: Partial<DeliveryCampaignRef> = {}): DeliveryCampaignRef => ({
  id: 'c1', startAt: new Date('2026-11-01T00:00:00Z'), endAt: new Date('2026-12-01T00:00:00Z'), launchedAt: new Date('2026-11-01T00:00:00Z'),
  screens: new Map([['SCR-1', 's1']]), creatives: new Map([['CRV-1', 'k1']]), ...over,
});

describe('Delivery import add-on', () => {
  it('splits quoted CSV with escaped quotes, CRLF and a BOM', () => {
    expect(splitCsv('\ufeffa,"b,c","d""e"\r\n1,2,3\n\n')).toEqual([{ line: 1, cells: ['a', 'b,c', 'd"e'] }, { line: 2, cells: ['1', '2', '3'] }]);
    expect(() => splitCsv('a,"b')).toThrow();
  });
  it('rejects text after a closing quote and stray quotes, and keeps physical line numbers', () => {
    expect(() => splitCsv('"abc"def,1')).toThrow();
    expect(() => splitCsv('ab"c,1')).toThrow();
    expect(splitCsv('\nh1,h2\n\n"multi\nline",x\ny,z').map(r => r.line)).toEqual([2, 4, 6]);
  });
  it('requires a known header and rejects unknown or missing columns', () => {
    expect(parseDeliveryCsv('campaign_code,screen_code\nA,B', 'CMS_VERIFIED', now).errors).toEqual([{ line: 1, code: 'MISSING_COLUMN', column: 'played_at' }]);
    expect(parseDeliveryCsv(`${header},foo\n`, 'CMS_VERIFIED', now).errors[0]).toMatchObject({ code: 'UNKNOWN_COLUMN', column: 'foo' });
    expect(parseDeliveryCsv(header, 'CMS_VERIFIED', now).errors[0].code).toBe('EMPTY_FILE');
    expect(parseDeliveryCsv(`${header}\nA,SCR-1,2026-11-10T10:00:00Z,,,`, 'DECLARED_IMPRESSION', now).errors[0])
      .toMatchObject({ code: 'MISSING_COLUMN', column: 'impressions' });
  });
  it('validates each line and keeps optional values null instead of inventing them', () => {
    const csv = [header,
      'CMP-2026-0001,SCR-1,2026-11-10T10:00:00Z,,,',
      'CMP-2026-0001,SCR-1,2026-11-10 10:00,3,,',
      'CMP-2026-0001,SCR-1,2026-11-14T10:00:00Z,1,,',
      'CMP-2026-0001,SCR-1,2026-11-10T10:00:00Z,0,,'].join('\n');
    const result = parseDeliveryCsv(csv, 'CMS_VERIFIED', now);
    expect(result.lineCount).toBe(4);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ line: 2, count: 1, creativeCode: null, externalId: null, impressions: null, durationSeconds: null });
    expect(result.errors).toEqual([
      { line: 3, code: 'INVALID_VALUE', column: 'played_at' },
      { line: 4, code: 'FUTURE_TIMESTAMP', column: 'played_at' },
      { line: 5, code: 'INVALID_VALUE', column: 'count' },
    ]);
  });
  it('keeps impressions to the declared-impression source and rejects a playout count there', () => {
    const csv = 'campaign_code,screen_code,played_at,impressions,count\nA,SCR-1,2026-11-10T10:00:00Z,12.5,\nA,SCR-1,2026-11-10T11:00:00Z,3,2';
    const declared = parseDeliveryCsv(csv, 'DECLARED_IMPRESSION', now);
    expect(declared.rows[0]).toMatchObject({ impressions: '12.5', count: null });
    expect(declared.errors).toEqual([{ line: 3, code: 'COUNT_NOT_ALLOWED', column: 'count' }]);
    expect(parseDeliveryCsv(csv, 'OPERATOR_DECLARED', now).errors.map(e => e.code)).toContain('IMPRESSIONS_NOT_ALLOWED');
  });
  it('checks lines against the booking and removes in-file and already imported duplicates', () => {
    const csv = [header,
      'CMP-1,SCR-1,2026-11-10T10:00:00Z,1,CRV-1,',
      'CMP-1,SCR-1,2026-11-10T10:00:00.400Z,1,CRV-1,',
      'CMP-1,SCR-2,2026-11-10T10:00:00Z,1,,',
      'CMP-1,SCR-1,2026-10-10T10:00:00Z,1,,',
      'CMP-1,SCR-1,2026-11-10T10:00:00Z,1,CRV-9,',
      'CMP-X,SCR-1,2026-11-10T10:00:00Z,1,,',
      'CMP-2,SCR-1,2026-11-10T10:00:00Z,1,,',
      'CMP-1,SCR-1,2026-11-11T10:00:00Z,1,,'].join('\n');
    const parsed = parseDeliveryCsv(csv, 'CMS_VERIFIED', now);
    const campaigns = new Map([['CMP-1', campaign()], ['CMP-2', campaign({ id: 'c2', launchedAt: null })]]);
    const existing = deliveryKey('CMS_VERIFIED', { campaignId: 'c1', screenId: 's1', creativeId: null }, new Date('2026-11-11T10:00:00Z'), null);
    const result = resolveDeliveryRows('CMS_VERIFIED', parsed.rows, campaigns,
      new Map([[existing, { count: 1, impressions: null, durationSeconds: null }]]));
    expect(result.accepted.map(r => r.line)).toEqual([2]);
    expect(result.duplicates).toBe(2);
    expect(result.errors.map(e => [e.line, e.code])).toEqual([
      [4, 'SCREEN_NOT_IN_CAMPAIGN'], [5, 'OUTSIDE_FLIGHT'], [6, 'CREATIVE_NOT_IN_CAMPAIGN'], [7, 'UNKNOWN_CAMPAIGN'], [8, 'CAMPAIGN_NOT_LAUNCHED'],
    ]);
  });
  it('reports a same-key row with different figures as a conflict instead of dropping it', () => {
    const csv = [header, 'CMP-1,SCR-1,2026-11-10T10:00:00Z,3,,', 'CMP-1,SCR-1,2026-11-10T10:00:00Z,5,,', 'CMP-1,SCR-1,2026-11-10T10:00:00Z,3,,'].join('\n');
    const result = resolveDeliveryRows('CMS_VERIFIED', parseDeliveryCsv(csv, 'CMS_VERIFIED', now).rows, new Map([['CMP-1', campaign()]]), new Map());
    expect(result.accepted.map(r => r.line)).toEqual([2]);
    expect(result.duplicates).toBe(1);
    expect(result.errors).toEqual([{ line: 3, code: 'CONFLICTING_DUPLICATE' }]);
  });
  it('never merges sources: the same playout from another source has another key', () => {
    const ids = { campaignId: 'c1', screenId: 's1', creativeId: null };
    const at = new Date('2026-11-10T10:00:00Z');
    expect(deliveryKey('CMS_VERIFIED', ids, at, null)).not.toBe(deliveryKey('OPERATOR_DECLARED', ids, at, null));
    expect(deliveryKey('CMS_VERIFIED', ids, at, 'x')).not.toBe(deliveryKey('CMS_VERIFIED', ids, at, null));
  });
  it('sums decimal impressions exactly', () => {
    expect(sumDecimals(['0.1', '0.2'])).toBe('0.3');
    expect(sumDecimals(['12.5', '7.5000', '1'])).toBe('21');
    expect(sumDecimals([])).toBe('0');
  });
  describe('limits', () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) =>
      `C1,S1,2026-11-10T${String(Math.floor(i / 3600) % 24).padStart(2, '0')}:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z,1,,e${i}`);
    it('allows a 5 MB CSV and 50,000 rows, with body-limit headroom for JSON escaping', () => {
      expect(DELIVERY_MAX_CSV_BYTES).toBe(5_000_000);
      expect(DELIVERY_MAX_ROWS).toBe(50_000);
      expect(DELIVERY_BODY_LIMIT_BYTES).toBeGreaterThan(DELIVERY_MAX_CSV_BYTES * 1.2);
      // 50,000 typical lines fit the byte limit (about 50 bytes each).
      expect(Buffer.byteLength([header, ...lines(DELIVERY_MAX_ROWS)].join('\n'))).toBeLessThan(DELIVERY_MAX_CSV_BYTES);
    });
    it('parses 50,000 rows quickly and rejects 50,001', () => {
      const started = Date.now();
      const ok = parseDeliveryCsv([header, ...lines(DELIVERY_MAX_ROWS)].join('\n'), 'OPERATOR_DECLARED', now);
      expect(ok.errors).toEqual([]);
      expect(ok.rows).toHaveLength(DELIVERY_MAX_ROWS);
      expect(Date.now() - started).toBeLessThan(5_000);
      const over = parseDeliveryCsv([header, ...lines(DELIVERY_MAX_ROWS + 1)].join('\n'), 'OPERATOR_DECLARED', now);
      expect(over.errors).toEqual([{ line: 0, code: 'TOO_MANY_ROWS' }]);
    });
  });
});
