import { sharedClientSource } from './db-client-source.js';
import { TenantDb } from './tenant-db.service.js';
import { InvalidTenantContextError } from './tenant-context.js';

const SCHOOL = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';

interface RawCall {
  sql: string;
  values: unknown[];
}

function fakePrisma() {
  const calls: string[] = [];
  const raw: RawCall[] = [];
  const tx = {
    $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push('set_config');
      raw.push({ sql: strings.join('?'), values });
      return Promise.resolve(1);
    },
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => {
      calls.push('begin');
      const result = await fn(tx);
      calls.push('commit');
      return result;
    }),
  };
  return { prisma, calls, raw };
}

describe('TenantDb', () => {
  it('sets the user and school inside the transaction before the work runs', async () => {
    const { prisma, calls, raw } = fakePrisma();
    const db = new TenantDb(sharedClientSource(prisma as never));

    const result = await db.run({ userId: USER, schoolId: SCHOOL }, () => {
      calls.push('work');
      return Promise.resolve('done');
    });

    expect(result).toBe('done');
    expect(calls).toEqual(['begin', 'set_config', 'work', 'commit']);
    expect(raw[0]?.sql).toContain("set_config('app.user_id', ?, true)");
    expect(raw[0]?.sql).toContain("set_config('app.school_id', ?, true)");
    expect(raw[0]?.values).toEqual([USER, SCHOOL]);
  });

  it('passes values as parameters, never inside the SQL text', async () => {
    const { prisma, raw } = fakePrisma();
    const db = new TenantDb(sharedClientSource(prisma as never));

    await db.run({ userId: USER, schoolId: SCHOOL }, () => Promise.resolve());

    expect(raw[0]?.sql).not.toContain(USER);
    expect(raw[0]?.sql).not.toContain(SCHOOL);
  });

  it('clears the school when none is given', async () => {
    const { prisma, raw } = fakePrisma();
    const db = new TenantDb(sharedClientSource(prisma as never));

    await db.run({ userId: USER }, () => Promise.resolve());

    expect(raw[0]?.values).toEqual([USER, '']);
  });

  it.each([
    [{ userId: 'not-a-uuid', schoolId: SCHOOL }, 'userId'],
    [{ userId: USER, schoolId: "x'; DROP TABLE app.school; --" }, 'schoolId'],
    [{ userId: '', schoolId: SCHOOL }, 'userId'],
  ])('rejects an invalid context without opening a transaction (%o)', async (ctx, field) => {
    const { prisma } = fakePrisma();
    const db = new TenantDb(sharedClientSource(prisma as never));

    expect(() => db.run(ctx, () => Promise.resolve())).toThrow(
      new InvalidTenantContextError(field as 'userId' | 'schoolId'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
