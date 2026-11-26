import { Controller, Get, Headers, Param, ParseUUIDPipe, Query, Req, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import type { PageResult, PortalCampaignDetail, PortalCampaignListItem } from '@protarget/shared';
import type { AuthRequest } from '../../common/identity';
import { LowerUuidPipe } from '../../common/inventory-validation';
import { PaginationDto } from '../../common/pagination.dto';
import { parseRangeHeader, RangeNotSatisfiableError } from '../../common/storage/object-storage';
import { contentDisposition } from '../creatives/creatives.controller';
import { Roles } from '../auth/auth.policy';
import { OrganizationsService } from '../organizations/organizations.service';
import { PortalCampaignsService } from './portal-campaigns.service';
import { ConcurrencyLimiter, sendRangeNotSatisfiable, sendStoredObject } from './portal-stream';

const FILE_STREAMS_PER_USER = 4;
const fileStreams = new ConcurrencyLimiter(FILE_STREAMS_PER_USER);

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
  /** Approved creative preview for a campaign the customer can see; foreign/unlinked/non-approved -> 404. Streams, Range aware
   * (206 / 416). `@Res()` without passthrough so the status is ours; at most FILE_STREAMS_PER_USER open streams per user (429). */
  @Get('campaigns/:id/creatives/:creativeId/file') @Roles(Role.AGENCY, Role.ADVERTISER)
  async creativeFile(@Req() req: AuthRequest, @Param('id', LowerUuidPipe) id: string, @Param('creativeId', LowerUuidPipe) creativeId: string,
    @Headers('range') range: string | undefined, @Res() res: Response): Promise<void> {
    const release = fileStreams.acquire(req.principal.user.id);
    try {
      const out = await this.campaigns.creativeFile(req.principal, id, creativeId, parseRangeHeader(range) ?? undefined);
      await sendStoredObject(res, { ...out, disposition: contentDisposition(out.filename) });
    } catch (error) {
      if (error instanceof RangeNotSatisfiableError) sendRangeNotSatisfiable(res, error); else throw error;
    } finally {
      release();
    }
  }
}
