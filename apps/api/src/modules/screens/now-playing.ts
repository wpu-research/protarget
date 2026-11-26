import type { NowPlaying, NowPlayingCampaign, NowPlayingReason } from '@protarget/shared';
import { slotSegments } from '../campaigns/booking-rules';

const WEEK = 7 * 24 * 60;
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const WEEKDAYS: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

/** Minute-of-week (Monday 00:00 = 0) of `instant` in `timezone`, or null for an unknown zone. */
export function minuteOfWeek(instant: Date, timezone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', weekday: 'short', hour: 'numeric', minute: 'numeric' })
      .formatToParts(instant);
    const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
    const day = WEEKDAYS[get('weekday')];
    if (day === undefined) return null;
    return day * 1440 + (Number(get('hour')) % 24) * 60 + Number(get('minute'));
  } catch { return null; }
}
const insideAny = (slots: { dayOfWeek: number; startTime: string; endTime: string }[], minute: number) =>
  slots.some(slot => HHMM.test(slot.startTime) && HHMM.test(slot.endTime) && slotSegments(slot).some(([from, to]) => minute >= from && minute < to));

/** True when both operating times are set and well-formed HH:MM. */
export const operatingHoursValid = (screen: Pick<NowPlayingScreen, 'operatingStart' | 'operatingEnd'>) =>
  !!screen.operatingStart && !!screen.operatingEnd && HHMM.test(screen.operatingStart) && HHMM.test(screen.operatingEnd);

export interface NowPlayingEntry {
  campaign: {
    id: string; code: string; name: string; status: string; startAt: Date; endAt: Date; timezone: string; deletedAt: Date | null;
    schedules: { screenId: string | null; dayOfWeek: number; startTime: string; endTime: string }[];
    creatives: { priority: number; creative: { id: string; code: string; mime: string; status: string } }[];
  };
  /** CampaignScreen.active */
  active: boolean;
}
export interface NowPlayingScreen { id: string; active: boolean; timezone: string; operatingStart: string | null; operatingEnd: string | null }

/** Pure resolver. A campaign plays now when it is LIVE, its screen link is active, `now` is inside its flight and
 * (when it has dayparts) inside one of them in the campaign timezone, and the screen is open in the screen timezone.
 * A campaign without dayparts runs all day. Only APPROVED creatives are listed. */
export function resolveNowPlaying(now: Date, screen: NowPlayingScreen, entries: NowPlayingEntry[]): NowPlaying {
  const out = (campaigns: NowPlayingCampaign[], reason: NowPlayingReason | null): NowPlaying =>
    ({ screenId: screen.id, asOf: now.toISOString(), campaigns, reason, truncated: false });
  if (!screen.active) return out([], 'SCREEN_INACTIVE');
  const local = minuteOfWeek(now, screen.timezone);
  if (local === null) return out([], 'SCREEN_TIMEZONE_INVALID');
  if (screen.operatingStart || screen.operatingEnd) {
    // Half-set or malformed hours cannot prove the screen is open: treat as closed (the service logs it).
    const open = operatingHoursValid(screen) && [1, 2, 3, 4, 5, 6, 7].some(dayOfWeek =>
      insideAny([{ dayOfWeek, startTime: screen.operatingStart!, endTime: screen.operatingEnd! }], local));
    if (!open) return out([], 'OUTSIDE_OPERATING_HOURS');
  }
  const t = now.getTime();
  const campaigns = entries.filter(({ campaign, active }) => {
    if (!active || campaign.deletedAt || campaign.status !== 'LIVE') return false;
    if (!(campaign.startAt.getTime() <= t && t < campaign.endAt.getTime())) return false;
    const slots = campaign.schedules.filter(s => s.screenId === null || s.screenId === screen.id);
    if (!campaign.schedules.length) return true; // no dayparts at all = all day
    if (!slots.length) return false;             // dayparts exist, none for this screen
    const campaignLocal = minuteOfWeek(now, campaign.timezone);
    return campaignLocal !== null && campaignLocal < WEEK && insideAny(slots, campaignLocal);
  }).map(({ campaign }): NowPlayingCampaign => ({
    campaignId: campaign.id, code: campaign.code, name: campaign.name,
    creatives: campaign.creatives.filter(row => row.creative.status === 'APPROVED')
      .sort((a, b) => a.priority - b.priority || a.creative.code.localeCompare(b.creative.code))
      .map(({ creative }) => ({ id: creative.id, code: creative.code,
        kind: creative.mime.startsWith('image/') ? 'IMAGE' as const : creative.mime === 'video/mp4' ? 'VIDEO' as const : null })),
  })).sort((a, b) => a.code.localeCompare(b.code));
  return out(campaigns, campaigns.length ? null : 'NO_SCHEDULED_CAMPAIGN');
}
