# School SaaS Backend

The NestJS 12 API for school-saas. This repo is the `backend/` submodule of
[school-saas-ALL](https://github.com/Ahorsode/school-saas-ALL). The ALL repo holds the
requirements, the build plan, AGENTS.md (the architecture rules ARC-01 to ARC-09) and the full setup guide.

```powershell
npm ci
Copy-Item .env.example .env
npm run start:dev   # http://localhost:3000/health
```

Checks: `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e`, `npm run build`.
Prisma is pinned to exactly 7.10.1 (ARC-09). Migrations are run by a person, never by an agent.
