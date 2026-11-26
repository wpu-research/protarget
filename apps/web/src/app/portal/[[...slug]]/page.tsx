import { notFound } from 'next/navigation';
import { t } from '@protarget/i18n';
import { clampPage } from '@protarget/shared';
import type {
  CatalogPage, OrganizationSummary, PageResult, PortalCampaignDetail, PortalCampaignListItem, PortalDeliveryReport, ReportCampaignListItem,
} from '@protarget/shared';
import { Placeholder } from '@/components/Shell';
import { PORTAL_NAV, findNavLabel } from '@/lib/nav';
import { locale, requireUser, serverApi, serverApiOptional } from '@/lib/server';
import { PortalCampaignList, PortalCampaignView, PortalReportView } from '@/components/PortalCampaigns';
import { ReportPicker } from '@/components/ReportPicker';
import { CatalogView } from '@/components/Catalog';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export default async function PortalPage({ params, searchParams }: {
  params: Promise<{ slug?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser(['AGENCY', 'ADVERTISER']);
  const language = await locale();
  const { slug = [] } = await params;
  const path = ['/portal', ...slug].join('/');
  const detailId = slug.length === 2 && slug[0] === 'campaigns' && uuid.test(slug[1]) ? slug[1].toLowerCase() : null;
  const label = findNavLabel(PORTAL_NAV, detailId ? '/portal/campaigns' : path);
  if (!label) notFound();
  if (path === '/portal/campaigns') {
    const raw = (await searchParams).page;
    const page = typeof raw === 'string' && /^[1-9]\d{0,5}$/.test(raw) ? raw : '1';
    let data = await serverApi<PageResult<PortalCampaignListItem>>(`/portal/campaigns?pageSize=50&page=${page}`);
    // Aralık dışı sayfa (silinen/azalan kayıt): son geçerli sayfaya sıkıştır.
    const clamped = clampPage(Number(page), data.total, data.pageSize);
    if (clamped !== Number(page)) data = await serverApi<PageResult<PortalCampaignListItem>>(`/portal/campaigns?pageSize=50&page=${clamped}`);
    return <><p className="eyebrow">{t('common.readOnly', language)}</p><h1>{t('portalc.title', language)}</h1>
      <p className="page-description">{t('portalc.description', language)}</p>
      <PortalCampaignList items={data.items} language={language} pageInfo={data} /></>;
  }
  if (detailId) {
    // Another organisation's (or missing) campaign is a 404 from the API, never a partial page.
    const campaign = await serverApi<PortalCampaignDetail>(`/portal/campaigns/${detailId}`, true);
    return <><p className="eyebrow">{t('common.readOnly', language)}</p><h1>{campaign.name}</h1>
      <PortalCampaignView campaign={campaign} language={language} /></>;
  }
  if (path === '/portal/catalog') {
    // Add-on "buyerCatalog": passive by default; the API answers 404 and the page stays a placeholder.
    const search = await searchParams;
    const venueId = typeof search.venueId === 'string' && uuid.test(search.venueId) ? search.venueId : undefined;
    const page = typeof search.page === 'string' && /^[1-9]\d{0,5}$/.test(search.page) ? search.page : '1';
    const data = await serverApiOptional<CatalogPage>(`/portal/catalog/screens?pageSize=50&page=${page}${venueId ? `&venueId=${venueId}` : ''}`);
    if (!data) return <Placeholder title={t(label, language)} />;
    return <><p className="eyebrow">{t('common.readOnly', language)}</p><h1>{t('catalog.title', language)}</h1>
      <p className="page-description">{t('catalog.description', language)}</p>
      <CatalogView data={data} venueId={venueId} language={language} /></>;
  }
  if (path === '/portal/reports') {
    // Add-on "reporting": passive by default; the API answers 404 and the page stays a placeholder.
    const campaigns = await serverApiOptional<PageResult<ReportCampaignListItem>>('/portal/reports/campaigns?pageSize=100');
    if (!campaigns) return <Placeholder title={t(label, language)} />;
    const search = await searchParams;
    const campaignId = typeof search.campaignId === 'string' && uuid.test(search.campaignId) ? search.campaignId : undefined;
    const report = campaignId ? await serverApiOptional<PortalDeliveryReport>(`/portal/reports/campaigns/${campaignId}/delivery`) : null;
    if (campaignId && !report) notFound();
    return <><p className="eyebrow">{t('common.readOnly', language)}</p><h1>{t('report.portalTitle', language)}</h1>
      <p className="page-description">{t('report.portalDescription', language)}</p>
      <ReportPicker campaigns={campaigns.items.map(c => ({ id: c.id, label: `${c.code} · ${c.name}` }))} selected={campaignId} action="/portal/reports" />
      {report && <div className="stack report-gap"><PortalReportView report={report} language={language} /></div>}</>;
  }
  if (slug.length) return <Placeholder title={t(label, language)} />;
  const organization = await serverApi<OrganizationSummary>(`/portal/organizations/${user.orgId}`);
  return <><p className="eyebrow">{t('common.readOnly', language)}</p><h1>{organization.name}</h1>
    <p className="page-description">{t('portal.description', language)}</p>
    <section className="card"><h2>{t('portal.identity', language)}</h2><dl className="identity-grid">
      <dt>{t('field.name', language)}</dt><dd>{user.name}</dd>
      <dt>{t('field.email', language)}</dt><dd>{user.email}</dd>
      <dt>{t('field.role', language)}</dt><dd>{t(`role.${user.role}`, language)}</dd>
      <dt>{t('field.organization', language)}</dt><dd>{organization.name}</dd>
    </dl></section><section className="card empty-state"><h2>{t('portal.emptyTitle', language)}</h2><p>{t('portal.emptyDescription', language)}</p></section></>;
}
