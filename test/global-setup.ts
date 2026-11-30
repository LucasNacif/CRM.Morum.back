import { execSync } from 'node:child_process';
import pg from 'pg';

/** Crea la base de test si falta y le aplica las migraciones. */
export default async function setup() {
  const url = new URL(process.env.DATABASE_URL!);
  const name = url.pathname.slice(1);
  if (!name.endsWith('_test')) throw new Error(`La base de los e2e tiene que terminar en _test: ${name}`);

  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (exists.rowCount === 0) await client.query(`CREATE DATABASE "${name}"`);
  await client.end();

  execSync('pnpm exec prisma migrate deploy', { stdio: 'inherit', env: process.env });
}
