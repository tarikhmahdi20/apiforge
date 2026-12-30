// Creates the database named in DATABASE_URL if it does not exist. Never drops or alters anything.
import fs from 'fs';
import pg from 'pg';

if (!process.env.DATABASE_URL && fs.existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env and fill in your PostgreSQL password.');
  process.exit(1);
}
const url = new URL(process.env.DATABASE_URL);
const name = decodeURIComponent(url.pathname.slice(1));
url.pathname = '/postgres';
url.search = '';
const client = new pg.Client({ connectionString: url.toString() });
try {
  await client.connect();
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (rowCount) console.log(`Database "${name}" already exists.`);
  else {
    await client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`);
    console.log(`Database "${name}" created.`);
  }
} catch (err) {
  console.error(`Could not connect to PostgreSQL: ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
