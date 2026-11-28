import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

/** The part of a Prisma client that TenantDb uses. */
export type TransactionalClient = Pick<PrismaClient, '$transaction'>;

/** Hands TenantDb a Prisma client for one unit of work. */
export interface DbClientSource {
  use<T>(work: (client: TransactionalClient) => Promise<T>): Promise<T>;
}

export const DB_CLIENT_SOURCE = Symbol('DB_CLIENT_SOURCE');

/** Node: one long-lived client and connection pool, shared by every request. */
export function sharedClientSource(client: TransactionalClient): DbClientSource {
  return { use: (work) => work(client) };
}

/**
 * Cloudflare Workers: a new client and connection for each unit of work.
 *
 * A Worker may not reuse a socket opened while handling a different request, so a shared pool
 * fails on alternate requests. Hyperdrive pools the real connections to Neon, which keeps a fresh
 * connection per unit of work cheap.
 */
export function perUseClientSource(connectionString: string): DbClientSource {
  return {
    async use(work) {
      const client = new PrismaClient({
        adapter: new PrismaPg({ connectionString, max: 1 }),
      });
      try {
        return await work(client);
      } finally {
        await client.$disconnect();
      }
    },
  };
}
