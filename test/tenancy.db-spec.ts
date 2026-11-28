/**
 * P01 "done when": one school cannot read or change another school's data.
 *
 * Runs only against a throwaway Postgres in Docker (Testcontainers). It never touches Neon or
 * any real database. Passwords here are random per run and exist only inside the container.
 *
 * The setup mirrors production:
 *   - migration_owner: a non-superuser that owns the database objects (like neondb_owner).
 *     It applies the migration with `prisma migrate deploy`, as a person would.
 *   - app_api: the restricted role the API connects as (ARC-04).
 *   - postgres (superuser): seeds test rows only.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { perUseClientSource, sharedClientSource } from '../src/database/db-client-source.js';

const require = createRequire(import.meta.url);
const PRISMA_CLI = require.resolve('prisma/build/index.js');

const A = { school: randomUUID(), user: randomUUID(), membership: randomUUID() };
const B = { school: randomUUID(), user: randomUUID(), membership: randomUUID() };
// One person who works in both schools.
const BOTH = { user: randomUUID(), membershipA: randomUUID(), membershipB: randomUUID() };

let container: StartedPostgreSqlContainer;
let admin: pg.Client;
let prisma: PrismaClient;
let db: TenantDb;
let ownerUrl: string;
let apiUrl: string;

function urlFor(user: string, password: string): string {
  const url = new URL(container.getConnectionUri());
  url.username = user;
  url.password = password;
  return url.toString();
}

async function seed(): Promise<void> {
  await admin.query(
    `INSERT INTO app.school (id, name, slug) VALUES ($1, 'School A', 'school-a'), ($2, 'School B', 'school-b')`,
    [A.school, B.school],
  );
  await admin.query(
    `INSERT INTO app.app_user (id, full_name, email) VALUES
       ($1, 'User A', 'a@example.test'), ($2, 'User B', 'b@example.test'), ($3, 'User Both', 'both@example.test')`,
    [A.user, B.user, BOTH.user],
  );
  await admin.query(
    `INSERT INTO app.membership (id, school_id, user_id, status) VALUES
       ($1, $2, $3, 'active'), ($4, $5, $6, 'active'), ($7, $2, $8, 'active'), ($9, $5, $8, 'active')`,
    [A.membership, A.school, A.user, B.membership, B.school, B.user, BOTH.membershipA, BOTH.user, BOTH.membershipB],
  );
  await admin.query(
    `INSERT INTO app.membership_role (membership_id, school_id, role_key) VALUES
       ($1, $2, 'head_teacher'), ($3, $4, 'bursar'), ($5, $2, 'class_teacher'), ($6, $4, 'subject_teacher')`,
    [A.membership, A.school, B.membership, B.school, BOTH.membershipA, BOTH.membershipB],
  );
  await admin.query(
    `INSERT INTO app.audit_log (school_id, actor_user_id, action) VALUES ($1, $2, 'seed.a'), ($3, $4, 'seed.b')`,
    [A.school, A.user, B.school, B.user],
  );
}

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-alpine').start();
  admin = new pg.Client({ connectionString: container.getConnectionUri() });
  await admin.connect();

  const ownerPassword = randomBytes(24).toString('hex');
  const apiPassword = randomBytes(24).toString('hex');

  await admin.query(`CREATE ROLE migration_owner LOGIN CREATEROLE PASSWORD '${ownerPassword}'`);
  await admin.query(`GRANT CREATE ON DATABASE "${container.getDatabase()}" TO migration_owner`);
  // Prisma keeps its _prisma_migrations table in "public". Postgres 15+ no longer lets ordinary
  // roles create there, but Neon's owner role can, so grant the same here.
  await admin.query(`GRANT CREATE ON SCHEMA public TO migration_owner`);
  ownerUrl = urlFor('migration_owner', ownerPassword);

  // Apply the migration exactly as a person would: prisma migrate deploy over the owner connection.
  execFileSync(process.execPath, [PRISMA_CLI, 'migrate', 'deploy'], {
    env: { ...process.env, DIRECT_URL: ownerUrl },
    stdio: 'pipe',
  });

  // The step a person does once by hand: let app_api log in.
  await admin.query(`ALTER ROLE app_api WITH LOGIN PASSWORD '${apiPassword}'`);

  await seed();

  // One pooled connection, so every test reuses it, like a busy production pool.
  apiUrl = urlFor('app_api', apiPassword);
  prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: apiUrl, max: 1 }),
  });
  db = new TenantDb(sharedClientSource(prisma));
});

afterAll(async () => {
  await prisma?.$disconnect();
  await admin?.end();
  await container?.stop();
});

const asA = { userId: A.user, schoolId: A.school };

describe('restricted role app_api (ARC-04)', () => {
  it('cannot bypass row-level security and is not a superuser', async () => {
    const { rows } = await admin.query(
      `SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = 'app_api'`,
    );
    expect(rows).toEqual([
      { rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false },
    ]);
  });

  it('owns no tables', async () => {
    const { rows } = await admin.query(`SELECT count(*)::int AS n FROM pg_tables WHERE tableowner = 'app_api'`);
    expect(rows[0].n).toBe(0);
  });

  it('has row-level security enabled and forced on every app table', async () => {
    const { rows } = await admin.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE relnamespace = 'app'::regnamespace AND relkind = 'r' AND relname <> '_prisma_migrations'
       ORDER BY relname`,
    );
    expect(rows.map((r) => r.relname)).toEqual([
      'app_user', 'audit_log', 'membership', 'membership_role', 'role', 'school',
    ]);
    for (const row of rows) {
      expect(row).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
    }
  });

  it('keeps the table owner under RLS too (FORCE)', async () => {
    const owner = new pg.Client({ connectionString: ownerUrl });
    await owner.connect();
    try {
      const { rows } = await owner.query(`SELECT count(*)::int AS n FROM app.school`);
      expect(rows[0].n).toBe(0);
    } finally {
      await owner.end();
    }
  });
});

describe('no context set', () => {
  it('sees no tenant rows at all', async () => {
    expect(await prisma.school.count()).toBe(0);
    expect(await prisma.appUser.count()).toBe(0);
    expect(await prisma.membership.count()).toBe(0);
    expect(await prisma.membershipRole.count()).toBe(0);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it('can still read the role catalogue', async () => {
    expect(await prisma.role.count()).toBe(11);
  });

  it('does not inherit a context left by an earlier transaction on the same connection', async () => {
    await db.run(asA, async (tx) => {
      expect(await tx.school.count()).toBe(1);
    });
    expect(await prisma.school.count()).toBe(0);
    expect(await prisma.membership.count()).toBe(0);
  });
});

describe('school A cannot read school B', () => {
  it('lists only its own school, memberships, role grants and audit entries', async () => {
    await db.run(asA, async (tx) => {
      const schools = await tx.school.findMany();
      const memberships = await tx.membership.findMany();
      const grants = await tx.membershipRole.findMany();
      const audit = await tx.auditLog.findMany();

      expect(schools.map((s) => s.id)).toEqual([A.school]);
      expect(new Set(memberships.map((m) => m.schoolId))).toEqual(new Set([A.school]));
      expect(new Set(grants.map((g) => g.schoolId))).toEqual(new Set([A.school]));
      expect(audit.map((e) => e.action)).toEqual(['seed.a']);
    });
  });

  it('sees only people who belong to school A', async () => {
    await db.run(asA, async (tx) => {
      const people = await tx.appUser.findMany({ orderBy: { fullName: 'asc' } });
      expect(people.map((p) => p.id)).toEqual([A.user, BOTH.user]);
    });
  });

  it('gets nothing when asking for school B rows by id', async () => {
    await db.run(asA, async (tx) => {
      expect(await tx.school.findUnique({ where: { id: B.school } })).toBeNull();
      expect(await tx.membership.findUnique({ where: { id: B.membership } })).toBeNull();
      expect(await tx.appUser.findUnique({ where: { id: B.user } })).toBeNull();
    });
  });
});

describe('school A cannot change school B', () => {
  it('updates nothing in school B', async () => {
    await db.run(asA, async (tx) => {
      expect((await tx.school.updateMany({ where: { id: B.school }, data: { name: 'Taken' } })).count).toBe(0);
      expect(
        (await tx.membership.updateMany({ where: { schoolId: B.school }, data: { status: 'suspended' } })).count,
      ).toBe(0);
    });
    const { rows } = await admin.query(`SELECT name FROM app.school WHERE id = $1`, [B.school]);
    expect(rows[0].name).toBe('School B');
  });

  it('deletes nothing in school B', async () => {
    await db.run(asA, async (tx) => {
      expect((await tx.membershipRole.deleteMany({ where: { schoolId: B.school } })).count).toBe(0);
    });
    const { rows } = await admin.query(
      `SELECT count(*)::int AS n FROM app.membership_role WHERE school_id = $1`,
      [B.school],
    );
    expect(rows[0].n).toBe(2);
  });

  it('cannot insert a membership into school B', async () => {
    await expect(
      db.run(asA, (tx) => tx.membership.create({ data: { schoolId: B.school, userId: A.user } })),
    ).rejects.toThrow();
  });

  it('cannot grant a role in school B', async () => {
    await expect(
      db.run(asA, (tx) =>
        tx.membershipRole.create({
          data: { membershipId: B.membership, schoolId: B.school, roleKey: 'proprietor' },
        }),
      ),
    ).rejects.toThrow();
  });

  it('cannot grant a school A role on a school B membership', async () => {
    await expect(
      db.run(asA, (tx) =>
        tx.membershipRole.create({
          data: { membershipId: B.membership, schoolId: A.school, roleKey: 'proprietor' },
        }),
      ),
    ).rejects.toThrow();
  });

  it('cannot write audit entries for school B', async () => {
    await expect(
      db.run(asA, (tx) => tx.auditLog.create({ data: { schoolId: B.school, action: 'forged' } })),
    ).rejects.toThrow();
  });

  it('cannot create another school while working in school A', async () => {
    await expect(
      db.run(asA, (tx) => tx.school.create({ data: { name: 'Other', slug: `other-${randomUUID()}` } })),
    ).rejects.toThrow();
  });

  it('cannot move its own membership into school B', async () => {
    await expect(
      db.run(asA, (tx) =>
        tx.membership.update({ where: { id: A.membership }, data: { schoolId: B.school } }),
      ),
    ).rejects.toThrow(/permission denied/i);
  });

  it("cannot change another person's profile, even inside its own school", async () => {
    await db.run(asA, async (tx) => {
      const result = await tx.appUser.updateMany({ where: { id: BOTH.user }, data: { fullName: 'Changed' } });
      expect(result.count).toBe(0);
    });
  });
});

describe('columns the API may never set', () => {
  it('cannot change a school status (billing state, SAA-05)', async () => {
    await expect(
      db.run(asA, (tx) => tx.school.update({ where: { id: A.school }, data: { status: 'active' } })),
    ).rejects.toThrow(/permission denied/i);
  });

  it('cannot create a school that is already active', async () => {
    const newSchool = randomUUID();
    await expect(
      db.run({ userId: A.user, schoolId: newSchool }, (tx) =>
        tx.school.create({ data: { id: newSchool, name: 'Skip trial', slug: `skip-${newSchool}`, status: 'active' } }),
      ),
    ).rejects.toThrow();
  });

  it('cannot change a sign-in identity', async () => {
    await expect(
      db.run(asA, (tx) => tx.appUser.update({ where: { id: A.user }, data: { authSubject: 'hijack' } })),
    ).rejects.toThrow(/permission denied/i);
  });
});

describe('own work inside school A still works', () => {
  it('can rename its own school', async () => {
    await db.run(asA, async (tx) => {
      const school = await tx.school.update({ where: { id: A.school }, data: { name: 'School A (renamed)' } });
      expect(school.name).toBe('School A (renamed)');
    });
  });

  it('can grant and remove roles in school A', async () => {
    await db.run(asA, async (tx) => {
      await tx.membershipRole.create({
        data: { membershipId: A.membership, schoolId: A.school, roleKey: 'bursar' },
      });
      const removed = await tx.membershipRole.deleteMany({
        where: { membershipId: A.membership, roleKey: 'bursar' },
      });
      expect(removed.count).toBe(1);
    });
  });

  it('can sign up a new school by working in its new id', async () => {
    const newSchool = randomUUID();
    await db.run({ userId: A.user, schoolId: newSchool }, async (tx) => {
      const school = await tx.school.create({ data: { id: newSchool, name: 'New', slug: `new-${newSchool}` } });
      expect(school.status).toBe('trial');
    });
  });
});

describe('a person in two schools', () => {
  it('sees both of their memberships and schools when no school is chosen', async () => {
    await db.run({ userId: BOTH.user }, async (tx) => {
      const memberships = await tx.membership.findMany();
      const schools = await tx.school.findMany();
      const grants = await tx.membershipRole.findMany();
      expect(new Set(memberships.map((m) => m.schoolId))).toEqual(new Set([A.school, B.school]));
      expect(new Set(schools.map((s) => s.id))).toEqual(new Set([A.school, B.school]));
      expect(grants.map((g) => g.roleKey).sort()).toEqual(['class_teacher', 'subject_teacher']);
    });
  });

  it("does not see other people's memberships in school B while working in school A", async () => {
    await db.run({ userId: BOTH.user, schoolId: A.school }, async (tx) => {
      const others = await tx.membership.findMany({ where: { schoolId: B.school } });
      expect(others.map((m) => m.userId)).toEqual([BOTH.user]);
    });
  });
});

describe('per-use clients (the Cloudflare Workers path)', () => {
  let workerDb: TenantDb;

  beforeAll(() => {
    workerDb = new TenantDb(perUseClientSource(apiUrl));
  });

  it('answers the readiness probe repeatedly', async () => {
    for (let i = 0; i < 3; i++) {
      await expect(workerDb.ping()).resolves.toBeUndefined();
    }
  });

  it('keeps the same isolation: school A sees only school A', async () => {
    await workerDb.run(asA, async (tx) => {
      const schools = await tx.school.findMany();
      expect(schools.map((s) => s.id)).toEqual([A.school]);
      expect(await tx.membership.findUnique({ where: { id: B.membership } })).toBeNull();
    });
  });

  it('still blocks writes into school B', async () => {
    await expect(
      workerDb.run(asA, (tx) => tx.membership.create({ data: { schoolId: B.school, userId: A.user } })),
    ).rejects.toThrow();
  });
});

describe('audit log is append-only', () => {
  it('lets the API add entries for the current school', async () => {
    await db.run(asA, async (tx) => {
      const entry = await tx.auditLog.create({
        data: { schoolId: A.school, actorUserId: A.user, action: 'test.write' },
      });
      expect(entry.schoolId).toBe(A.school);
    });
  });

  it('lets the API add platform entries with no school', async () => {
    await db.run({ userId: A.user }, async (tx) => {
      const { count } = await tx.auditLog.createMany({ data: [{ action: 'platform.sign_in_failed' }] });
      expect(count).toBe(1);
    });
  });

  it('does not let the API update or delete entries', async () => {
    await expect(
      db.run(asA, (tx) => tx.auditLog.updateMany({ data: { action: 'edited' } })),
    ).rejects.toThrow(/permission denied/i);
    await expect(db.run(asA, (tx) => tx.auditLog.deleteMany())).rejects.toThrow(/permission denied/i);
  });

  it('blocks updates, deletes and truncation even for a superuser', async () => {
    await expect(admin.query(`UPDATE app.audit_log SET action = 'edited'`)).rejects.toThrow(/append-only/);
    await expect(admin.query(`DELETE FROM app.audit_log`)).rejects.toThrow(/append-only/);
    await expect(admin.query(`TRUNCATE app.audit_log`)).rejects.toThrow(/append-only/);
  });
});
