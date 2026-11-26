import { minuteOfWeek, resolveNowPlaying, type NowPlayingEntry, type NowPlayingScreen } from '../src/modules/screens/now-playing';

const screen: NowPlayingScreen = { id: 's1', active: true, timezone: 'Europe/Istanbul', operatingStart: null, operatingEnd: null };
const entry = (code: string, over: Partial<NowPlayingEntry['campaign']> = {}, active = true): NowPlayingEntry => ({
  active,
  campaign: { id: `id-${code}`, code, name: `Name ${code}`, status: 'LIVE', startAt: new Date('2026-11-01T00:00:00Z'),
    endAt: new Date('2026-12-31T00:00:00Z'), timezone: 'Europe/Istanbul', deletedAt: null, schedules: [],
    creatives: [{ priority: 100, creative: { id: `c-${code}`, code: `CR-${code}`, mime: 'video/mp4', status: 'APPROVED' } }], ...over },
});
// Thu 2026-11-26 12:00 UTC = 15:00 Istanbul (UTC+3)
const now = new Date('2026-11-26T12:00:00Z');
const slot = (dayOfWeek: number, startTime: string, endTime: string, screenId: string | null = null) => ({ screenId, dayOfWeek, startTime, endTime });

describe('minuteOfWeek', () => {
  it('uses the zone, not UTC (Thursday 15:00 Istanbul)', () => expect(minuteOfWeek(now, 'Europe/Istanbul')).toBe(3 * 1440 + 900));
  it('rolls the weekday across zones', () => expect(minuteOfWeek(new Date('2026-11-26T22:30:00Z'), 'Europe/Istanbul')).toBe(4 * 1440 + 90));
  it('returns null for an unknown zone', () => expect(minuteOfWeek(now, 'Nope/Zone')).toBeNull());
});

describe('resolveNowPlaying', () => {
  it('lists a LIVE campaign without dayparts (all day) with approved creatives only', () => {
    const e = entry('A', { creatives: [
      { priority: 2, creative: { id: 'c2', code: 'CR-2', mime: 'image/png', status: 'APPROVED' } },
      { priority: 1, creative: { id: 'c1', code: 'CR-1', mime: 'video/mp4', status: 'APPROVED' } },
      { priority: 0, creative: { id: 'c0', code: 'CR-0', mime: 'video/mp4', status: 'REJECTED' } }] });
    const out = resolveNowPlaying(now, screen, [e]);
    expect(out.reason).toBeNull();
    expect(out.campaigns[0].creatives.map(c => [c.code, c.kind])).toEqual([['CR-1', 'VIDEO'], ['CR-2', 'IMAGE']]);
  });
  it('lists several campaigns sharing the loop, sorted by code', () => {
    expect(resolveNowPlaying(now, screen, [entry('B'), entry('A')]).campaigns.map(c => c.code)).toEqual(['A', 'B']);
  });
  it('excludes paused, cancelled, draft, deleted and inactive-link campaigns', () => {
    const rows = ['PAUSED', 'CANCELLED', 'DRAFT', 'READY', 'COMPLETED'].map(s => entry(s, { status: s }));
    rows.push(entry('DEL', { deletedAt: new Date() }), entry('OFF', {}, false));
    const out = resolveNowPlaying(now, screen, rows);
    expect(out.campaigns).toEqual([]);
    expect(out.reason).toBe('NO_SCHEDULED_CAMPAIGN');
  });
  it('excludes campaigns outside their flight', () => {
    expect(resolveNowPlaying(now, screen, [entry('F', { startAt: new Date('2026-11-27T00:00:00Z') }),
      entry('G', { endAt: new Date('2026-11-26T12:00:00Z') })]).campaigns).toEqual([]);
  });
  it('honours dayparts in the campaign timezone', () => {
    const inside = entry('IN', { schedules: [slot(4, '14:00', '16:00')] });       // Thursday 14-16 local
    const wrongDay = entry('DAY', { schedules: [slot(3, '14:00', '16:00')] });
    const outside = entry('OUT', { schedules: [slot(4, '08:00', '12:00')] });      // 15:00 local is outside
    const utcTrap = entry('UTC', { schedules: [slot(4, '11:00', '13:00')] });      // matches UTC clock only
    expect(resolveNowPlaying(now, screen, [inside, wrongDay, outside, utcTrap]).campaigns.map(c => c.code)).toEqual(['IN']);
  });
  it('uses the campaign zone even when the screen zone differs', () => {
    const e = entry('NY', { timezone: 'America/New_York', schedules: [slot(4, '07:00', '08:00')] }); // 12:00Z = 07:00 EST
    expect(resolveNowPlaying(now, screen, [e]).campaigns).toHaveLength(1);
  });
  it('handles overnight dayparts spilling into the next day', () => {
    const e = entry('N', { schedules: [slot(3, '22:00', '04:00')] }); // Wed 22:00 -> Thu 04:00
    expect(resolveNowPlaying(new Date('2026-11-26T00:30:00Z'), screen, [e]).campaigns).toHaveLength(1); // Thu 03:30 local
    expect(resolveNowPlaying(now, screen, [e]).campaigns).toEqual([]);
  });
  it('ignores dayparts that belong to another screen', () => {
    const e = entry('X', { schedules: [slot(4, '14:00', '16:00', 'other')] });
    expect(resolveNowPlaying(now, screen, [e]).campaigns).toEqual([]);
    expect(resolveNowPlaying(now, screen, [entry('Y', { schedules: [slot(4, '14:00', '16:00', 's1')] })]).campaigns).toHaveLength(1);
  });
  it('reports an inactive screen', () => {
    expect(resolveNowPlaying(now, { ...screen, active: false }, [entry('A')])).toMatchObject({ campaigns: [], reason: 'SCREEN_INACTIVE' });
  });
  it('respects screen operating hours in the screen timezone', () => {
    const open = { ...screen, operatingStart: '09:00', operatingEnd: '18:00' };
    expect(resolveNowPlaying(now, open, [entry('A')]).campaigns).toHaveLength(1);
    expect(resolveNowPlaying(now, { ...screen, operatingStart: '08:00', operatingEnd: '12:00' }, [entry('A')]))
      .toMatchObject({ campaigns: [], reason: 'OUTSIDE_OPERATING_HOURS' });
    expect(resolveNowPlaying(now, { ...screen, operatingStart: '20:00', operatingEnd: '06:00' }, [entry('A')]).reason).toBe('OUTSIDE_OPERATING_HOURS');
  });
  it('returns an empty creatives list for a campaign with no approved creative', () => {
    expect(resolveNowPlaying(now, screen, [entry('A', { creatives: [] })]).campaigns[0].creatives).toEqual([]);
  });
});

describe('resolveNowPlaying: invalid configuration', () => {
  it('reports an invalid screen timezone as its own reason', () => {
    const result = resolveNowPlaying(now, { ...screen, timezone: 'Not/AZone' }, [entry('A')]);
    expect(result.reason).toBe('SCREEN_TIMEZONE_INVALID');
    expect(result.campaigns).toEqual([]);
  });
  it('treats malformed operating hours as closed', () => {
    const result = resolveNowPlaying(now, { ...screen, operatingStart: '25:99', operatingEnd: '22:00' }, [entry('A')]);
    expect(result.reason).toBe('OUTSIDE_OPERATING_HOURS');
  });
  it('treats half-set operating hours as closed', () => {
    const result = resolveNowPlaying(now, { ...screen, operatingStart: '08:00', operatingEnd: null }, [entry('A')]);
    expect(result.reason).toBe('OUTSIDE_OPERATING_HOURS');
  });
  it('still plays with valid hours covering now', () => {
    const result = resolveNowPlaying(now, { ...screen, operatingStart: '08:00', operatingEnd: '22:00' }, [entry('A')]);
    expect(result.reason).toBeNull();
  });
});
