// Prisma 7 configuration for the Prisma CLI only (generate, validate, migrate).
// Prisma does not load .env on its own, so dotenv does it here.
// ARC-09: prisma and @prisma/client are pinned to exactly 7.10.1. Do not upgrade to 8.
//
// The CLI uses DIRECT_URL: the database owner's direct (non-pooled) connection, for migrations
// that a person runs. The running API never uses it; it connects as the restricted app_api
// role through DATABASE_URL (see src/database/prisma.service.ts).
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Not needed for `prisma generate` or `prisma validate`.
    url: process.env['DIRECT_URL'],
  },
});
