# Tech Spec: Screen Hover Preview ("Şu an yayında")

Source: meeting 2026-11-26. Branch `story/screen-hover-preview`. Admin-only, read-only. No migration.

## Behaviour
On `/admin/inventory/screens` (wall and card views), hovering (after 250 ms) or keyboard-focusing a screen opens a popover
showing the campaign(s) scheduled on that screen at the current instant, with one creative preview (video/image) loaded lazily.
Only one popover is open at a time; leaving, blur or Escape closes it and unmounts the media. Nothing is fetched before the popover opens.
Empty state: "Şu an yayın yok" / "Nothing playing now". Several campaigns: all are listed ("rotation"); the preview is
for the selected one (default: first by code; the first creative that has a known kind, else a "no preview" text), chosen via buttons (`aria-pressed`).

## API
`GET /screens/:id/now-playing` (ADMIN, `ScreensController`) returns `NowPlaying` (`packages/shared/src/now-playing.ts`):
`{ screenId, asOf, campaigns: [{ campaignId, code, name, creatives: [{ id, code, kind }] }], reason, truncated }`,
`reason` in `SCREEN_INACTIVE | SCREEN_TIMEZONE_INVALID | OUTSIDE_OPERATING_HOURS | NO_SCHEDULED_CAMPAIGN | null`; `truncated: true` when more than 50 live campaigns exist (the 50 evaluated are ordered by campaign code, then campaign id).
Media is streamed by the existing `GET /creatives/:id/file` (ADMIN-only); no new file route.

## Resolver (`apps/api/src/modules/screens/now-playing.ts`, pure)
A campaign is "now playing" when: Campaign.status = `LIVE`, not deleted, `CampaignScreen.active`, `startAt <= now < endAt`,
and (no Schedule rows = all day, else a row with `screenId` null or this screen covers the campaign-timezone local minute;
overnight rows spill to next day; rows only for other screens = not playing). Screen must be active, have a valid timezone (else `SCREEN_TIMEZONE_INVALID`) and, if
`operatingStart/End` are set, open in the screen timezone (overnight supported); half-set or malformed hours count as closed (service logs a warning). Only `APPROVED` creatives are listed, ordered by
`CampaignCreative.priority` then code. Local time via `Intl` (DST-safe), unknown timezone = not playing.
Excluded by status: DRAFT, READY*, PAUSED*, PAUSING, RESUMING, COMPLETED, CANCELLED.

## Web
`components/ScreenNowPlaying.tsx` (`NowPlayingHover`, `useNowPlayingFocus`), wired into `ScreenTile` and `ScreenCard` in `Inventory.tsx`.
Accessibility: opens on focus-within, plus a focusable "Şu an yayında" toggle button (touch/keyboard; `aria-expanded`), `aria-describedby` while open, `role=region` + `aria-live=polite`, Escape closes, media muted, alt/aria-label with creative code.
i18n keys `nowPlaying.*` in TR and EN.

## Tests
`apps/api/test/now-playing.unit-spec.ts`: timezone, weekday rollover, outside schedule, overnight, screen-specific rows,
paused/cancelled/draft/deleted/inactive link, flight bounds, operating hours, multiple campaigns, creative filtering.

## Assumptions / limits
- `LIVE_WITH_EXTERNAL_ERROR` is not treated as playing (story says LIVE).
- Result is the booked schedule, not measured playback (proof-of-play is not consulted).
- Max 50 live campaigns per screen are evaluated (deterministic order); the UI shows a note when `truncated`.
- The list view (table) has no hover preview.

### Code Review Findings — Tur 1 (2026-11-26) → ✅ Onaylandı (düzeltmeler CR-2)
- [patch/low] screens.service now-playing: `take:50` deterministik orderBy + truncated bayrağı.
- [patch/low] now-playing.ts: geçersiz ekran timezone'u ayrı neden; bozuk çalışma saati kapalı say + log.
- [patch/low] ScreenNowPlaying: ilk `kind`'ı olan kreatifi seç, yoksa "önizleme yok" metni; hide fonksiyonel setState; dokunmatik için odaklanabilir "Şu an yayında" düğmesi.
