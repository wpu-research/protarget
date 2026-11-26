import { DELIVERY_MAX_ROWS, IISIGNAGE_PLAYOUT_PROFILE, type DeliveryRowErrorView, type PlayoutMappingProfile } from '@protarget/shared';
import { splitCsv } from './delivery-csv';

/**
 * Turns a CMS playout export (iiSignage²-style; the real format is NOT confirmed) into the generic delivery CSV
 * through a configurable column mapping. The output keeps the physical line numbers of the input (a rejected row
 * becomes a blank line), so every error the generic parser reports still points at the line of the original file.
 * Pure: screen lookups are supplied by the caller.
 */
export const CANONICAL_HEADER = 'campaign_code,screen_code,played_at,count,creative_code,duration_seconds,external_id';

export interface ScreenLookup {
  /** Protarget screen code (Screen.screenId) → itself, for codes that exist. */
  byCode: Map<string, string>;
  /** CMS reference (ScreenExternalMapping.externalInventoryId for the profile connector) → screen code. */
  byReference: Map<string, string>;
  /** CMS references mapped to more than one screen. */
  ambiguous?: Set<string>;
}
export interface MappedExport {
  /** Generic delivery CSV; empty when `fatal`. */
  csv: string;
  /** Data lines of the original file. */
  lineCount: number;
  errors: DeliveryRowErrorView[];
  /** Distinct screen references that matched no screen (max 50). */
  unmatchedScreens: string[];
  /** The header or profile is unusable: no row was mapped. */
  fatal: boolean;
  /** UTC time (ISO) of the first successfully mapped row, so the preview can show how the zone setting was applied. */
  firstPlayedAt?: string;
}

export type MappingInput = Partial<Omit<PlayoutMappingProfile, 'columns'>> & { columns?: { [K in keyof PlayoutMappingProfile['columns']]?: string | null } };

/**
 * Profile defaults for anything the caller left out. In `columns`, `undefined`/'' keep the default while `null`
 * switches an optional default column off (e.g. `{ count: null }` = no Plays column, every row is 1 playout).
 */
export function resolveProfile(input?: MappingInput): PlayoutMappingProfile {
  const base = IISIGNAGE_PLAYOUT_PROFILE;
  const defined = <T extends object>(value: T | undefined) => Object.fromEntries(Object.entries(value ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Partial<T>;
  const columns = { ...base.columns, ...defined(input?.columns) } as Record<string, string | undefined>;
  for (const [key, value] of Object.entries(input?.columns ?? {})) if (value === null && key !== 'screen' && key !== 'startTime') delete columns[key];
  return { ...base, ...defined({ ...input, columns: undefined }), columns } as unknown as PlayoutMappingProfile;
}

/** Canonical JSON of the resolved profile (stable key order): part of the idempotency hash of a mapped file. */
export function canonicalProfile(input?: MappingInput): string {
  const profile = resolveProfile(input);
  const sort = (value: unknown): unknown => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([x], [y]) => x < y ? -1 : 1).map(([k, v]) => [k, sort(v)])) : value;
  return JSON.stringify(sort(profile));
}

const OFFSET = /^(?:Z|[+-](?:0\d|1\d|2[0-3]):?[0-5]\d)$/i;
// Seconds may be followed only by an optional fraction (kept to milliseconds); anything else is rejected.
const ISO_LIKE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?\s*(Z|[+-]\d{2}:?\d{2})?$/i;
const EPOCH = /^\d{10}(?:\.\d{1,3})?$/;
const NUMBER = /^\d+(?:\.\d+)?$/;

/** Minutes east of UTC for "Z" / "+03:00" / "-0530"; null when not an offset. */
function offsetMinutes(value: string): number | null {
  if (!OFFSET.test(value)) return null;
  if (/^z$/i.test(value)) return 0;
  const sign = value[0] === '-' ? -1 : 1, digits = value.slice(1).replace(':', '');
  return sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2)));
}

const zoneFormats = new Map<string, Intl.DateTimeFormat | null>();
function zoneFormat(zone: string): Intl.DateTimeFormat | null {
  if (!zoneFormats.has(zone)) {
    try { zoneFormats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric',
      day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })); } catch { zoneFormats.set(zone, null); }
  }
  return zoneFormats.get(zone) ?? null;
}
/** True for a zone the runtime knows (IANA name such as Europe/Istanbul). */
export const isTimeZone = (zone: string) => /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(zone) && zoneFormat(zone) !== null;
/** The profile's zone setting: an IANA `timeZone` wins over `utcOffset`; valid when it is an offset or a known zone. */
export function validZone(profile: Pick<PlayoutMappingProfile, 'utcOffset' | 'timeZone'>): boolean {
  return profile.timeZone ? isTimeZone(profile.timeZone) : offsetMinutes(profile.utcOffset) !== null;
}
/** Offset (ms east of UTC) of `zone` at the UTC instant `instant`. */
function zoneOffsetMs(format: Intl.DateTimeFormat, instant: number): number {
  const parts: Record<string, number> = {};
  for (const part of format.formatToParts(new Date(instant))) if (part.type !== 'literal') parts[part.type] = Number(part.value);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(instant / 1000) * 1000;
}

/**
 * Parses one timestamp cell to a UTC ISO string, or null. Strict: real calendar date, real clock time, nothing after
 * the seconds but a fraction and an optional zone. A value without its own zone is wall-clock time in the profile's
 * IANA zone / offset; a wall time that does not exist (DST gap) is rejected, a repeated one takes its first occurrence.
 */
export function parsePlayoutTime(raw: string, profile: Pick<PlayoutMappingProfile, 'timestampFormat' | 'utcOffset'> & { timeZone?: string }): string | null {
  const value = raw.trim();
  if (profile.timestampFormat === 'EPOCH_SECONDS') {
    if (!EPOCH.test(value)) return null;
    const date = new Date(Number(value) * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const match = ISO_LIKE.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const ms = Number(((match[7] ?? '') + '000').slice(0, 3));
  const wall = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const check = new Date(wall);
  if (hour > 23 || minute > 59 || second > 59 || check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  let instant: number;
  const own = match[8] ? offsetMinutes(match[8]) : null;
  if (match[8]) {
    if (own === null) return null;
    instant = wall - own * 60_000;
  } else if (profile.timeZone) {
    const format = zoneFormat(profile.timeZone);
    if (!format) return null;
    instant = wall - zoneOffsetMs(format, wall);
    instant = wall - zoneOffsetMs(format, instant);
    // Round trip: the zone must show the same wall clock at that instant, otherwise the time falls in a DST gap.
    if (zoneOffsetMs(format, instant) + instant !== wall) return null;
  } else {
    const offset = offsetMinutes(profile.utcOffset);
    if (offset === null) return null;
    instant = wall - offset * 60_000;
  }
  const date = new Date(instant);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const csvCell = (value: string) => /[",]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ').trim();

function readTable(csv: string, profile: PlayoutMappingProfile) {
  const table = splitCsv(csv);
  if (!table.length) return null;
  const header = table[0].cells.map(cell => cell.trim().toLowerCase());
  const index = (name?: string) => name ? header.indexOf(name.trim().toLowerCase()) : -1;
  return { table, header, index, screenAt: index(profile.columns.screen) };
}

/** Distinct, trimmed screen references in the export, so the caller can look them up in one query. */
export function extractScreenRefs(csv: string, profileInput?: MappingInput): string[] {
  const profile = resolveProfile(profileInput);
  try {
    const read = readTable(csv, profile);
    if (!read || read.screenAt < 0) return [];
    return [...new Set(read.table.slice(1).map(row => (row.cells[read.screenAt] ?? '').trim()).filter(Boolean))].slice(0, DELIVERY_MAX_ROWS);
  } catch { return []; }
}

export function mapPlayoutExport(csv: string, profileInput: MappingInput | undefined, lookup: ScreenLookup): MappedExport {
  const profile = resolveProfile(profileInput);
  const explicit = new Set(Object.entries(profileInput?.columns ?? {}).filter(([, v]) => v).map(([k]) => k));
  const fatal = (errors: DeliveryRowErrorView[], lineCount = 0): MappedExport => ({ csv: '', lineCount, errors, unmatchedScreens: [], fatal: true });
  if (!validZone(profile)) return fatal([{ line: 0, code: 'MAPPING_INVALID_OFFSET' }]);
  if (!profile.columns.campaign && !profile.campaignCode) return fatal([{ line: 0, code: 'MAPPING_NO_CAMPAIGN' }]);
  let read: ReturnType<typeof readTable>;
  try { read = readTable(csv, profile); } catch { return fatal([{ line: 0, code: 'MALFORMED_CSV' }]); }
  if (!read) return fatal([{ line: 0, code: 'EMPTY_FILE' }]);
  const { table, header, index } = read;
  const lineCount = table.length - 1;
  const headerLine = table[0].line;
  // A fixed campaign code and a campaign column are two sources for the same value: never guess which one wins.
  if (profile.campaignCode && profile.columns.campaign && (explicit.has('campaign') || index(profile.columns.campaign) >= 0)) {
    return fatal([{ line: headerLine, code: 'MAPPING_CAMPAIGN_CONFLICT', column: profile.columns.campaign }], lineCount);
  }
  const required: [string | undefined, string][] = [[profile.columns.screen, 'screen'], [profile.columns.startTime, 'startTime']];
  if (!profile.campaignCode) required.push([profile.columns.campaign, 'campaign']);
  const missing: DeliveryRowErrorView[] = required.filter(([name]) => index(name) < 0)
    .map(([name]) => ({ line: headerLine, code: 'MAPPING_MISSING_COLUMN', column: name ?? '' }));
  // An optional column the caller named explicitly but the file lacks is a mapping mistake (e.g. a typo would silently
  // turn every row into 1 playout), so it fails. Profile defaults that the file simply does not have are ignored.
  for (const key of ['creative', 'duration', 'count', 'externalId'] as const) {
    const name = profile.columns[key];
    if (name && index(name) < 0 && !explicit.has(key)) delete profile.columns[key];
    else if (name && index(name) < 0) missing.push({ line: headerLine, code: 'MAPPING_MISSING_COLUMN', column: name });
  }
  if (missing.length) return fatal(missing, lineCount);
  if (!lineCount) return fatal([{ line: 0, code: 'EMPTY_FILE' }]);
  if (lineCount > DELIVERY_MAX_ROWS) return fatal([{ line: 0, code: 'TOO_MANY_ROWS' }], lineCount);

  const at = (cells: string[], name?: string) => { const i = index(name); return i < 0 ? '' : (cells[i] ?? '').trim(); };
  const errors: DeliveryRowErrorView[] = [];
  const unmatched = new Set<string>();
  let firstPlayedAt: string | undefined;
  const out: string[] = [];
  for (const { cells, line } of table.slice(1)) {
    const fail = (code: string, column?: string) => errors.push({ line, code, ...(column ? { column } : {}) });
    if (cells.length !== header.length) { fail('COLUMN_COUNT'); continue; }
    const ref = at(cells, profile.columns.screen);
    const code = profile.screenMatch === 'CMS_REFERENCE' ? undefined : lookup.byCode.get(ref);
    const viaReference = profile.screenMatch === 'CODE' ? undefined : lookup.byReference.get(ref);
    if (profile.screenMatch !== 'CODE' && lookup.ambiguous?.has(ref) || code && viaReference && code !== viaReference) { fail('SCREEN_AMBIGUOUS', profile.columns.screen); continue; }
    const screenCode = code ?? viaReference;
    if (!screenCode) { fail('SCREEN_UNMATCHED', profile.columns.screen); if (ref && unmatched.size < 50) unmatched.add(ref); continue; }
    const playedAt = parsePlayoutTime(at(cells, profile.columns.startTime), profile);
    if (!playedAt) { fail('INVALID_VALUE', profile.columns.startTime); continue; }
    firstPlayedAt ??= playedAt;
    const rawDuration = at(cells, profile.columns.duration);
    let duration = '';
    if (rawDuration) {
      if (!NUMBER.test(rawDuration)) { fail('INVALID_VALUE', profile.columns.duration); continue; }
      duration = profile.durationUnit === 'MILLISECONDS' ? String(Math.round(Number(rawDuration)) / 1000) : rawDuration;
    }
    const campaignCode = profile.campaignCode ?? at(cells, profile.columns.campaign);
    if (!campaignCode) { fail('INVALID_VALUE', profile.columns.campaign ?? 'campaignCode'); continue; }
    const row = [campaignCode, screenCode, playedAt, at(cells, profile.columns.count), at(cells, profile.columns.creative), duration, at(cells, profile.columns.externalId)];
    // Keep the physical line number: pad with blank lines (the generic parser skips them).
    while (out.length < line - headerLine - 1) out.push('');
    out[line - headerLine - 1] = row.map(cell => csvCell(oneLine(cell))).join(',');
  }
  const allFailed = errors.length >= lineCount;
  return { csv: allFailed ? '' : '\n'.repeat(headerLine - 1) + [CANONICAL_HEADER, ...out].join('\n'), lineCount, errors, unmatchedScreens: [...unmatched].sort(), fatal: allFailed, ...(firstPlayedAt ? { firstPlayedAt } : {}) };
}
