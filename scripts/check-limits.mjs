// Revisa cuánto se usó de los planes gratis de Neon (base de datos) y Cloudflare (Workers y R2). Si algo pasa del
// umbral, termina con error: la tarea de GitHub falla y llega el aviso por mail, igual que con los backups.
// Solo lee números: no cambia nada en ningún servicio.
//
//   node scripts/check-limits.mjs
//
// Variables: NEON_API_KEY, CLOUDFLARE_API_TOKEN (permiso "Account Analytics: Read"), CLOUDFLARE_ACCOUNT_ID y
// LIMITS_ALERT_PERCENT (70 si no se indica). Render no está: avisa solo por mail cuando se acerca al límite.
import { appendFileSync } from 'node:fs';

// Límites del plan gratis (diciembre de 2026). Si cambia el plan, se actualizan acá.
const GB = 1024 ** 3;
const LIMITS = {
  neonStorage: 1 * GB, // por proyecto
  neonComputeHours: 100, // CU-horas por proyecto y por mes
  neonTransfer: 5 * GB, // transferencia pública por proyecto y por mes
  workersRequestsPerDay: 100_000,
  r2Storage: 10 * GB,
  r2ClassA: 1_000_000, // por mes
  r2ClassB: 10_000_000, // por mes
};

function env(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Falta la variable ${name}`);
  return value;
}
const alertPercent = Number(process.env.LIMITS_ALERT_PERCENT || 70);

async function getJson(url, init) {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`${url}: ${response.status} ${await response.text()}`);
  return response.json();
}

const rows = [];
const add = (service, item, used, limit, format) => rows.push({ service, item, used, limit, format });

// --- Neon --------------------------------------------------------------------------------------------
async function neon() {
  const headers = { Authorization: `Bearer ${env('NEON_API_KEY')}`, Accept: 'application/json' };
  const api = 'https://console.neon.tech/api/v2';
  const { organizations } = await getJson(`${api}/users/me/organizations`, { headers });
  for (const org of organizations) {
    const { projects } = await getJson(`${api}/projects?org_id=${org.id}`, { headers });
    for (const { id, name } of projects) {
      const { project } = await getJson(`${api}/projects/${id}`, { headers });
      const { branches } = await getJson(`${api}/projects/${id}/branches`, { headers });
      // El límite de espacio es por proyecto: la suma de sus ramas.
      const storage = branches.reduce((sum, branch) => sum + (branch.logical_size ?? 0), 0);
      add('Neon', `${name} · espacio`, storage, LIMITS.neonStorage, 'bytes');
      // compute_time_seconds ya viene multiplicado por el tamaño de la máquina: son CU-segundos.
      add('Neon', `${name} · cómputo del mes`, (project.compute_time_seconds ?? 0) / 3600, LIMITS.neonComputeHours, 'hours');
      add('Neon', `${name} · transferencia del mes`, project.data_transfer_bytes ?? 0, LIMITS.neonTransfer, 'bytes');
    }
  }
}

// --- Cloudflare ----------------------------------------------------------------------------------------
// Las operaciones de R2 se cobran en dos clases. Borrar es gratis; leer (Get/Head) es clase B; el resto, clase A.
const r2Class = (action) => (/^(Delete|Abort)/.test(action) ? null : /^(Get|Head|UsageSummary)/.test(action) ? 'B' : 'A');

async function cloudflare() {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  const query = `query($account: String!, $day: Date!, $from: Time!, $to: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      workers: workersInvocationsAdaptive(limit: 1000, filter: { date: $day }) { sum { requests } }
      storage: r2StorageAdaptiveGroups(limit: 100, filter: { datetime_geq: $from, datetime_leq: $to }) {
        max { payloadSize metadataSize } dimensions { bucketName }
      }
      operations: r2OperationsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $from, datetime_leq: $to }) {
        sum { requests } dimensions { actionType }
      }
    } } }`;
  const { data, errors } = await getJson('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('CLOUDFLARE_API_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      variables: { account: env('CLOUDFLARE_ACCOUNT_ID'), day: yesterday, from: monthStart.toISOString(), to: now.toISOString() },
    }),
  });
  if (errors?.length) throw new Error(`Cloudflare: ${errors.map((error) => error.message).join('; ')}`);
  const [account] = data.viewer.accounts;

  // El front son archivos estáticos: esos pedidos son gratis y no cuentan. Solo cuentan los que ejecutan código.
  const requests = account.workers.reduce((sum, row) => sum + row.sum.requests, 0);
  add('Cloudflare', `Workers · pedidos de ayer (${yesterday})`, requests, LIMITS.workersRequestsPerDay, 'count');

  // El límite de 10 GB es de la cuenta: suma todos los buckets (fotos y backups).
  const storage = account.storage.reduce((sum, row) => sum + row.max.payloadSize + row.max.metadataSize, 0);
  add('Cloudflare', 'R2 · espacio (fotos + backups)', storage, LIMITS.r2Storage, 'bytes');
  const ops = { A: 0, B: 0 };
  for (const row of account.operations) {
    const type = r2Class(row.dimensions.actionType);
    if (type) ops[type] += row.sum.requests;
  }
  add('Cloudflare', 'R2 · operaciones clase A del mes', ops.A, LIMITS.r2ClassA, 'count');
  add('Cloudflare', 'R2 · operaciones clase B del mes', ops.B, LIMITS.r2ClassB, 'count');
}

// --- Informe -------------------------------------------------------------------------------------------
function show(value, format) {
  if (format === 'bytes') {
    if (value >= GB) return `${(value / GB).toFixed(2)} GB`;
    return `${(value / 1024 ** 2).toFixed(1)} MB`;
  }
  if (format === 'hours') return `${value.toFixed(1)} h`;
  return Math.round(value).toLocaleString('es-AR');
}

const failures = [];
for (const [label, check] of [['Neon', neon], ['Cloudflare', cloudflare]]) {
  try {
    await check();
  } catch (error) {
    failures.push(`${label}: no se pudo consultar (${error.message})`);
  }
}

const lines = rows.map((row) => {
  const percent = (row.used / row.limit) * 100;
  const alert = percent >= alertPercent;
  return { ...row, percent, alert, text: `${alert ? '⚠️' : '✅'} ${row.service} · ${row.item}: ${show(row.used, row.format)} de ${show(row.limit, row.format)} (${percent.toFixed(1)} %)` };
});
console.log(lines.map((line) => line.text).join('\n'));
failures.forEach((failure) => console.log(`❌ ${failure}`));

// En GitHub, el resumen queda en la página de la tarea.
if (process.env.GITHUB_STEP_SUMMARY) {
  const table = [
    `## Uso de los planes gratis (aviso desde el ${alertPercent} %)`,
    '',
    '| | Servicio | Qué | Usado | Límite | % |',
    '| --- | --- | --- | --- | --- | --- |',
    ...lines.map((l) => `| ${l.alert ? '⚠️' : '✅'} | ${l.service} | ${l.item} | ${show(l.used, l.format)} | ${show(l.limit, l.format)} | ${l.percent.toFixed(1)} % |`),
    ...failures.map((failure) => `\n❌ ${failure}`),
  ];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table.join('\n')}\n`);
}

const alerts = lines.filter((line) => line.alert);
if (alerts.length || failures.length) {
  console.error(`\nRevisar: ${[...alerts.map((line) => line.item), ...failures].join(' · ')}`);
  process.exit(1);
}
