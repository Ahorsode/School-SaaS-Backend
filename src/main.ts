// Node entry: local development (`npm run start:dev`) and tests.
// On Cloudflare Workers the entry is worker.ts instead.
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app, { corsOrigin: process.env['CORS_ORIGIN'] });
  await app.listen(process.env['PORT'] ?? 3000);
}
await bootstrap();
