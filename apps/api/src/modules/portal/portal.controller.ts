import { Controller, Get, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import type { PageResult, PortalCampaignDetail, PortalCampaignListItem } from '@protarget/shared';
import type { AuthRequest } from '../../common/identity';
import { LowerUuidPipe } from '../../common/inventory-validation';
import { PaginationDto } from '../../common/pagination.dto';
import { Roles } from '../auth/auth.policy';
import { OrganizationsService } from '../organizations/organizations.service';
import { PortalCampaignsService } from './portal-campaigns.service';

@ApiTags('portal') @ApiCookieAuth('protarget_access')
@Controller('portal') @Roles(Role.ADMIN, Role.AGENCY, Role.ADVERTISER)
export class PortalController {
  constructor(private readonly organizations: OrganizationsService, private readonly campaigns: PortalCampaignsService) {}
  @Get('organizations/:id')
  organization(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.organizations.get(req.principal, id, true);
  }
  /** Read-only customer campaign list (own org / granted campaigns only). */
  @Get('campaigns') @Roles(Role.AGENCY, Role.ADVERTISER)
  campaignList(@Req() req: AuthRequest, @Query() query: PaginationDto): Promise<PageResult<PortalCampaignListItem>> {
    return this.campaigns.list(req.principal, query);
  }
  @Get('campaigns/:id') @Roles(Role.AGENCY, Role.ADVERTISER)
  campaignDetail(@Req() req: AuthRequest, @Param('id', LowerUuidPipe) id: string): Promise<PortalCampaignDetail> {
    return this.campaigns.detail(req.principal, id);
  }
}
