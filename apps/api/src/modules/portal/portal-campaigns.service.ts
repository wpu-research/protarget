import { Inject, Injectable } from '@nestjs/common';
import type { PageResult, PortalCampaignDetail, PortalCampaignListItem, PortalDeliveryReport } from '@protarget/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { Principal } from '../../common/identity';
import { inventoryTransaction, missing } from '../../common/inventory-validation';
import { PaginationDto } from '../../common/pagination.dto';
import { OBJECT_STORAGE, ObjectStorage, StoredObject } from '../../common/storage/object-storage';
import { ApiError } from '../../common/api-error';
import { AuditService } from '../audit/audit.service';
import { AddonsService } from '../addons/addons.service';
import { portalCampaignWhere, ReportingService } from '../reporting/reporting.service';
import { portalDetailSelect, portalListSelect, presentPortalDetail, presentPortalListItem } from './portal-campaigns';

/**
 * Customer read-only campaign views. Assignment model (schema): a campaign is visible when the user's org is its
 * advertiser or agency, OR a CampaignPermission row grants the org/user access (see `portalCampaignWhere`).
 * The tenant predicate is part of every query; a campaign outside it is a 404 (never 403, never a post-fetch filter).
 */
@Injectable()
export class PortalCampaignsService {
  constructor(private readonly db: PrismaService, private readonly reporting: ReportingService,
    private readonly addons: AddonsService, private readonly audit: AuditService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage | null) {}

  /**
   * Customer preview stream. Same tenant predicate as `detail`; the creative must be APPROVED and linked to that
   * campaign. Anything else is the same 404 (foreign campaign also leaves the UNAUTHORIZED_PORTAL_ACCESS record).
   * No presign support in the storage abstraction -> the API streams (Range supported for video seeking).
   */
  async creativeFile(actor: Principal, campaignId: string, creativeId: string, range?: string): Promise<StoredObject & { mime: string; filename: string }> {
    let row: { storageKey: string | null; mime: string; originalFilename: string } | null;
    try {
      row = await inventoryTransaction(this.db, async tx => {
        await this.reporting.requireViewer(tx, actor);
        const campaign = await tx.campaign.findFirst({ where: { id: campaignId, AND: [portalCampaignWhere(actor)] }, select: { id: true } });
        if (!campaign) throw missing('Campaign');
        const link = await tx.campaignCreative.findFirst({ where: { campaignId, creativeId, creative: { status: 'APPROVED' } },
          select: { creative: { select: { storageKey: true, mime: true, originalFilename: true } } } });
        return link?.creative ?? null;
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'NOT_FOUND') await this.recordForeign(actor, campaignId);
      throw error;
    }
    if (!row || !row.storageKey) throw missing('Creative file');
    if (!this.storage) throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Creative storage is not configured');
    return { ...await this.storage.get(row.storageKey, range), mime: row.mime, filename: row.originalFilename };
  }

  private async recordForeign(actor: Principal, campaignId: string) {
    try {
      const foreign = await this.db.campaign.count({ where: { id: campaignId, deletedAt: null, NOT: { OR: portalCampaignWhere(actor).OR } } });
      if (foreign) await this.audit.recordSecurity({ userId: actor.user.id, action: 'UNAUTHORIZED_PORTAL_ACCESS',
        entityType: 'campaign', entityId: campaignId, metadata: { organizationId: actor.user.orgId } });
    } catch { /* auditing must not turn a 404 into a 500 */ }
  }

  list(actor: Principal, query: PaginationDto): Promise<PageResult<PortalCampaignListItem>> {
    return inventoryTransaction(this.db, async tx => {
      await this.reporting.requireViewer(tx, actor);
      const where = portalCampaignWhere(actor);
      const [rows, total] = await Promise.all([
        tx.campaign.findMany({ where, skip: query.skip, take: query.pageSize, orderBy: [{ startAt: 'desc' }, { id: 'asc' }], select: portalListSelect }),
        tx.campaign.count({ where }),
      ]);
      return { items: rows.map(presentPortalListItem), total, page: query.page, pageSize: query.pageSize };
    });
  }

  async detail(actor: Principal, campaignId: string, now = new Date()): Promise<PortalCampaignDetail> {
    try {
      return await inventoryTransaction(this.db, async tx => {
        await this.reporting.requireViewer(tx, actor);
        const row = await tx.campaign.findFirst({ where: { id: campaignId, AND: [portalCampaignWhere(actor)] }, select: portalDetailSelect });
        if (!row) throw missing('Campaign');
        // Delivery figures come from the "reporting" add-on; passive → section absent (null), not an error.
        let report: PortalDeliveryReport | null = null;
        if ((await this.addons.enabledKeys(tx)).includes('reporting')) report = await this.reporting.portalDelivery(tx, actor, campaignId, now);
        return presentPortalDetail(row, report);
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'NOT_FOUND') {
        try {
          const foreign = await this.db.campaign.count({ where: { id: campaignId, deletedAt: null, NOT: { OR: portalCampaignWhere(actor).OR } } });
          if (foreign) await this.audit.recordSecurity({ userId: actor.user.id, action: 'UNAUTHORIZED_PORTAL_ACCESS',
            entityType: 'campaign', entityId: campaignId, metadata: { organizationId: actor.user.orgId } });
        } catch { /* auditing must not turn a 404 into a 500 */ }
      }
      throw error;
    }
  }
}
