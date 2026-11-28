// Prisma 7 configuration. Prisma does not load .env on its own, so dotenv does it here.
// ARC-09: prisma and @prisma/client are pinned to exactly 7.10.1. Do not upgrade to 8.
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Not needed for `prisma generate`; required only for commands that talk to the database.
    url: process.env['DATABASE_URL'],
  },
});
