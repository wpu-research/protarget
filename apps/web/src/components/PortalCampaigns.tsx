import Link from 'next/link';
import { t, type Locale, type MessageKey } from '@protarget/i18n';
import { type PortalCampaignDetail, type PortalCampaignListItem, type PortalDeliveryReport } from '@protarget/shared';
import { formatCount, formatPercent } from '@/lib/decimal';

/** Server components, read-only: no forms, no actions that change a campaign. */
const day = (iso: string, zone: string, language: Locale) =>
  new Intl.DateTimeFormat(language, { timeZone: zone, year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(iso));
const StatusBadge = ({ status, language }: { status: string; language: Locale }) =>
  <span className={`badge status-${status.toLowerCase()}`}>{t(`portalc.status.${status}` as MessageKey, language)}</span>;
const pct = (value: number | null, language: Locale) => value === null ? t('portalc.unknown', language) : formatPercent(value, language);
const num = (value: string | null, language: Locale) => value === null ? '—' : formatCount(value, language);

/** Server-side pager: previous/next links driven by the API's `total`. */
function PortalPager({ data, language }: { data: { page: number; pageSize: number; total: number }; language: Locale }) {
  const href = (page: number) => `/portal/campaigns?page=${page}`;
  return <nav className="pager" aria-label={t('common.page', language, { page: data.page, total: data.total })}>
    <span>{t('common.page', language, { page: data.page, total: data.total })}</span><div>
      {data.page > 1 && data.page > Math.ceil(data.total / data.pageSize) && <Link className="button quiet" href={href(1)}>{t('portalc.firstPage', language)}</Link>}
      {data.page > 1 && <Link className="button quiet" href={href(data.page - 1)}>{t('common.previous', language)}</Link>}
      {data.page * data.pageSize < data.total && <Link className="button quiet" href={href(data.page + 1)}>{t('common.next', language)}</Link>}
    </div></nav>;
}

export function PortalCampaignList({ items, language, pageInfo }: {
  items: PortalCampaignListItem[]; language: Locale; pageInfo?: { page: number; pageSize: number; total: number };
}) {
  return <section className="card table-card"><div className="table-scroll"><table>
    <caption className="visually-hidden">{t('nav.campaigns', language)}</caption>
    <thead><tr><th>{t('portalc.code', language)}</th><th>{t('field.status', language)}</th><th>{t('portalc.advertiser', language)}</th>
      <th>{t('portalc.flight', language)}</th><th>{t('portalc.target', language)}</th><th /></tr></thead>
    <tbody>{items.map(c => <tr key={c.id}>
      <td><strong>{c.code}</strong><small>{c.name}</small></td>
      <td><StatusBadge status={c.status} language={language} /></td>
      <td>{c.advertiser}{c.agency && <small>{c.agency}</small>}</td>
      <td>{day(c.startAt, c.timezone, language)} – {day(c.endAt, c.timezone, language)}<small>{t('portalc.screensCount', language, { count: c.screenCount })}</small></td>
      <td>{num(c.targetImpressions, language)}</td>
      <td><Link className="button quiet" href={`/portal/campaigns/${c.id}`} aria-label={`${t('common.details', language)} ${c.code}`}>{t('common.details', language)}</Link></td>
    </tr>)}</tbody></table></div>
    {!items.length && <p className="empty-inline">{t('portalc.empty', language)}</p>}
    {pageInfo && (pageInfo.total > pageInfo.pageSize || (!items.length && pageInfo.page > 1)) && <PortalPager data={pageInfo} language={language} />}</section>;
}

/** Customer delivery report: impressions only (adjusted), source totals only. No playouts, multiplier, screen/day breakdown or raw counts. */
export function PortalReportView({ report, language, heading = true }: { report: PortalDeliveryReport; language: Locale; heading?: boolean }) {
  const c = report.campaign;
  return <div className="stack">
    {heading && <section className="card"><h2>{c.code} · {c.name}</h2><dl className="identity-grid">
      <dt>{t('portalc.advertiser', language)}</dt><dd>{c.advertiser}{c.agency ? ` · ${c.agency}` : ''}</dd>
      <dt>{t('portalc.flight', language)}</dt><dd>{day(c.startAt, c.timezone, language)} – {day(c.endAt, c.timezone, language)} ({c.timezone})</dd>
      <dt>{t('portalc.target', language)}</dt><dd>{num(c.targetImpressions, language)}</dd>
      <dt>{t('portalc.elapsed', language)}</dt><dd>{formatPercent(report.elapsedPct, language)}</dd></dl></section>}
    <p className="hint">{t('portalc.impressionsNote', language)}</p>
    <div className="addon-grid">{report.sources.map(s => <section key={s.source} className="card">
      <p className="eyebrow">{t(`report.level.${s.source}` as MessageKey, language)}</p>
      <h2>{t(`delivery.source.${s.source}` as MessageKey, language)}</h2>
      <p className="report-figure">{num(s.impressions, language)}<small>{t('portalc.impressions', language)}</small></p>
      {s.partial && <small role="status">{t('portalc.partial', language)}</small>}
      <p className="muted">{t('report.delivery', language)}: {pct(s.deliveryPct, language)} · {t('portalc.pacing', language)}: {s.pacing ?? t('portalc.unknown', language)}</p>
    </section>)}</div>
    <p className="hint">{t('report.generated', language, { date: new Date(report.generatedAt).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' })}</p>
  </div>;
}

export function PortalCampaignView({ campaign: c, language }: { campaign: PortalCampaignDetail; language: Locale }) {
  const excess = c.remainingOrExcess !== null && !c.remainingOrExcess.startsWith('-');
  return <div className="stack">
    <Link className="button quiet" href="/portal/campaigns">{t('portalc.back', language)}</Link>
    <section className="card"><div className="section-heading"><h2>{c.code} · {c.name}</h2><StatusBadge status={c.status} language={language} /></div>
      <dl className="identity-grid">
        <dt>{t('portalc.advertiser', language)}</dt><dd>{c.advertiser}</dd>
        {c.agency && <><dt>{t('portalc.agency', language)}</dt><dd>{c.agency}</dd></>}
        <dt>{t('portalc.flight', language)}</dt><dd>{day(c.startAt, c.timezone, language)} – {day(c.endAt, c.timezone, language)} ({c.timezone})</dd>
        <dt>{t('portalc.target', language)}</dt><dd>{num(c.targetImpressions, language)}</dd>
        <dt>{t('portalc.delivered', language)}</dt><dd>{c.deliveredImpressions === null ? t('portalc.unknown', language) : formatCount(c.deliveredImpressions, language)}{c.deliveryPartial && <small role="status"> {t('portalc.partial', language)}</small>}
          {c.headlineSource && <small> · {t('portalc.source', language)}: {t(`delivery.source.${c.headlineSource}` as MessageKey, language)}</small>}</dd>
        <dt>{t('portalc.deliveryPct', language)}</dt><dd>{pct(c.deliveryPct, language)}</dd>
        <dt>{excess ? t('portalc.excess', language) : t('portalc.remaining', language)}</dt>
        <dd>{c.remainingOrExcess === null ? t('portalc.unknown', language) : formatCount(c.remainingOrExcess.replace('-', ''), language)}</dd>
        <dt>{t('portalc.cpm', language)}</dt><dd>{c.cpm ? `${c.cpm} ${c.currency}` : t('portalc.unknown', language)}</dd>
      </dl></section>
    <section className="card table-card"><div className="section-heading capacity-head"><h2>{t('portalc.screens', language)}</h2></div>
      {c.screens.length === 0 ? <p className="empty-inline">{t('portalc.noScreens', language)}</p> : <div className="table-scroll"><table>
        <thead><tr><th>{t('portalc.screens', language)}</th><th>{t('portalc.location', language)}</th><th>{t('field.status', language)}</th></tr></thead>
        <tbody>{c.screens.map(s => <tr key={s.id}><td><strong>{s.code}</strong><small>{s.name}</small></td>
          <td>{s.location.venue}<small>{[s.location.city, s.location.label].filter(Boolean).join(' · ')}</small></td>
          <td><span className="badge">{t(`portalc.screenStatus.${s.status}` as MessageKey, language)}</span></td></tr>)}</tbody></table></div>}</section>
    <section className="card table-card"><div className="section-heading capacity-head"><h2>{t('portalc.creatives', language)}</h2></div>
      {c.creatives.length === 0 ? <p className="empty-inline">{t('portalc.noCreatives', language)}</p> : <div className="table-scroll"><table>
        <thead><tr><th>{t('portalc.creatives', language)}</th><th>{t('portalc.duration', language)}</th><th>{t('portalc.format', language)}</th></tr></thead>
        <tbody>{c.creatives.map(k => <tr key={k.id}><td><strong>{k.name}</strong><small>{k.code}</small>
            {k.previewUrl && k.format.startsWith('video/') && <video className="creative-preview" controls preload="none" playsInline src={k.previewUrl} aria-label={k.name} style={{ display: 'block', maxWidth: '20rem', width: '100%', marginTop: '0.5rem' }} />}
            {k.previewUrl && k.format.startsWith('image/') && <img className="creative-preview" src={k.previewUrl} alt={k.name} loading="lazy" style={{ display: 'block', maxWidth: '20rem', width: '100%', marginTop: '0.5rem' }} />}</td>
          <td>{k.durationSeconds ? `${k.durationSeconds} s` : '—'}</td>
          <td>{k.format}{k.width && k.height ? ` · ${k.width}×${k.height}` : ''}</td></tr>)}</tbody></table></div>}</section>
    <h2>{t('portalc.reportTitle', language)}</h2>
    {c.report ? <PortalReportView report={c.report} language={language} heading={false} /> : <p className="card empty-inline">{t('portalc.noReport', language)}</p>}
  </div>;
}
