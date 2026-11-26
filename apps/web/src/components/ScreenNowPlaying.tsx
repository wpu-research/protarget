'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { NowPlaying } from '@protarget/shared';
import { api } from '@/lib/client';
import { useText } from './Locale';

const OPEN_DELAY_MS = 250;

/** Shared by the screens list: at most one screen previews at a time (hover or keyboard focus). */
export function useNowPlayingFocus() {
  const [openId, setOpenId] = useState<string | null>(null);
  return { openId, setOpenId };
}

type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: NowPlaying };

function Popover({ screenId, id }: { screenId: string; id: string }) {
  const text = useText();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [selected, setSelected] = useState(0);
  useEffect(() => {
    let cancelled = false;
    api<NowPlaying>(`/screens/${screenId}/now-playing`)
      .then(data => { if (!cancelled) setState({ status: 'ready', data }); })
      .catch(() => { if (!cancelled) setState({ status: 'error' }); });
    return () => { cancelled = true; };
  }, [screenId]);
  let body: ReactNode;
  if (state.status === 'loading') body = <p className="muted">{text('nowPlaying.loading')}</p>;
  else if (state.status === 'error') body = <p className="muted">{text('nowPlaying.error')}</p>;
  else if (!state.data.campaigns.length) {
    const reason = state.data.reason;
    body = <><p><strong>{text('nowPlaying.none')}</strong></p>
      {reason === 'SCREEN_INACTIVE' && <p className="muted">{text('nowPlaying.screenInactive')}</p>}
      {reason === 'SCREEN_TIMEZONE_INVALID' && <p className="muted">{text('nowPlaying.timezoneInvalid')}</p>}
      {reason === 'OUTSIDE_OPERATING_HOURS' && <p className="muted">{text('nowPlaying.outsideHours')}</p>}</>;
  } else {
    const { campaigns } = state.data;
    const current = campaigns[Math.min(selected, campaigns.length - 1)];
    const creative = current.creatives.find(item => item.kind);
    const src = creative ? `/api/v1/creatives/${creative.id}/file` : '';
    body = <>
      {creative?.kind === 'VIDEO' && <video className="now-media" src={src} muted playsInline autoPlay loop preload="metadata"
        aria-label={`${text('creative.preview')} ${creative.code}`} />}
      {creative?.kind === 'IMAGE' && <img className="now-media" src={src} alt={`${text('creative.preview')} ${creative.code}`} />}
      {!creative && <p className="muted">{text('nowPlaying.noPreview')}</p>}
      <p className="hint">{campaigns.length > 1 ? text('nowPlaying.rotation', { count: campaigns.length }) : text('nowPlaying.now')}</p>
      <ul className="now-list">{campaigns.map((campaign, index) => <li key={campaign.campaignId}>
        {campaigns.length > 1
          ? <button type="button" className="button quiet" aria-pressed={campaign === current} onClick={() => setSelected(index)}>
              {campaign.code} · {campaign.name}</button>
          : <span>{campaign.code} · {campaign.name}</span>}
      </li>)}</ul>
      {state.data.truncated && <p className="hint">{text('nowPlaying.truncated')}</p>}</>;
  }
  return <div id={id} className="now-popover" role="region" aria-label={text('nowPlaying.title')} aria-live="polite">
    <strong className="now-title">{text('nowPlaying.title')}</strong>{body}</div>;
}

/** Wraps a screen card/tile. The preview opens after a short hover or on keyboard focus, loads nothing before that,
 * and closes (unmounting its media) on leave, blur or Escape. */
export function NowPlayingHover({ screenId, openId, setOpenId, className, children, ...rest }: {
  screenId: string; openId: string | null; setOpenId: (update: string | null | ((current: string | null) => string | null)) => void; className: string; children: ReactNode;
  'data-screen-id'?: string;
}) {
  const text = useText();
  const popoverId = useId();
  const timer = useRef<number | undefined>(undefined);
  const open = openId === screenId;
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = (delay: number) => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpenId(screenId), delay); };
  const hide = () => { window.clearTimeout(timer.current); setOpenId(current => (current === screenId ? null : current)); };
  return <article {...rest} className={`${className} now-host`} aria-describedby={open ? popoverId : undefined}
    onMouseEnter={() => show(OPEN_DELAY_MS)} onMouseLeave={hide} onFocus={() => show(0)}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) hide(); }}
    onKeyDown={(event: KeyboardEvent) => { if (event.key === 'Escape' && open) { event.stopPropagation(); hide(); } }}>
    {children}
    <button type="button" className="button quiet now-trigger" aria-expanded={open} aria-controls={open ? popoverId : undefined}
      onClick={() => (open ? hide() : show(0))}>{text('nowPlaying.title')}</button>
    {open && <Popover screenId={screenId} id={popoverId} />}
  </article>;
}
