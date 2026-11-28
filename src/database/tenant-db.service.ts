import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { PrismaService } from './prisma.service.js';
import { assertTenantContext, type TenantContext } from './tenant-context.js';

export type TenantTransaction = Prisma.TransactionClient;

/**
 * Runs database work for one school and one user (ARC-04).
 *
 * Every call opens a transaction, then sets app.user_id and app.school_id with
 * set_config(..., true). The settings last only for that transaction, so they never leak to
 * the next request that reuses the pooled connection. Row-level security policies read them.
 */
@Injectable()
export class TenantDb {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: Pick<PrismaClient, '$transaction'>,
  ) {}

  run<T>(
    ctx: TenantContext,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    assertTenantContext(ctx);
    const userId = ctx.userId;
    const schoolId = ctx.schoolId ?? '';

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true), set_config('app.school_id', ${schoolId}, true)`;
      return work(tx);
    });
  }
}
