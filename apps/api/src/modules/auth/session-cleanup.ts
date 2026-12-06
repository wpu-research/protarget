import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export const SESSION_CLEANUP_INTERVAL_MS = 3_600_000;
/** Expired sessions are kept this long first, so a late request still gets the normal "expired" answer. */
export const SESSION_RETENTION_MS = 24 * 3_600_000;

/** Deletes sessions that expired more than a day ago; their refresh tokens go with them (ON DELETE CASCADE). Hourly. */
@Injectable()
export class SessionCleanup implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(private readonly db: PrismaService) {}

  async cleanup(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - SESSION_RETENTION_MS);
    const { count } = await this.db.session.deleteMany({ where: { expiresAt: { lt: cutoff } } });
    await this.db.refreshToken.deleteMany({ where: { expiresAt: { lt: cutoff } } });
    return count;
  }

  onModuleInit() {
    // No run at start: the first sweep comes one interval later, so boot and tests never touch the table.
    this.timer = setInterval(() => { this.cleanup().catch(() => undefined); }, SESSION_CLEANUP_INTERVAL_MS);
    this.timer.unref();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
}
