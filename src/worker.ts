// Cloudflare Workers entry. Built by `npm run build` (tsc keeps Nest's decorator metadata) and
// bundled by `cf build` from dist/worker.js. Node entry for local runs: main.ts.
//
// Workers forbid timers, random values and I/O while a module first loads, and Nest's bootstrap
// uses them. So the Nest app is built on the first request and reused by every later request in
// the same isolate. httpServerHandler from cloudflare:node routes each request into the app's
// Node HTTP server.
import { createServer } from 'node:http';
import { httpServerHandler } from 'cloudflare:node';
import { env } from 'cloudflare:workers';
import { NestFactory } from '@nestjs/core';
// Imported statically: Nest's default runtime require() of the HTTP driver cannot be bundled.
import { ExpressAdapter } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { WorkersLogger } from './workers-logger.js';

type Handler = ReturnType<typeof httpServerHandler>;

let handler: Promise<Handler> | undefined;

async function bootstrap(): Promise<Handler> {
  // The database is reached through the Hyperdrive binding (ARC-04: Hyperdrive must be configured
  // with the restricted app_api role). A Worker may not reuse a connection across requests, so
  // DatabaseModule opens a fresh client per unit of work; Hyperdrive does the pooling.
  process.env['DATABASE_URL'] = env.HYPERDRIVE.connectionString;
  process.env['DB_CLIENT_SCOPE'] = 'per-use';

  const adapter = new ExpressAdapter();
  const app = await NestFactory.create(AppModule, adapter, {
    logger: new WorkersLogger(),
  });
  configureApp(app, { corsOrigin: env.CORS_ORIGIN });
  await app.init();

  return httpServerHandler(createServer(adapter.getInstance()));
}

export default {
  async fetch(request: Request, workerEnv: unknown, ctx: unknown): Promise<Response> {
    handler ??= bootstrap().catch((error: unknown) => {
      handler = undefined; // let the next request try again
      throw error;
    });
    return (await handler).fetch(request, workerEnv, ctx);
  },
};
