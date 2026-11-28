import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * Prisma client for the running API.
 *
 * DATABASE_URL must connect as the restricted app_api role (ARC-04), which cannot bypass
 * row-level security and owns no tables. Never point it at the owner (DIRECT_URL).
 * The connection is opened lazily, on the first query.
 *
 * Do not query through this client directly: use TenantDb.run(), which sets the school and
 * user for each transaction. Without them, row-level security returns no tenant rows.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({
      adapter: new PrismaPg({ connectionString: process.env['DATABASE_URL'] }),
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
