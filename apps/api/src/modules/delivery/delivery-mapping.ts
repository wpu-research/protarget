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
}

/** Profile defaults for anything the caller left out. */
export function resolveProfile(input?: Partial<Omit<PlayoutMappingProfile, 'columns'>> & { columns?: Partial<PlayoutMappingProfile['columns']> }): PlayoutMappingProfile {
  const base = IISIGNAGE_PLAYOUT_PROFILE;
  const defined = <T extends object>(value: T | undefined) => Object.fromEntries(Object.entries(value ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Partial<T>;
  return { ...base, ...defined(input), columns: { ...base.columns, ...defined(input?.columns) } } as PlayoutMappingProfile;
}

const OFFSET = /^(?:Z|[+-](?:0\d|1\d|2[0-3]):?[0-5]\d)$/i;
const ISO_LIKE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(\.\d{1,3})?\d*\s*(Z|[+-]\d{2}:?\d{2})?$/i;
const EPOCH = /^\d{10}(?:\.\d{1,3})?$/;
const NUMBER = /^\d+(?:\.\d+)?$/;

/** Normalised "+03:00" / "Z" form. */
const normalizeOffset = (value: string) => /^z$/i.test(value) ? 'Z' : value.length === 5 ? `${value.slice(0, 3)}:${value.slice(3)}` : value;

/** Parses one timestamp cell to a UTC ISO string, or null. Wall-clock values get the profile offset. */
export function parsePlayoutTime(raw: string, profile: Pick<PlayoutMappingProfile, 'timestampFormat' | 'utcOffset'>): string | null {
  const value = raw.trim();
  if (profile.timestampFormat === 'EPOCH_SECONDS') {
    if (!EPOCH.test(value)) return null;
    const date = new Date(Number(value) * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const match = ISO_LIKE.exec(value);
  if (!match) return null;
  const zone = normalizeOffset(match[4] ?? profile.utcOffset);
  const date = new Date(`${match[1]}T${match[2]}${match[3] ?? ''}${zone}`);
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
export function extractScreenRefs(csv: string, profileInput?: Parameters<typeof resolveProfile>[0]): string[] {
  const profile = resolveProfile(profileInput);
  try {
    const read = readTable(csv, profile);
    if (!read || read.screenAt < 0) return [];
    return [...new Set(read.table.slice(1).map(row => (row.cells[read.screenAt] ?? '').trim()).filter(Boolean))].slice(0, DELIVERY_MAX_ROWS);
  } catch { return []; }
}

export function mapPlayoutExport(csv: string, profileInput: Parameters<typeof resolveProfile>[0], lookup: ScreenLookup): MappedExport {
  const profile = resolveProfile(profileInput);
  const explicit = new Set(Object.entries(profileInput?.columns ?? {}).filter(([, v]) => v).map(([k]) => k));
  const fatal = (errors: DeliveryRowErrorView[], lineCount = 0): MappedExport => ({ csv: '', lineCount, errors, unmatchedScreens: [], fatal: true });
  if (!OFFSET.test(profile.utcOffset)) return fatal([{ line: 0, code: 'MAPPING_INVALID_OFFSET' }]);
  if (!profile.columns.campaign && !profile.campaignCode) return fatal([{ line: 0, code: 'MAPPING_NO_CAMPAIGN' }]);
  let read: ReturnType<typeof readTable>;
  try { read = readTable(csv, profile); } catch { return fatal([{ line: 0, code: 'MALFORMED_CSV' }]); }
  if (!read) return fatal([{ line: 0, code: 'EMPTY_FILE' }]);
  const { table, header, index } = read;
  const lineCount = table.length - 1;
  const headerLine = table[0].line;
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
  return { csv: allFailed ? '' : '\n'.repeat(headerLine - 1) + [CANONICAL_HEADER, ...out].join('\n'), lineCount, errors, unmatchedScreens: [...unmatched].sort(), fatal: allFailed };
}
