// Reorganiza los productos de un negocio según un plan (un .json armado desde el Excel de reestructura):
// crea categorías y subcategorías, mueve y renombra productos, desactiva los que ya no se traen y unifica
// colores y talles escritos de distintas formas.
//
//   DATABASE_URL=... node scripts/reestructurar-productos.mjs <plan.json>             # simula y no guarda nada
//   DATABASE_URL=... node scripts/reestructurar-productos.mjs <plan.json> --aplicar   # guarda
//
// Los códigos de barras no se tocan: cada etiqueta pegada sigue apuntando a la misma prenda, aunque cambie
// el nombre del producto o el color.
//
// Todo corre en una sola transacción: si algo no cierra, no se guarda nada. No borra ventas, compras, stock,
// variantes ni productos: al final compara esos totales con los de antes y, si cambió alguno, deshace todo.
// Lo único que borra son categorías viejas que quedan vacías y colores de la lista que ya nadie usa.
//
// Formato del plan:
//   { "business": "Morum",
//     "categories": [{ "name": "Bodys", "subcategories": ["Manga larga"] }],
//     "products": [{ "id": "...", "currentName": "...", "name": "...", "category": "Bodys",
//                    "subcategory": "Manga larga", "deactivate": false }],
//     "colors": { "NEGRO": "Negro" },   // color actual → como queda
//     "sizes": { "Unico": "Único" } }
import { readFileSync } from 'node:fs';
import pg from 'pg';

const [file, flag] = process.argv.slice(2);
if (!file) throw new Error('Uso: node scripts/reestructurar-productos.mjs <plan.json> [--aplicar]');
const apply = flag === '--aplicar';
const url = process.env.DATABASE_URL;
if (!url) throw new Error('Falta DATABASE_URL');
const plan = JSON.parse(readFileSync(file, 'utf8'));

const client = new pg.Client({ connectionString: url });
await client.connect();
const q = async (text, values) => (await client.query(text, values)).rows;
const lower = (value) => value.toLocaleLowerCase('es');

console.log(`Base: ${new URL(url).host}${new URL(url).pathname}  ·  ${apply ? 'SE GUARDA' : 'simulación (no se guarda)'}`);

/** Totales que no pueden cambiar: si cambian, algo se perdió. */
async function totals(businessId) {
  const [row] = await q(
    `SELECT
       (SELECT count(*) FROM "Product" WHERE "businessId" = $1)::int AS productos,
       (SELECT count(*) FROM "Variant" v JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = $1)::int AS variantes,
       (SELECT coalesce(sum(v.stock), 0) FROM "Variant" v JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = $1)::int AS stock,
       (SELECT count(*) FROM "StockMovement" m JOIN "Variant" v ON v.id = m."variantId" JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = $1)::int AS movimientos,
       (SELECT count(*) FROM "Sale" WHERE "businessId" = $1)::int AS ventas,
       (SELECT count(*) FROM "SaleItem" i JOIN "Sale" s ON s.id = i."saleId" WHERE s."businessId" = $1)::int AS prendas_vendidas,
       (SELECT count(*) FROM "Purchase" WHERE "businessId" = $1)::int AS compras,
       (SELECT count(*) FROM "ProductImage" i JOIN "Product" p ON p.id = i."productId" WHERE p."businessId" = $1)::int AS fotos,
       -- Huella de cada código de barras con su prenda (y la prenda con su producto): las etiquetas ya pegadas
       -- tienen que seguir apuntando a lo mismo. Si cambia un solo código, cambia la huella.
       (SELECT md5(coalesce(string_agg(v.id || ':' || v.barcode || ':' || v."productId", ',' ORDER BY v.id), ''))
          FROM "Variant" v JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = $1) AS codigos_de_barras`,
    [businessId],
  );
  return row;
}

await client.query('BEGIN');
try {
  const [business] = await q(`SELECT id, name FROM "Business" WHERE name = $1`, [plan.business]);
  if (!business) throw new Error(`No existe el negocio ${plan.business}`);
  const before = await totals(business.id);

  // --- Productos del plan: tienen que ser todos de este negocio --------------------------------------
  const products = await q(`SELECT id, name FROM "Product" WHERE "businessId" = $1`, [business.id]);
  const byId = new Map(products.map((p) => [p.id, p]));
  const missing = plan.products.filter((p) => !byId.has(p.id));
  if (missing.length) throw new Error(`Productos del plan que no están en ${business.name}: ${missing.map((p) => p.currentName).join(', ')}`);
  const outside = products.filter((p) => !plan.products.some((item) => item.id === p.id));
  if (outside.length) console.log(`Productos que no están en el plan (no se tocan): ${outside.map((p) => p.name).join(', ')}`);

  // --- Categorías y subcategorías ------------------------------------------------------------------
  const categories = await q(`SELECT id, name, "parentId" FROM "Category" WHERE "businessId" = $1`, [business.id]);
  const find = (name, parentId) => categories.find((c) => lower(c.name) === lower(name) && c.parentId === parentId);
  async function ensure(name, parentId) {
    const found = find(name, parentId);
    if (found) return found.id;
    const [created] = await q(
      `INSERT INTO "Category" (id, name, "businessId", "parentId") VALUES (gen_random_uuid()::text, $1, $2, $3) RETURNING id, name, "parentId"`,
      [name, business.id, parentId],
    );
    categories.push(created);
    console.log(`  + ${parentId ? `${categories.find((c) => c.id === parentId).name} › ` : ''}${name}`);
    return created.id;
  }
  console.log('Categorías nuevas:');
  const target = new Map();
  for (const category of plan.categories) {
    const id = await ensure(category.name, null);
    target.set(category.name, { id, subs: new Map() });
    for (const sub of category.subcategories) target.get(category.name).subs.set(sub, await ensure(sub, id));
  }

  // --- Productos -------------------------------------------------------------------------------------
  let moved = 0, renamed = 0, deactivated = 0;
  for (const item of plan.products) {
    let categoryId = null;
    if (item.category) {
      const category = target.get(item.category);
      if (!category) throw new Error(`${item.currentName}: la categoría ${item.category} no está en el plan`);
      categoryId = item.subcategory ? category.subs.get(item.subcategory) : category.id;
      if (!categoryId) throw new Error(`${item.currentName}: ${item.subcategory} no es subcategoría de ${item.category}`);
    }
    const [current] = await q(`SELECT name, "categoryId", "isActive" FROM "Product" WHERE id = $1`, [item.id]);
    const name = item.name.trim();
    const isActive = current.isActive && !item.deactivate;
    // Sin categoría en el plan se deja la que tenía (solo pasa con los que se desactivan).
    const nextCategory = item.category ? categoryId : current.categoryId;
    if (nextCategory !== current.categoryId) moved++;
    if (name !== current.name) renamed++;
    if (isActive !== current.isActive) deactivated++;
    await q(`UPDATE "Product" SET name = $2, "categoryId" = $3, "isActive" = $4, "updatedAt" = now() WHERE id = $1`, [
      item.id, name, nextCategory, isActive,
    ]);
  }
  console.log(`Productos: ${moved} cambian de categoría, ${renamed} cambian de nombre, ${deactivated} se desactivan`);

  // --- Colores y talles ------------------------------------------------------------------------------
  // Antes de unificar se revisa que ningún producto termine con dos variantes iguales (mismo talle y color).
  const colorOf = (color) => plan.colors[color] ?? color;
  const sizeOf = (size) => plan.sizes?.[size] ?? size;
  const variants = await q(
    `SELECT v.id, v.size, v.color, v."productId", p.name FROM "Variant" v JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = $1`,
    [business.id],
  );
  const seen = new Map();
  for (const v of variants) {
    const key = `${v.productId}|${sizeOf(v.size)}|${colorOf(v.color)}`;
    if (seen.has(key)) throw new Error(`${v.name} quedaría con dos variantes ${sizeOf(v.size)} ${colorOf(v.color)}: unificalas a mano primero`);
    seen.set(key, v);
  }
  let colorChanges = 0, sizeChanges = 0;
  for (const [from, to] of Object.entries(plan.colors)) {
    const updated = await client.query(
      `UPDATE "Variant" v SET color = $3, "updatedAt" = now() FROM "Product" p WHERE p.id = v."productId" AND p."businessId" = $1 AND v.color = $2`,
      [business.id, from, to],
    );
    await q(`UPDATE "ProductImage" i SET color = $3 FROM "Product" p WHERE p.id = i."productId" AND p."businessId" = $1 AND i.color = $2`, [
      business.id, from, to,
    ]);
    colorChanges += updated.rowCount;
  }
  for (const [from, to] of Object.entries(plan.sizes ?? {})) {
    const updated = await client.query(
      `UPDATE "Variant" v SET size = $3, "updatedAt" = now() FROM "Product" p WHERE p.id = v."productId" AND p."businessId" = $1 AND v.size = $2`,
      [business.id, from, to],
    );
    sizeChanges += updated.rowCount;
  }
  console.log(`Variantes: ${colorChanges} con el color unificado, ${sizeChanges} con el talle unificado`);

  // La lista de colores queda con los que se usan después de unificar más los que ya estaban y no se reemplazaron.
  const colorTable = await q(`SELECT to_regclass('"Color"') IS NOT NULL AS exists`);
  if (colorTable[0].exists) {
    const removed = await q(
      `DELETE FROM "Color" WHERE "businessId" = $1 AND name = ANY($2::text[]) AND NOT (name = ANY($3::text[])) RETURNING name`,
      [business.id, Object.keys(plan.colors), Object.values(plan.colors)],
    );
    await q(
      `INSERT INTO "Color" (id, name, "businessId")
       SELECT gen_random_uuid()::text, c.name, $1 FROM unnest($2::text[]) AS c(name)
       WHERE NOT EXISTS (SELECT 1 FROM "Color" x WHERE x."businessId" = $1 AND lower(x.name) = lower(c.name))`,
      [business.id, [...new Set(Object.values(plan.colors))]],
    );
    const list = await q(`SELECT name FROM "Color" WHERE "businessId" = $1 ORDER BY name`, [business.id]);
    console.log(`Colores: se sacan de la lista ${removed.map((r) => r.name).join(', ') || 'ninguno'}`);
    console.log(`  Quedan: ${list.map((r) => r.name).join(', ')}`);
  }

  // --- Categorías viejas que quedaron vacías ---------------------------------------------------------
  const keep = [...target.values()].flatMap((c) => [c.id, ...c.subs.values()]);
  const empty = await q(
    `DELETE FROM "Category" c WHERE c."businessId" = $1 AND NOT (c.id = ANY($2::text[]))
       AND NOT EXISTS (SELECT 1 FROM "Product" p WHERE p."categoryId" = c.id)
       AND NOT EXISTS (SELECT 1 FROM "Category" s WHERE s."parentId" = c.id)
     RETURNING name`,
    [business.id, keep],
  );
  console.log(`Categorías viejas vacías que se borran: ${empty.map((r) => r.name).join(', ') || 'ninguna'}`);
  const leftover = await q(`SELECT name FROM "Category" WHERE "businessId" = $1 AND NOT (id = ANY($2::text[]))`, [business.id, keep]);
  if (leftover.length) console.log(`Categorías viejas que siguen teniendo productos: ${leftover.map((r) => r.name).join(', ')}`);

  // --- Control: no se perdió nada ----------------------------------------------------------------------
  const after = await totals(business.id);
  const changed = Object.keys(before).filter((key) => before[key] !== after[key]);
  console.table(Object.fromEntries(Object.keys(before).map((key) => [key, { antes: before[key], despues: after[key] }])));
  if (changed.length) throw new Error(`Cambiaron totales que no debían cambiar: ${changed.join(', ')}`);

  if (apply) {
    await client.query('COMMIT');
    console.log('Listo: cambios guardados.');
  } else {
    await client.query('ROLLBACK');
    console.log('Simulación: no se guardó nada. Para guardar, repetir con --aplicar.');
  }
} catch (error) {
  await client.query('ROLLBACK');
  console.error(`No se guardó nada. ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
