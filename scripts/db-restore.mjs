// Carga un backup (.dump de pg_dump) en una base de la Postgres local de Docker, para revisarlo o probar algo
// con los datos reales. Nunca escribe en otra base que no sea la local.
//
//   pnpm db:restore <archivo.dump> [nombre-de-la-base]
//
// La base (morum_restore si no se indica) se borra y se vuelve a crear. Los backups de cada noche se bajan
// desde Cloudflare: R2 → el bucket de backups → carpeta neon/.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

// Misma versión mayor que Neon: un pg_restore más viejo no lee los backups.
const IMAGE = 'postgres:18-alpine';
const LOCAL = {
  host: 'host.docker.internal',
  port: '5433',
  user: 'morum',
  password: 'morum',
};

const [file, database = 'morum_restore'] = process.argv.slice(2);
if (!file || !existsSync(file)) {
  console.error('Uso: pnpm db:restore <archivo.dump> [nombre-de-la-base]');
  process.exit(1);
}
if (!/^[a-z][a-z0-9_]*$/.test(database))
  throw new Error(
    'El nombre de la base solo puede tener minúsculas, números y _',
  );
if (['morum_stock', 'morum_stock_test', 'postgres'].includes(database)) {
  throw new Error(`No se pisa ${database}: elegí otro nombre`);
}

function docker(args, label) {
  const result = spawnSync('docker', args, { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`Falló: ${label}`);
}

const connection = ['-h', LOCAL.host, '-p', LOCAL.port, '-U', LOCAL.user];
const base = ['run', '--rm', '-e', `PGPASSWORD=${LOCAL.password}`];

docker(
  [
    ...base,
    IMAGE,
    'psql',
    ...connection,
    '-d',
    'postgres',
    '-c',
    `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`,
  ],
  'borrar la base',
);
docker(
  [
    ...base,
    IMAGE,
    'psql',
    ...connection,
    '-d',
    'postgres',
    '-c',
    `CREATE DATABASE ${database}`,
  ],
  'crear la base',
);
const path = resolve(file);
docker(
  [
    ...base,
    '-v',
    `${dirname(path)}:/backup:ro`,
    IMAGE,
    'pg_restore',
    ...connection,
    '-d',
    database,
    '--no-owner',
    '--no-privileges',
    `/backup/${basename(path)}`,
  ],
  'cargar el backup',
);
console.log(
  `Listo: postgresql://${LOCAL.user}:${LOCAL.password}@localhost:${LOCAL.port}/${database}`,
);
