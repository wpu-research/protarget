import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { ReportingModule } from '../reporting/reporting.module';
import { PortalController } from './portal.controller';
import { PortalCampaignsService } from './portal-campaigns.service';

@Module({ imports: [OrganizationsModule, ReportingModule], controllers: [PortalController], providers: [PortalCampaignsService] })
export class PortalModule {}
