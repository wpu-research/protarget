import { Injectable } from '@nestjs/common';
import type { PageResult, PortalCampaignDetail, PortalCampaignListItem, PortalDeliveryReport } from '@protarget/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { Principal } from '../../common/identity';
import { inventoryTransaction, missing } from '../../common/inventory-validation';
import { PaginationDto } from '../../common/pagination.dto';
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
    private readonly addons: AddonsService, private readonly audit: AuditService) {}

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
