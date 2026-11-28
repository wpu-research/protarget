import { Injectable } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { averageMultiplier } from '@protarget/shared';
import type { CampaignDeliveryReport, CampaignImpressionsReport, PageResult, PortalDeliveryReport, ReportCampaignListItem } from '@protarget/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiError } from '../../common/api-error';
import { forbidden, Principal, unauthenticated } from '../../common/identity';
import { inventoryTransaction, missing } from '../../common/inventory-validation';
import { PaginationDto } from '../../common/pagination.dto';
import { AuditService } from '../audit/audit.service';
import { SessionService } from '../auth/session.service';
import { AddonsService } from '../addons/addons.service';
import { buildDeliveryReport } from './delivery-report';
import { buildImpressionsReport } from './impressions-report';
import { portalStatus, toPortalReport } from './portal-report';

/** Upper bound for the in-memory report (aggregated CSV rows keep real campaigns far below it). */
export const MAX_REPORT_RECORDS = 200_000;
/** Statuses a client never sees: a draft is internal planning, not a campaign they bought. */
const HIDDEN_FROM_PORTAL = ['DRAFT', 'READY_FOR_REVIEW'] as const;

/** Tenant predicate for agency/advertiser users; part of every portal query, never a post-fetch filter. */
export function portalCampaignWhere(actor: Principal): Prisma.CampaignWhereInput {
  return {
    deletedAt: null, status: { notIn: [...HIDDEN_FROM_PORTAL] },
    OR: [
      { advertiserId: actor.user.orgId }, { agencyId: actor.user.orgId },
      { permissions: { some: { OR: [{ orgId: actor.user.orgId }, { userId: actor.user.id }] } } },
    ],
  };
}

const campaignSelect = {
  id: true, code: true, name: true, status: true, startAt: true, endAt: true, timezone: true,
  primaryGoal: true, targetPlayouts: true, targetImpressions: true, impressionMultiplier: true,
  advertiser: { select: { name: true } }, agency: { select: { name: true } },
} satisfies Prisma.CampaignSelect;

@Injectable()
export class ReportingService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService,
    private readonly sessions: SessionService, private readonly addons: AddonsService) {}

  adminReport(actor: Principal, campaignId: string, now = new Date()): Promise<CampaignDeliveryReport> {
    return inventoryTransaction(this.db, async tx => {
      await this.sessions.requireAdmin(tx, actor);
      await this.addons.requireEnabled(tx, 'reporting');
      return this.build(tx, { id: campaignId, deletedAt: null }, now);
    });
  }

  /** ADMIN only, same "reporting" add-on gate as `adminReport`: ham hacim ve gerçekleşen (ham × kampanya çarpanı); portala asla verilmez. */
  impressionsReport(actor: Principal, campaignId: string, now = new Date()): Promise<CampaignImpressionsReport> {
    return inventoryTransaction(this.db, async tx => {
      await this.sessions.requireAdmin(tx, actor);
      await this.addons.requireEnabled(tx, 'reporting');
      const { report, multiplier, suggested } = await this.load(tx, { id: campaignId, deletedAt: null }, now);
      return buildImpressionsReport(report, multiplier, suggested);
    });
  }

  portalCampaigns(actor: Principal, query: PaginationDto): Promise<PageResult<ReportCampaignListItem>> {
    return inventoryTransaction(this.db, async tx => {
      await this.requireViewer(tx, actor);
      await this.addons.requireEnabled(tx, 'reporting');
      const where = portalCampaignWhere(actor);
      const [rows, total] = await Promise.all([
        tx.campaign.findMany({ where, skip: query.skip, take: query.pageSize, orderBy: [{ startAt: 'desc' }, { id: 'asc' }],
          select: { id: true, code: true, name: true, status: true, startAt: true, endAt: true } }),
        tx.campaign.count({ where }),
      ]);
      return { items: rows.map(row => ({ ...row, status: portalStatus(row.status), startAt: row.startAt.toISOString(), endAt: row.endAt.toISOString() })),
        total, page: query.page, pageSize: query.pageSize };
    });
  }

  async portalReport(actor: Principal, campaignId: string, now = new Date()): Promise<PortalDeliveryReport> {
    try {
      return await inventoryTransaction(this.db, async tx => {
        await this.requireViewer(tx, actor);
        await this.addons.requireEnabled(tx, 'reporting');
        return this.portalDelivery(tx, actor, campaignId, now);
      });
    } catch (error) {
      // Not found under the tenant predicate: record the attempt, answer as if it does not exist.
      if (error instanceof ApiError && error.code === 'NOT_FOUND') {
        try {
          // Only a campaign that exists and belongs to someone else is a security event; a missing, deleted or
          // own draft campaign (e.g. an old bookmark) is just "not found".
          const foreign = await this.db.campaign.count({ where: { id: campaignId, deletedAt: null,
            NOT: { OR: portalCampaignWhere(actor).OR } } });
          if (foreign) await this.audit.recordSecurity({ userId: actor.user.id, action: 'UNAUTHORIZED_PORTAL_ACCESS',
            entityType: 'campaign', entityId: campaignId, metadata: { organizationId: actor.user.orgId } });
        } catch { /* auditing must not turn a 404 into a 500 */ }
      }
      throw error;
    }
  }

  /** Customer-safe report inside an open transaction (tenant predicate included); no raw playouts, no multiplier. */
  async portalDelivery(tx: Prisma.TransactionClient, actor: Principal, campaignId: string, now: Date): Promise<PortalDeliveryReport> {
    return toPortalReport(await this.build(tx, { id: campaignId, AND: [portalCampaignWhere(actor)] }, now));
  }

  /** Same in-transaction session recheck as `requireAdmin`, for read-only agency/advertiser users. */
  async requireViewer(tx: Prisma.TransactionClient, actor: Principal) {
    const session = await tx.session.findUnique({ where: { id: actor.sessionId }, include: { user: { include: { org: true } } } });
    if (!session || session.accessTokenHash !== actor.accessHash || !this.sessions.isUsable(session)) throw unauthenticated();
    if (session.user.role !== Role.AGENCY && session.user.role !== Role.ADVERTISER) throw forbidden();
  }

  private async build(tx: Prisma.TransactionClient, where: Prisma.CampaignWhereInput, now: Date): Promise<CampaignDeliveryReport> {
    return (await this.load(tx, where, now)).report;
  }

  private async load(tx: Prisma.TransactionClient, where: Prisma.CampaignWhereInput, now: Date) {
    const campaign = await tx.campaign.findFirst({ where, select: campaignSelect });
    if (!campaign) throw missing('Campaign');
    // In-memory aggregation is bounded; DB-side aggregation is deferred until it can be tested on real Postgres.
    if (await tx.deliveryRecord.count({ where: { campaignId: campaign.id, voidedAt: null } }) > MAX_REPORT_RECORDS) {
      throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Too many delivery records for an on-line report');
    }
    const [records, voidedRecords] = await Promise.all([
      tx.deliveryRecord.findMany({ where: { campaignId: campaign.id, voidedAt: null },
        select: { source: true, screenId: true, playedAt: true, count: true, impressions: true } }),
      tx.deliveryRecord.count({ where: { campaignId: campaign.id, voidedAt: { not: null } } }),
    ]);
    const screenIds = [...new Set(records.map(record => record.screenId))];
    const screens = screenIds.length ? await tx.screen.findMany({ where: { id: { in: screenIds } },
      select: { id: true, screenId: true, name: true, venue: { select: { name: true } } } }) : [];
    // Ekran bazlı çarpan raporda kullanılmaz; yalnız kampanya çarpanı girilirken ipucu olarak önerilen değer hesaplanır.
    const suggested = await this.suggestedMultiplier(tx, campaign.id, campaign.startAt, now);
    const multiplier = campaign.impressionMultiplier?.toFixed(4) ?? null;
    const goal = {
      primaryGoal: campaign.primaryGoal, targetPlayouts: campaign.targetPlayouts, targetImpressions: campaign.targetImpressions,
    };
    const reportScreens = screens.map(s => ({ id: s.id, code: s.screenId, name: s.name, venue: s.venue.name }));
    const report = buildDeliveryReport({ records, multiplier, goal, startAt: campaign.startAt, endAt: campaign.endAt, now, screens: reportScreens });
    const full: CampaignDeliveryReport = {
      campaign: {
        id: campaign.id, code: campaign.code, name: campaign.name, status: campaign.status,
        startAt: campaign.startAt.toISOString(), endAt: campaign.endAt.toISOString(), timezone: campaign.timezone,
        primaryGoal: campaign.primaryGoal, targetPlayouts: campaign.targetPlayouts?.toString() ?? null,
        targetImpressions: campaign.targetImpressions?.toString() ?? null,
        advertiser: campaign.advertiser.name, agency: campaign.agency?.name ?? null,
      },
      generatedAt: now.toISOString(), voidedRecords, ...report,
    };
    return { report: full, multiplier, suggested };
  }

  /** Önerilen çarpan: kampanya ekranlarının geçerli onaylı (tüm-ekran) çarpanlarının ortalaması; yoksa null. Yazılmaz. */
  private async suggestedMultiplier(tx: Prisma.TransactionClient, campaignId: string, startAt: Date, now: Date): Promise<string | null> {
    const links = await tx.campaignScreen.findMany({ where: { campaignId }, select: { screenId: true } });
    if (!links.length) return null;
    const asOf = startAt > now ? startAt : now;
    const rows = await tx.multiplierProfile.findMany({ where: { screenId: { in: links.map(l => l.screenId) }, approvalStatus: 'APPROVED',
      specificityKey: '', daypartStart: null, daypartEnd: null, weekdays: { isEmpty: true }, validFrom: { lte: asOf },
      OR: [{ validTo: null }, { validTo: { gt: asOf } }] },
      select: { screenId: true, value: true }, orderBy: [{ validFrom: 'desc' }, { version: 'desc' }] });
    const perScreen = new Map<string, string>();
    for (const row of rows) if (!perScreen.has(row.screenId)) perScreen.set(row.screenId, row.value.toFixed(4));
    return averageMultiplier([...perScreen.values()]);
  }
}
