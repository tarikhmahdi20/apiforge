// Manages the people who may use a shared APIForge server. Works with APIFORGE_USERS=on.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { PrismaClient } from '@prisma/client';

const ROLES = ['ADMIN', 'TESTER', 'VIEWER'];
const HELP = `Usage:
  npm run users -- list
  npm run users -- add <name> <admin|tester|viewer>    Creates a user and prints the token once
  npm run users -- role <name> <admin|tester|viewer>   Changes a role
  npm run users -- token <name>                        Replaces a lost token; the old one stops working
  npm run users -- disable <name>                      Blocks a user; "token" lets them back in`;

if (!process.env.DATABASE_URL && fs.existsSync('.env')) process.loadEnvFile('.env');
const prisma = new PrismaClient();
const [command, name, roleArg] = process.argv.slice(2);
const fail = (message) => {
  throw Object.assign(new Error(message), { expected: true });
};
const role = () => (ROLES.includes(roleArg?.toUpperCase()) ? roleArg.toUpperCase() : fail(`The role must be one of: ${ROLES.join(', ').toLowerCase()}`));
const find = async () => {
  const users = await prisma.user.findMany({ where: { name: name ?? '' } });
  return users.length === 1 ? users[0] : fail(users.length ? `Several users are named "${name}"` : `No user named "${name ?? ''}"`);
};
/** Only the hash is stored. The token has 256 random bits, so a plain SHA-256 cannot be guessed back. */
const newToken = () => {
  const token = `afu_${randomBytes(32).toString('base64url')}`;
  return { token, tokenHash: createHash('sha256').update(token).digest('hex') };
};
const show = (who, token) => console.log(`Token for ${who} (shown only now):\n\n  ${token}\n\nIn the browser: any user name, with the token as password. For the CLI: APIFORGE_ACCESS_TOKEN.`);

try {
  if (command === 'list') {
    for (const u of await prisma.user.findMany({ orderBy: { name: 'asc' } })) console.log(`${u.name.padEnd(28)} ${u.role.padEnd(8)} ${u.disabledAt ? 'disabled' : u.tokenHash ? 'active' : 'no token'}`);
  } else if (command === 'add') {
    if (!name?.trim()) fail(HELP);
    const chosen = role();
    if (await prisma.user.count({ where: { name } })) fail(`"${name}" already exists`);
    const { token, tokenHash } = newToken();
    await prisma.user.create({ data: { name, role: chosen, tokenHash } });
    show(name, token);
  } else if (command === 'role') {
    const next = role();
    await prisma.user.update({ where: { id: (await find()).id }, data: { role: next } });
    console.log(`${name} is now ${next.toLowerCase()}.`);
  } else if (command === 'token') {
    const { token, tokenHash } = newToken();
    await prisma.user.update({ where: { id: (await find()).id }, data: { tokenHash, disabledAt: null } });
    show(name, token);
  } else if (command === 'disable') {
    await prisma.user.update({ where: { id: (await find()).id }, data: { disabledAt: new Date() } });
    console.log(`${name} can no longer sign in.`);
  } else console.log(HELP);
  if (['add', 'token'].includes(command) && process.env.APIFORGE_USERS !== 'on') console.log('\nTokens are checked only when APIFORGE_USERS=on is set in .env.');
} catch (err) {
  console.error(err.expected ? err.message : err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
