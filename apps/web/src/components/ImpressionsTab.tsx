'use client';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@protarget/i18n';
import {
  DELIVERY_SOURCES, type AdjustedFigures, type CampaignImpressionsReport, type DeliverySource, type ImpressionsBreakdownRow, type RealFigures,
} from '@protarget/shared';
import { api, RequestError } from '@/lib/client';
import { bookingError } from './campaign-ui';
import { formatCount, formatPercent } from '@/lib/decimal';
import { useLocale, useText } from './Locale';

const sourceKey = (source: DeliverySource) => `delivery.source.${source}` as MessageKey;
type View = 'real' | 'adjusted';

/** Admin-only tab: "Gerçek" and "Çarpanlı" are separate views on purpose; their figures are never shown together in one cell. */
export function ImpressionsTab({ campaignId }: { campaignId: string }) {
  const text = useText();
  const [report, setReport] = useState<CampaignImpressionsReport | null>(null);
  const [error, setError] = useState<MessageKey | ''>('');
  const [off, setOff] = useState(false);
  const [view, setView] = useState<View>('adjusted');
  useEffect(() => {
    let live = true;
    api<CampaignImpressionsReport>(`/reports/campaigns/${campaignId}/impressions`)
      .then(value => { if (live) setReport(value); })
      .catch(failure => {
        if (!live) return;
        if (failure instanceof RequestError && failure.code === 'ADDON_DISABLED') setOff(true); else setError(bookingError(failure));
      });
    return () => { live = false; };
  }, [campaignId]);
  if (off) return <p className="empty-inline">{text('imp.addonOff')}</p>;
  if (error) return <p role="alert" className="error full">{text(error)}</p>;
  if (!report) return <p className="muted" role="status">{text('imp.load')}</p>;
  return <div className="stack">
    <h2>{text('imp.title')}</h2>
    <p className="muted">{text('imp.adminOnly')}</p>
    <div className="tabs" role="group" aria-label={text('imp.view')}>{(['real', 'adjusted'] as const).map(name =>
      <button key={name} type="button" className={`tab ${view === name ? 'active' : ''}`} aria-pressed={view === name} onClick={() => setView(name)}>
        {text(`imp.${name}` as MessageKey)}</button>)}</div>
    <p className="muted">{text(view === 'real' ? 'imp.realNote' : 'imp.adjustedNote')}</p>
    <p><strong>{text('imp.target')}:</strong> {report.campaign.targetImpressions ?? text('imp.noTarget')}</p>
    {view === 'real' ? <Real report={report} /> : <Adjusted report={report} />}
  </div>;
}

function realCell(text: ReturnType<typeof useText>, source: DeliverySource, f: RealFigures) {
  if (source === 'DECLARED_IMPRESSION') return f.declaredImpressions === null ? '—' : text('imp.declared', { value: f.declaredImpressions });
  return f.playouts === null ? '—' : text('imp.playouts', { value: f.playouts });
}
function adjustedCell(text: ReturnType<typeof useText>, f: AdjustedFigures) {
  return <>{f.impressions ?? '—'}{f.uncoveredPlayouts ? <small>{text('imp.partial', { count: f.uncoveredPlayouts })}</small> : null}</>;
}

function Breakdown<T>({ title, rows, cell }: { title: string; rows: ImpressionsBreakdownRow<T>[]; cell: (source: DeliverySource, f: T) => React.ReactNode }) {
  const text = useText();
  return <section className="card table-card" aria-label={title}>
    <div className="section-heading"><h3>{title}</h3></div>
    {rows.length === 0 ? <p className="empty-inline">{text('imp.noData')}</p> :
      <div className="table-scroll"><table>
        <thead><tr><th />{DELIVERY_SOURCES.map(s => <th key={s}>{text(sourceKey(s))}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.key}>
          <td><strong>{row.label}</strong>{row.detail && <small>{row.detail}</small>}</td>
          {DELIVERY_SOURCES.map(s => <td key={s}>{cell(s, row.figures[s])}</td>)}</tr>)}</tbody></table></div>}
  </section>;
}

function Real({ report }: { report: CampaignImpressionsReport }) {
  const text = useText();
  const r = report.real;
  return <>
    <section className="card table-card" aria-label={text('imp.bySource')}>
      <div className="section-heading"><h3>{text('imp.bySource')}</h3></div>
      <div className="table-scroll"><table><tbody>{r.sources.map(s => <tr key={s.source}>
        <th scope="row">{text(sourceKey(s.source))}</th><td>{realCell(text, s.source, s)}</td></tr>)}</tbody></table></div>
    </section>
    <Breakdown title={text('imp.byScreen')} rows={r.byScreen} cell={(s, f) => realCell(text, s, f)} />
    <Breakdown title={text('imp.byDay')} rows={r.byDay} cell={(s, f) => realCell(text, s, f)} />
  </>;
}

function Adjusted({ report }: { report: CampaignImpressionsReport }) {
  const text = useText();
  const locale = useLocale();
  const a = report.adjusted;
  return <>
    <section className="card table-card" aria-label={text('imp.bySource')}>
      <div className="section-heading"><h3>{text('imp.bySource')}</h3></div>
      <div className="table-scroll"><table>
        <thead><tr><th /><th>{text('portalc.impressions')}</th><th>{text('imp.deliveryPct')}</th><th>{text('imp.remaining')} / {text('imp.excess')}</th></tr></thead>
        <tbody>{a.sources.map(s => <tr key={s.source}>
          <th scope="row">{text(sourceKey(s.source))}</th><td>{adjustedCell(text, s)}</td>
          <td>{s.deliveryPct === null ? '—' : formatPercent(s.deliveryPct, locale)}</td>
          <td>{s.remainingOrExcess === null ? '—' : `${s.remainingOrExcess.startsWith('-') ? text('imp.remaining') : text('imp.excess')}: ${formatCount(s.remainingOrExcess.replace('-', ''), locale)}`}</td></tr>)}</tbody></table></div>
    </section>
    <section className="card" aria-label={text('imp.multipliers')}>
      <div className="section-heading"><h3>{text('imp.multipliers')}</h3></div>
      {report.multipliers.length === 0 ? <p className="empty-inline">{text('imp.multipliersNone')}</p> :
        <ul>{report.multipliers.map(m => <li key={m.screenId}><strong>{m.code}</strong>{' '}
          {m.versions.map(v => text('imp.version', { version: v.version, value: v.value })).join(', ')}
          {m.uncoveredPlayouts ? ` · ${text('imp.uncovered', { count: m.uncoveredPlayouts })}` : ''}</li>)}</ul>}
    </section>
    <Breakdown title={text('imp.byScreen')} rows={a.byScreen} cell={(_, f) => adjustedCell(text, f)} />
    <Breakdown title={text('imp.byDay')} rows={a.byDay} cell={(_, f) => adjustedCell(text, f)} />
  </>;
}
