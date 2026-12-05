// Sets the login password of the restricted app_api role (ARC-04) on the database in DIRECT_URL
// (the owner connection in backend/.env). Run by a person, once per database.
//
// Usage (PowerShell, from backend/), with the generated password on the clipboard:
//   Get-Clipboard | node scripts/set-app-api-password.mjs
//
// The password is read from stdin and never printed or logged.
import 'dotenv/config';
import pg from 'pg';

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const password = Buffer.concat(chunks).toString('utf8').trim();

if (!/^[0-9a-f]{48}$/.test(password)) {
  console.error(
    'Expected the 48-character password from the clipboard. Generate it again, then rerun.',
  );
  process.exit(1);
}

const url = process.env['DIRECT_URL'];
if (!url) {
  console.error('DIRECT_URL is not set in backend/.env.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  // ALTER ROLE cannot take a bind parameter, so quote the value with Postgres itself.
  const { rows } = await client.query('SELECT quote_literal($1) AS literal', [password]);
  await client.query(`ALTER ROLE app_api WITH LOGIN PASSWORD ${rows[0].literal}`);
  console.log(`app_api can now log in on ${new URL(url).hostname}.`);
} finally {
  await client.end();
}
