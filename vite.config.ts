// Used only by `cf build` and `cf dev` to bundle the Worker (src/worker.ts, compiled to
// dist/worker.js by tsc so NestJS keeps its decorator metadata). The Worker itself is configured
// in cloudflare.config.ts. Tests do not use this file: Vitest reads vitest.config*.ts.
import { fileURLToPath } from 'node:url';
import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

const workerdPrismaClient = fileURLToPath(
  new URL('./src/generated/prisma-workerd/client.ts', import.meta.url),
);

export default defineConfig({
  resolve: {
    alias: [
      {
        // Swap the Node Prisma client for the Workers build of the same client (see the
        // "workerd" generator in prisma/schema.prisma).
        find: /^(?:\.\.?\/)+generated\/prisma\/client\.js$/,
        replacement: workerdPrismaClient,
      },
    ],
  },
  plugins: [cloudflare()],
});
