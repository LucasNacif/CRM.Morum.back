// Sube un backup de la base a un bucket privado de R2 y borra los que pasaron los días a conservar.
// Lo usa la tarea de GitHub `.github/workflows/backup.yml`: el `pg_dump` se hace antes, en la misma tarea.
//
//   node scripts/backup-upload.mjs <archivo.dump>
//
// Variables: R2_ACCOUNT_ID (o R2_ENDPOINT para probar con S3Mock), R2_BACKUP_ACCESS_KEY_ID,
// R2_BACKUP_SECRET_ACCESS_KEY, R2_BACKUP_BUCKET y BACKUP_KEEP_DAYS (30 si no se indica).
//
// El bucket tiene que ser otro que el de las fotos: el de las fotos es público.
import { readFile } from 'node:fs/promises';
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

const PREFIX = 'neon/';

function env(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Falta la variable ${name}`);
  return value;
}

const file = process.argv[2];
if (!file)
  throw new Error('Uso: node scripts/backup-upload.mjs <archivo.dump>');

const endpoint =
  process.env.R2_ENDPOINT?.trim() ||
  `https://${env('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`;
const bucket = env('R2_BACKUP_BUCKET');
const keepDays = Number(process.env.BACKUP_KEEP_DAYS || 30);
if (!Number.isInteger(keepDays) || keepDays < 1)
  throw new Error('BACKUP_KEEP_DAYS tiene que ser un número de días');

const s3 = new S3Client({
  region: 'auto',
  endpoint,
  forcePathStyle: true,
  credentials: {
    accessKeyId: env('R2_BACKUP_ACCESS_KEY_ID'),
    secretAccessKey: env('R2_BACKUP_SECRET_ACCESS_KEY'),
  },
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});

const body = await readFile(file);
// Con la hora en el nombre, correrla a mano el mismo día no pisa el backup de la noche.
const key = `${PREFIX}${new Date().toISOString().slice(0, 16).replace(':', '-')}.dump`;
await s3.send(
  new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: body,
    ContentType: 'application/octet-stream',
  }),
);
console.log(`Subido ${key} (${(body.length / 1024).toFixed(0)} KB)`);

const existing = [];
let token;
do {
  const page = await s3.send(
    new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: PREFIX,
      ContinuationToken: token,
    }),
  );
  existing.push(...(page.Contents ?? []));
  token = page.IsTruncated ? page.NextContinuationToken : undefined;
} while (token);

const limit = Date.now() - keepDays * 86_400_000;
const old = existing.filter(
  (item) =>
    item.Key !== key &&
    item.LastModified &&
    item.LastModified.getTime() < limit,
);
if (old.length) {
  await s3.send(
    new DeleteObjectsCommand({
      Bucket: bucket,
      Delete: { Objects: old.map((item) => ({ Key: item.Key })) },
    }),
  );
}
console.log(
  `Backups guardados: ${existing.length - old.length} (se borraron ${old.length} de más de ${keepDays} días)`,
);
