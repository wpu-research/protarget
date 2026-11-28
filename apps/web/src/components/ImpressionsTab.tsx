'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { MessageKey } from '@protarget/i18n';
import {
  DELIVERY_SOURCES, playoutProgress, type AdjustedFigures, type CampaignImpressionsReport, type DeliverySource, type ImpressionPlan,
  type ImpressionsBreakdownRow, type RealFigures,
} from '@protarget/shared';
import { api, RequestError } from '@/lib/client';
import { bookingError } from './campaign-ui';
import { formatCount, formatPercent } from '@/lib/decimal';
import { useLocale, useText } from './Locale';

/** Where playout data comes from: the proofOfPlay import screen. */
export const DELIVERY_IMPORT_HREF = '/admin/addons/proofOfPlay';
const hasData = (report: CampaignImpressionsReport) => report.real.sources.some(s => s.playouts !== null || s.declaredImpressions !== null);

/** Empty state: nothing imported for this campaign yet; says why and links to the import screen. */
export function NoPlayoutData() {
  const text = useText();
  return <div className="notice" role="status"><p><strong>{text('imp.noPlayout')}</strong></p>
    <p className="muted">{text('imp.noPlayoutHint')}</p>
    <Link className="button" href={DELIVERY_IMPORT_HREF}>{text('imp.goImport')}</Link></div>;
}

/**
 * ADMIN-only: delivered vs plan, shown under the impression plan. Figures per source, never summed. Playout sources are
 * compared with the required playouts of the plan; the multiplier-adjusted impressions with the target (shared report figures).
 */
export function PlanDeliveryPanel({ campaignId, plan }: { campaignId: string; plan: ImpressionPlan | null }) {
  const text = useText();
  const locale = useLocale();
  const [report, setReport] = useState<CampaignImpressionsReport | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'off' | 'error'>('loading');
  useEffect(() => {
    let live = true;
    api<CampaignImpressionsReport>(`/reports/campaigns/${campaignId}/impressions`)
      .then(value => { if (live) { setReport(value); setState('ready'); } })
      .catch(failure => { if (live) setState(failure instanceof RequestError && failure.code === 'ADDON_DISABLED' ? 'off' : 'error'); });
    return () => { live = false; };
  }, [campaignId]);
  const fmt = (value: string | number) => formatCount(String(value), locale === 'tr' ? 'tr-TR' : 'en-US');
  const heading = <h3>{text('imp.planDelivery')}</h3>;
  if (state === 'loading') return <section aria-label={text('imp.planDelivery')}>{heading}<p className="muted" role="status">{text('imp.load')}</p></section>;
  if (state === 'off') return <section aria-label={text('imp.planDelivery')}>{heading}<p className="hint">{text('imp.addonOff')}</p></section>;
  if (state === 'error' || !report) return <section aria-label={text('imp.planDelivery')}>{heading}<p role="alert" className="error">{text('imp.planDeliveryError')}</p></section>;
  if (!hasData(report)) return <section aria-label={text('imp.planDelivery')}>{heading}<NoPlayoutData /></section>;
  const sign = (value: string) => value === '0' ? text('imp.complete') : `${value.startsWith('-') ? text('imp.remaining') : text('imp.excess')}: ${fmt(value.replace('-', ''))}`;
  // Never throws on odd report data: a bad figure shows "—" instead of breaking the page.
  const progressOf = (delivered: number | string, required: number | string) => { try { return playoutProgress(delivered, required); } catch { return null; } };
  return <section aria-label={text('imp.planDelivery')}>{heading}<p className="muted">{text('imp.planDeliveryNote')}</p>
    <div className="table-scroll"><table>
      <thead><tr><th /><th>{text('imp.delivered')}</th><th>{text('imp.deliveryPct')}</th><th>{text('imp.remaining')} / {text('imp.excess')}</th></tr></thead>
      <tbody>{DELIVERY_SOURCES.map(source => {
        const real = report.real.sources.find(s => s.source === source);
        const adj = report.adjusted.sources.find(s => s.source === source);
        const playout = source !== 'DECLARED_IMPRESSION';
        if (!real || !adj || (playout ? real.playouts === null : adj.impressions === null && real.declaredImpressions === null)) {
          return <tr key={source}><th scope="row">{text(sourceKey(source))}</th><td colSpan={3} className="muted">{text('imp.noDataSource')}</td></tr>;
        }
        // Playout sources: real playouts vs the plan's required playouts. Declared impressions: vs target via the report.
        // Without a plan a playout source has nothing to be compared with: "—", never the impression-target figures.
        const progress = playout && plan && real.playouts !== null ? progressOf(real.playouts, plan.requiredPlayouts) : null;
        const pct = playout ? (progress?.pct ?? null) : adj.deliveryPct;
        const remaining = playout ? (progress?.remainingOrExcess ?? null) : adj.remainingOrExcess;
        return <tr key={source}><th scope="row">{text(sourceKey(source))}</th>
          <td>{playout ? text('imp.playouts', { value: real.playouts ?? 0 }) : text('imp.declared', { value: real.declaredImpressions ?? '—' })}
            {playout && adj.impressions !== null && <small>{text('imp.adjustedValue', { value: adj.impressions })}</small>}</td>
          <td>{pct === null ? '—' : formatPercent(pct, locale)}{progress && <small>{text('imp.vsRequired')}</small>}</td>
          <td>{remaining === null ? '—' : sign(remaining)}</td></tr>;
      })}</tbody></table></div>
    <p><Link className="button quiet" href={DELIVERY_IMPORT_HREF}>{text('imp.goImport')}</Link></p>
  </section>;
}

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
    {!hasData(report) && <NoPlayoutData />}
    {view === 'real' ? <Real report={report} /> : <Adjusted report={report} />}
  </div>;
}

function realCell(text: ReturnType<typeof useText>, source: DeliverySource, f: RealFigures) {
  if (source === 'DECLARED_IMPRESSION') return f.declaredImpressions === null ? '—' : text('imp.declared', { value: f.declaredImpressions });
  return f.playouts === null ? '—' : text('imp.playouts', { value: f.playouts });
}
function adjustedCell(_text: ReturnType<typeof useText>, f: AdjustedFigures) {
  return <>{f.impressions ?? '—'}</>;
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
  // Başlık: veri veren ilk kaynak (kaynaklar toplanmaz, çift sayım yok).
  const headlineReal = report.real.sources.find(s => s.source === report.headlineSource);
  const headlineAdj = a.sources.find(s => s.source === report.headlineSource);
  const headlineRaw = headlineReal?.rawVolume ?? null;
  const headlinePlayouts = headlineReal?.playouts ?? null;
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
    <section className="card" aria-label={text('imp.multiplierSummary')}>
      <div className="section-heading"><h3>{text('imp.multiplierSummary')}</h3></div>
      {report.impressionMultiplier === null
        ? <p className="empty-inline" role="status">{text('imp.multiplierNotEntered')}</p>
        : <dl className="inventory-facts">
          <div><dt>{text('imp.campaignMultiplier')}</dt><dd>{report.impressionMultiplier}</dd></div>
          <div><dt>{text('imp.rawVolume')}</dt><dd>{headlineRaw === null ? '—' : formatCount(headlineRaw, locale)}
            {report.headlineSource && <small>{text(sourceKey(report.headlineSource))}</small>}</dd></div>
          <div><dt>{text('portalc.impressions')}</dt><dd>{headlineAdj?.impressions ?? '—'}</dd></div>
          <div><dt>{text('imp.deliveryPct')}</dt><dd>{headlineAdj?.deliveryPct == null ? '—' : formatPercent(headlineAdj.deliveryPct, locale)}</dd></div>
          <div><dt>{text('imp.playoutCount')}</dt><dd>{headlinePlayouts === null ? '—' : formatCount(String(headlinePlayouts), locale)}</dd></div>
        </dl>}
      {report.suggestedMultiplier && <p className="hint">{text('booking.multiplierSuggested', { value: report.suggestedMultiplier })}</p>}
    </section>
    <Breakdown title={text('imp.byScreen')} rows={a.byScreen} cell={(_, f) => adjustedCell(text, f)} />
    <Breakdown title={text('imp.byDay')} rows={a.byDay} cell={(_, f) => adjustedCell(text, f)} />
  </>;
}
