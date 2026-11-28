import { Global, Module } from '@nestjs/common';
import {
  DB_CLIENT_SOURCE,
  perUseClientSource,
  sharedClientSource,
} from './db-client-source.js';
import { PrismaService } from './prisma.service.js';
import { TenantDb } from './tenant-db.service.js';

@Global()
@Module({
  providers: [
    PrismaService,
    {
      provide: DB_CLIENT_SOURCE,
      inject: [PrismaService],
      // worker.ts sets DB_CLIENT_SCOPE=per-use; Node keeps one shared pool.
      useFactory: (prisma: PrismaService) =>
        process.env['DB_CLIENT_SCOPE'] === 'per-use'
          ? perUseClientSource(process.env['DATABASE_URL'] ?? '')
          : sharedClientSource(prisma),
    },
    TenantDb,
  ],
  exports: [TenantDb],
})
export class DatabaseModule {}
