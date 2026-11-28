import type { INestApplication } from '@nestjs/common';

/** App-wide settings shared by the Node entry (main.ts) and the Workers entry (worker.ts). */
export function configureApp(
  app: INestApplication,
  options: { corsOrigin?: string | undefined },
): void {
  if (options.corsOrigin) {
    app.enableCors({
      origin: options.corsOrigin.split(',').map((o) => o.trim()),
    });
  }
}
