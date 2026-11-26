/** Admin screens list: what the campaign schedules say should be playing on a screen right now.
 * Derived from booking data (Campaign LIVE + Schedule), not measured playback. */
export type NowPlayingReason = 'SCREEN_INACTIVE' | 'OUTSIDE_OPERATING_HOURS' | 'SCREEN_TIMEZONE_INVALID' | 'NO_SCHEDULED_CAMPAIGN';
export interface NowPlayingCreative { id: string; code: string; kind: 'VIDEO' | 'IMAGE' | null }
export interface NowPlayingCampaign {
  campaignId: string; code: string; name: string;
  /** Approved creatives in rotation order (CampaignCreative.priority, then code). */
  creatives: NowPlayingCreative[];
}
export interface NowPlaying {
  screenId: string;
  /** Server instant of the evaluation (UTC ISO). */
  asOf: string;
  /** Empty when nothing is scheduled; more than one entry means the campaigns share the loop (rotation). */
  campaigns: NowPlayingCampaign[];
  reason: NowPlayingReason | null;
  /** True when more live campaigns exist than were evaluated (the list is capped). */
  truncated: boolean;
}
