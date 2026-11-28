// Minimal types for the Cloudflare Workers runtime modules used by src/worker.ts.
// Kept local so the Node build does not pull in the full Workers type library.

declare module 'cloudflare:node' {
  import type { Server } from 'node:http';

  /** Routes Worker fetch events into a Node HTTP server (requires nodejs_compat). */
  export function httpServerHandler(server: Server | { port: number }): {
    fetch(request: Request, env: unknown, ctx: unknown): Promise<Response>;
  };
}

declare module 'cloudflare:workers' {
  /** Bindings declared in cloudflare.config.ts. */
  export const env: {
    HYPERDRIVE: { connectionString: string };
    CORS_ORIGIN?: string;
  };
}
