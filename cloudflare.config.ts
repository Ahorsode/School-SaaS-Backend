// Cloudflare Workers configuration for the API, used by the `cf` CLI (cf dev, cf build, cf deploy).
// The entry is the tsc output dist/worker.js, so run `npm run build` first; tsc keeps the
// decorator metadata NestJS needs.
import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'school-saas-api',
    entrypoint: './dist/worker.js',
    compatibilityDate: '2026-11-01',
    compatibilityFlags: ['nodejs_compat'],
    env: {
      // Hyperdrive in front of Neon. Its origin credentials must be the restricted app_api role
      // on Neon's direct endpoint (ARC-04). Set HYPERDRIVE_ID from `cf hyperdrive create`.
      HYPERDRIVE: bindings.hyperdrive({
        id: process.env['HYPERDRIVE_ID'] || '00000000000000000000000000000000',
        dev: {
          // Local Postgres for `cf dev`; defaults to `npm run dev:db` (PGlite, in memory).
          // Never a production connection string.
          connectionString:
            process.env['LOCAL_DATABASE_URL'] ||
            'postgres://postgres:postgres@127.0.0.1:54329/postgres',
        },
      }),
      CORS_ORIGIN: bindings.text(process.env['CORS_ORIGIN'] || ''),
    },
  },
});
