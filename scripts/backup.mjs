// npm run db:backup                         Writes .apiforge/backups/<database>-<time>.dump
// npm run db:restore -- <file> --confirm <database>   Replaces the database content, after a new backup
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [mode, file, flag, confirmed] = process.argv.slice(2);
if (!process.env.DATABASE_URL && fs.existsSync('.env')) process.loadEnvFile('.env');

const die = (message) => {
  console.error(message);
  process.exit(1);
};
if (!process.env.DATABASE_URL) die('DATABASE_URL is not set.');
const url = new URL(process.env.DATABASE_URL);
const database = decodeURIComponent(url.pathname.slice(1));
const schema = url.searchParams.get('schema') || 'public';
if (!/^\w+$/.test(schema)) die(`Unsupported schema name: ${schema}`);
// The password goes through the environment, because command lines are visible to other programs.
const env = { ...process.env, PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: database };

/** PGBIN, then PATH, then the newest installation in the usual Windows folder. */
function tool(name) {
  const installed = 'C:/Program Files/PostgreSQL';
  const folders = process.platform === 'win32' && fs.existsSync(installed) ? fs.readdirSync(installed).sort((a, b) => Number(b) - Number(a)).map((v) => `${installed}/${v}/bin/`) : [];
  for (const dir of [process.env.PGBIN && `${process.env.PGBIN}/`, '', ...folders]) {
    if (dir !== undefined && spawnSync(`${dir}${name}`, ['--version'], { stdio: 'ignore' }).status === 0) return `${dir}${name}`;
  }
  return die(`${name} was not found. Install the PostgreSQL client tools or set PGBIN to their folder.`);
}

function backup() {
  const dir = path.join('.apiforge', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${database}-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);
  const { status } = spawnSync(tool('pg_dump'), ['--format=custom', '--no-owner', `--file=${target}`], { env, stdio: 'inherit' });
  if (status !== 0) {
    fs.rmSync(target, { force: true });
    die('The backup failed.');
  }
  console.log(`Backup written to ${target}`);
}

async function restore() {
  if (!file || !fs.existsSync(file)) die('Usage: npm run db:restore -- <backup file> --confirm <database name>');
  if (flag !== '--confirm' || confirmed !== database) die(`This replaces everything in "${database}" at ${url.host}. To go ahead, add: --confirm ${database}`);
  const pgRestore = tool('pg_restore');
  const psql = tool('psql');
  const contents = spawnSync(pgRestore, ['--list', file], { encoding: 'utf8' });
  if (contents.status !== 0) die(`${file} is not a readable backup.`);
  if (!/ TABLE .*_prisma_migrations /.test(contents.stdout)) die(`${file} is not an APIForge backup.`);
  console.log('Saving the current content first.');
  backup();

  // Everything runs in one transaction: if any statement fails, the database stays as it was.
  const load = spawn(psql, ['--quiet', '--single-transaction', '--set=ON_ERROR_STOP=1', '--output', process.platform === 'win32' ? 'NUL' : '/dev/null'], { env, stdio: ['pipe', 'inherit', 'inherit'] });
  load.stdin.on('error', () => {}); // psql stops reading after an error; its exit code reports that
  const loaded = new Promise((resolve) => load.on('close', resolve));
  load.stdin.write(`SET lock_timeout = '10s';\nSET client_min_messages = warning;\nDROP SCHEMA IF EXISTS "${schema}" CASCADE;\n${new RegExp(` SCHEMA - ${schema} `).test(contents.stdout) ? '' : `CREATE SCHEMA "${schema}";\n`}`);
  const read = spawn(pgRestore, ['--no-owner', '--no-privileges', '--file=-', file], { stdio: ['ignore', 'pipe', 'inherit'] });
  read.stdout.pipe(load.stdin, { end: false });
  const readStatus = await new Promise((resolve) => read.on('close', resolve));
  // Cutting the connection before the end makes the server roll everything back.
  if (readStatus !== 0) load.kill();
  else load.stdin.end();
  if ((await loaded) !== 0) die('The restore failed and nothing was changed. Stop APIForge if it is still running, then try again.');
  console.log(`"${database}" now holds the content of ${file}.\nRun "npm run db:deploy" to apply newer migrations. Stored secrets need the master key that was in use when the backup was made.`);
}

if (mode === 'backup') backup();
else if (mode === 'restore') await restore();
else die('Usage: node scripts/backup.mjs backup | restore <file> --confirm <database name>');
