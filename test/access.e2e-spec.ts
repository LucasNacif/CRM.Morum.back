import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createApp, createUser, resetDatabase, sessionFor } from './helpers.js';

type Session = Awaited<ReturnType<typeof sessionFor>>;

/** Lo que cada negocio tiene cargado para los tests: un producto, una venta y una compra. */
interface Fixture {
  categoryId: string;
  productId: string;
  variantId: string;
  barcode: string;
  saleId: string;
  purchaseId: string;
}

let app: NestExpressApplication;
let prisma: PrismaService;
let ownerA: Session;
let ownerB: Session;
let sellerA: Session;
let adminA: Session;
/** Dueño en A y vendedor en B: el caso de quien maneja varios emprendimientos. */
let both: Session;
let a: Fixture;
let b: Fixture;
/** Hoy en UTC: los reportes se piden con `tzOffset=0` para que coincida. */
const today = new Date().toISOString().slice(0, 10);

async function load(
  owner: Session,
  business: string,
  barcode: string,
): Promise<Fixture> {
  const api = owner.as(business);
  const category = await api
    .post('/categories', { name: `Remeras ${business}` })
    .expect(201);
  const product = await api
    .post('/products', {
      name: `Remera ${business}`,
      categoryId: category.body.id,
      variants: [
        {
          size: 'M',
          color: 'Negro',
          cost: 100,
          price: 250,
          initialStock: 5,
          barcode,
        },
      ],
    })
    .expect(201);
  const variantId = product.body.variants[0].id;
  const sale = await api
    .post('/sales', {
      items: [{ variantId, quantity: 1 }],
      payments: [{ amount: 250, method: 'CASH' }],
    })
    .expect(201);
  const purchase = await api
    .post('/purchases', {
      items: [{ variantId, quantity: 2, unitCost: 120, price: 260 }],
    })
    .expect(201);
  return {
    categoryId: category.body.id,
    productId: product.body.id,
    variantId,
    barcode,
    saleId: sale.body.id,
    purchaseId: purchase.body.id,
  };
}

beforeAll(async () => {
  ({ app, prisma } = await createApp());
  await resetDatabase(prisma);
  await prisma.business.createMany({
    data: [
      { id: 'a', name: 'Negocio A' },
      { id: 'b', name: 'Negocio B' },
    ],
  });
  await createUser(prisma, 'owner-a@test.local', { a: 'OWNER' });
  await createUser(prisma, 'owner-b@test.local', { b: 'OWNER' });
  await createUser(prisma, 'seller-a@test.local', { a: 'SELLER' });
  await createUser(prisma, 'admin-a@test.local', { a: 'ADMIN' });
  await createUser(prisma, 'both@test.local', { a: 'OWNER', b: 'SELLER' });
  [ownerA, ownerB, sellerA, adminA, both] = await Promise.all(
    ['owner-a', 'owner-b', 'seller-a', 'admin-a', 'both'].map((name) =>
      sessionFor(app, `${name}@test.local`),
    ),
  );
  a = await load(ownerA, 'a', '11110001');
  b = await load(ownerB, 'b', '22220001');
});

afterAll(async () => {
  await app?.close();
});

describe('aislamiento entre negocios', () => {
  it('sin membresía no se entra a un negocio, exista o no', async () => {
    const routes = [
      '/products',
      '/variants',
      '/variants/catalog',
      '/sales',
      '/sales/pending',
      '/purchases',
      '/categories',
      '/settings',
      '/reports/dashboard',
      `/reports/sales?from=${today}&to=${today}`,
      '/members',
    ];
    for (const path of routes) {
      const res = await ownerA.as('b').get(path);
      expect(res.status, `GET ${path}`).toBe(403);
    }
    await ownerA.as('no-existe').get('/products').expect(403);
    await ownerA
      .as('b')
      .post('/sales', { items: [{ variantId: b.variantId, quantity: 1 }] })
      .expect(403);
  });

  it('los ids de otro negocio no se encuentran ni se modifican', async () => {
    const api = ownerA.as('a');
    const attempts: [string, () => Promise<{ status: number }>][] = [
      ['ver producto', () => api.get(`/products/${b.productId}`)],
      [
        'editar producto',
        () => api.patch(`/products/${b.productId}`, { name: 'Hackeado' }),
      ],
      [
        'precio de producto',
        () => api.post(`/products/${b.productId}/price`, { price: 1 }),
      ],
      ['borrar producto', () => api.delete(`/products/${b.productId}`)],
      [
        'agregar variante',
        () =>
          api.post(`/products/${b.productId}/variants`, {
            size: 'L',
            color: 'Rojo',
            cost: 1,
            price: 1,
          }),
      ],
      ['subir foto', () => api.post(`/products/${b.productId}/images/upload`)],
      [
        'editar variante',
        () => api.patch(`/variants/${b.variantId}`, { price: 1 }),
      ],
      ['borrar variante', () => api.delete(`/variants/${b.variantId}`)],
      ['escanear', () => api.get(`/variants/lookup?code=${b.barcode}`)],
      ['ver venta', () => api.get(`/sales/${b.saleId}`)],
      [
        'cobrar venta',
        () =>
          api.post(`/sales/${b.saleId}/payments`, {
            amount: 1,
            method: 'CASH',
          }),
      ],
      [
        'sumar a venta',
        () =>
          api.post(`/sales/${b.saleId}/items`, {
            items: [{ variantId: a.variantId, quantity: 1 }],
          }),
      ],
      ['entregar venta', () => api.post(`/sales/${b.saleId}/deliver`)],
      [
        'revisar sobreventa',
        () => api.post(`/sales/${b.saleId}/oversold-reviewed`),
      ],
      ['anular venta', () => api.post(`/sales/${b.saleId}/cancel`)],
      [
        'vender prenda ajena',
        () =>
          api.post('/sales', {
            items: [{ variantId: b.variantId, quantity: 1 }],
          }),
      ],
      ['ver compra', () => api.get(`/purchases/${b.purchaseId}`)],
      [
        'comprar prenda ajena',
        () =>
          api.post('/purchases', {
            items: [
              { variantId: b.variantId, quantity: 1, unitCost: 1, price: 1 },
            ],
          }),
      ],
      [
        'ajustar stock',
        () =>
          api.post('/stock/adjustments', {
            variantId: b.variantId,
            mode: 'set',
            quantity: 0,
          }),
      ],
      [
        'editar categoría',
        () => api.patch(`/categories/${b.categoryId}`, { name: 'Hackeada' }),
      ],
      ['borrar categoría', () => api.delete(`/categories/${b.categoryId}`)],
      [
        'etiquetas',
        () =>
          api.post('/labels/pdf', {
            layout: 'a4-24',
            items: [{ variantId: b.variantId, copies: 1 }],
          }),
      ],
    ];
    for (const [name, attempt] of attempts) {
      const { status } = await attempt();
      expect([400, 404, 409], name).toContain(status);
    }

    // Nada del negocio B cambió.
    const variant = await prisma.variant.findUniqueOrThrow({
      where: { id: b.variantId },
      include: { product: true },
    });
    expect(variant.stock).toBe(6);
    expect(variant.price.toNumber()).toBe(260);
    expect(variant.isActive).toBe(true);
    expect(variant.product.name).toBe('Remera b');
    const sale = await prisma.sale.findUniqueOrThrow({
      where: { id: b.saleId },
      include: { payments: true, items: true },
    });
    expect(sale.status).toBe('COMPLETED');
    expect(sale.payments).toHaveLength(1);
    expect(sale.items).toHaveLength(1);
    expect(
      await prisma.category.count({
        where: { id: b.categoryId, name: 'Remeras b' },
      }),
    ).toBe(1);
  });

  it('las listas solo traen lo del negocio activo', async () => {
    const api = ownerA.as('a');
    const products = await api.get('/products').expect(200);
    expect(products.body.items.map((p: { name: string }) => p.name)).toEqual([
      'Remera a',
    ]);
    const catalog = await api.get('/variants/catalog').expect(200);
    expect(catalog.body.map((v: { id: string }) => v.id)).toEqual([
      a.variantId,
    ]);
    const sales = await api.get('/sales').expect(200);
    expect(sales.body.items.map((s: { id: string }) => s.id)).toEqual([
      a.saleId,
    ]);
    const purchases = await api.get('/purchases').expect(200);
    expect(purchases.body.items.map((p: { id: string }) => p.id)).toEqual([
      a.purchaseId,
    ]);
  });

  it('quien tiene los dos negocios ve los dos y el escaneo le ofrece cambiar', async () => {
    const me = await both.as().get('/auth/me').expect(200);
    expect(me.body.businesses).toEqual([
      { id: 'a', name: 'Negocio A', role: 'OWNER' },
      { id: 'b', name: 'Negocio B', role: 'SELLER' },
    ]);
    const lookup = await both
      .as('a')
      .get(`/variants/lookup?code=${b.barcode}`)
      .expect(409);
    expect(lookup.body.businessId).toBe('b');

    const meA = await ownerA.as().get('/auth/me').expect(200);
    expect(meA.body.businesses).toEqual([
      { id: 'a', name: 'Negocio A', role: 'OWNER' },
    ]);
  });

  it('las rutas de la cuenta no dependen del negocio del header', async () => {
    await ownerA.as('b').get('/auth/me').expect(200);
  });
});

describe('roles', () => {
  it('el vendedor vende, cobra y consulta sin ver costos', async () => {
    const api = sellerA.as('a');
    const products = await api.get('/products').expect(200);
    expect(products.body.items[0].variants[0].price).toBeDefined();
    expect(products.body.items[0].variants[0]).not.toHaveProperty('cost');

    const sale = await api.get(`/sales/${a.saleId}`).expect(200);
    expect(sale.body.items[0].unitPrice).toBeDefined();
    expect(sale.body.items[0]).not.toHaveProperty('unitCost');

    const dashboard = await api.get('/reports/dashboard').expect(200);
    expect(dashboard.body.stock).not.toHaveProperty('costValue');
    expect(dashboard.body.stock.retailValue).toBeGreaterThan(0);

    const report = await api
      .get(`/reports/sales?from=${today}&to=${today}&tzOffset=0`)
      .expect(200);
    expect(report.body.totals.total).toBeGreaterThan(0);
    for (const totals of [report.body.totals, report.body.previous]) {
      expect(totals).not.toHaveProperty('cost');
      expect(totals).not.toHaveProperty('profit');
    }
    expect(report.body.topProducts[0].variants[0]).toHaveProperty('stock');

    await api.get('/variants/catalog').expect(200);
    await api.get(`/variants/lookup?code=${a.barcode}`).expect(200);
    await api.get('/categories').expect(200);
    await api.get('/settings').expect(200);
    await api.get('/sales/pending').expect(200);
    await api
      .post('/labels/pdf', {
        layout: 'a4-24',
        items: [{ variantId: a.variantId, copies: 1 }],
      })
      .expect(200);

    const created = await api
      .post('/sales', {
        items: [{ variantId: a.variantId, quantity: 1 }],
        payments: [{ amount: 100, method: 'CASH' }],
        customerName: 'Juli',
        dueInDays: 7,
      })
      .expect(201);
    expect(created.body.items[0]).not.toHaveProperty('unitCost');
    await api
      .post(`/sales/${created.body.id}/payments`, {
        amount: 160,
        method: 'TRANSFER',
      })
      .expect(200);
  });

  it('el vendedor no anula, no toca productos ni stock, y no ve compras ni ajustes', async () => {
    const api = sellerA.as('a');
    const forbidden: [string, () => Promise<{ status: number }>][] = [
      ['anular venta', () => api.post(`/sales/${a.saleId}/cancel`)],
      [
        'revisar sobreventa',
        () => api.post(`/sales/${a.saleId}/oversold-reviewed`),
      ],
      ['crear producto', () => api.post('/products', { name: 'Nuevo' })],
      [
        'editar producto',
        () => api.patch(`/products/${a.productId}`, { name: 'Otro' }),
      ],
      [
        'cambiar precio',
        () => api.post(`/products/${a.productId}/price`, { price: 1 }),
      ],
      [
        'aumento masivo',
        () => api.post('/products/prices/bulk', { percent: 10, apply: true }),
      ],
      [
        'editar variante',
        () => api.patch(`/variants/${a.variantId}`, { price: 1 }),
      ],
      [
        'ajustar stock',
        () =>
          api.post('/stock/adjustments', {
            variantId: a.variantId,
            mode: 'set',
            quantity: 0,
          }),
      ],
      ['ver compras', () => api.get('/purchases')],
      [
        'cargar compra',
        () =>
          api.post('/purchases', {
            items: [
              { variantId: a.variantId, quantity: 1, unitCost: 1, price: 1 },
            ],
          }),
      ],
      ['cambiar ajustes', () => api.patch('/settings', { markupPercent: 1 })],
      ['crear categoría', () => api.post('/categories', { name: 'Nueva' })],
      ['ver miembros', () => api.get('/members')],
      [
        'sumar miembro',
        () =>
          api.post('/members', {
            email: 'otro@test.local',
            role: 'SELLER',
            name: 'Otro',
            password: '12345678',
          }),
      ],
    ];
    for (const [name, attempt] of forbidden) {
      const { status } = await attempt();
      expect(status, name).toBe(403);
    }
    const variant = await prisma.variant.findUniqueOrThrow({
      where: { id: a.variantId },
    });
    expect(variant.price.toNumber()).toBe(260);
    expect(
      (await prisma.sale.findUniqueOrThrow({ where: { id: a.saleId } })).status,
    ).toBe('COMPLETED');
  });

  it('el dueño ve los costos', async () => {
    const products = await ownerA.as('a').get('/products').expect(200);
    expect(Number(products.body.items[0].variants[0].cost)).toBe(120);
  });
});

describe('miembros', () => {
  it('el dueño suma a alguien nuevo y esa persona entra solo a ese negocio', async () => {
    const api = ownerA.as('a');
    const added = await api
      .post('/members', {
        email: 'nueva@test.local',
        name: 'Nueva',
        password: 'clave-de-prueba',
        role: 'SELLER',
      })
      .expect(201);
    expect(added.body).toMatchObject({
      email: 'nueva@test.local',
      role: 'SELLER',
    });
    expect(added.body).not.toHaveProperty('passwordHash');

    const nueva = await sessionFor(app, 'nueva@test.local');
    expect(nueva.user.businesses).toEqual([
      { id: 'a', name: 'Negocio A', role: 'SELLER' },
    ]);
    await nueva.as('b').get('/products').expect(403);
    await api
      .post('/members', { email: 'nueva@test.local', role: 'SELLER' })
      .expect(409);
  });

  it('un email con cuenta entra con la suya, sin cambiarle la contraseña', async () => {
    await ownerA
      .as('a')
      .post('/members', {
        email: 'owner-b@test.local',
        role: 'ADMIN',
        password: 'otra-clave-123',
      })
      .expect(201);
    const again = await sessionFor(app, 'owner-b@test.local');
    expect(
      again.user.businesses.map(
        (business: { id: string; role: string }) =>
          `${business.id}:${business.role}`,
      ),
    ).toEqual(['a:ADMIN', 'b:OWNER']);
    await ownerA.as('a').delete(`/members/${ownerB.user.id}`).expect(204);
  });

  it('un email sin cuenta necesita nombre y contraseña', async () => {
    await ownerA
      .as('a')
      .post('/members', { email: 'sin-cuenta@test.local', role: 'SELLER' })
      .expect(400);
  });

  it('cada negocio lista solo su gente', async () => {
    const list = await ownerB.as('b').get('/members').expect(200);
    expect(
      list.body.map((member: { email: string }) => member.email).sort(),
    ).toEqual(['both@test.local', 'owner-b@test.local']);
  });

  it('el administrador no crea dueños ni toca a los dueños', async () => {
    const api = adminA.as('a');
    await api
      .post('/members', {
        email: 'jefa@test.local',
        name: 'Jefa',
        password: 'clave-de-prueba',
        role: 'OWNER',
      })
      .expect(403);
    await api
      .patch(`/members/${sellerA.user.id}`, { role: 'OWNER' })
      .expect(403);
    await api
      .patch(`/members/${ownerA.user.id}`, { role: 'SELLER' })
      .expect(403);
    await api.delete(`/members/${ownerA.user.id}`).expect(403);
    await api
      .patch(`/members/${adminA.user.id}`, { role: 'SELLER' })
      .expect(400);
    // Sí puede manejar vendedores.
    await api
      .patch(`/members/${sellerA.user.id}`, { role: 'ADMIN' })
      .expect(200);
    await api
      .patch(`/members/${sellerA.user.id}`, { role: 'SELLER' })
      .expect(200);
  });

  it('nadie se saca a sí mismo, así que siempre queda un dueño', async () => {
    await ownerA.as('a').delete(`/members/${ownerA.user.id}`).expect(400);
    await ownerA
      .as('a')
      .patch(`/members/${ownerA.user.id}`, { role: 'ADMIN' })
      .expect(400);
  });

  it('sacar a alguien le corta el acceso en el momento, aunque tenga la sesión abierta', async () => {
    await sellerA.as('a').get('/products').expect(200);
    await ownerA.as('a').delete(`/members/${sellerA.user.id}`).expect(204);
    await sellerA.as('a').get('/products').expect(403);
    // Lo que registró se conserva.
    expect(
      await prisma.sale.count({ where: { userId: sellerA.user.id } }),
    ).toBe(1);
  });
});

describe('reporte de ventas', () => {
  it('el dueño ve la ganancia, los más vendidos con su stock y la serie completa', async () => {
    const res = await ownerA
      .as('a')
      .get(`/reports/sales?from=${today}&to=${today}&tzOffset=0`)
      .expect(200);
    expect(res.body.granularity).toBe('hour');
    expect(res.body.series).toHaveLength(24);
    expect(res.body.totals.profit).toBe(
      res.body.totals.total - res.body.totals.cost,
    );
    expect(res.body.topProducts[0].stock).toBeGreaterThanOrEqual(0);
    // Solo lo de su negocio: B también vendió, pero no aparece.
    expect(
      res.body.topProducts.every(
        (item: { productId: string }) => item.productId !== b.productId,
      ),
    ).toBe(true);
  });

  it('agrupa por día hasta dos meses y por mes en períodos largos', async () => {
    const days = await ownerA
      .as('a')
      .get('/reports/sales?from=2026-01-01&to=2026-01-31&tzOffset=180')
      .expect(200);
    expect(days.body.granularity).toBe('day');
    expect(days.body.series).toHaveLength(31);
    const months = await ownerA
      .as('a')
      .get('/reports/sales?from=2025-12-01&to=2026-11-30&tzOffset=180')
      .expect(200);
    expect(months.body.granularity).toBe('month');
    expect(
      months.body.series.map((point: { key: string }) => point.key),
    ).toEqual([
      '2025-12',
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
    ]);
  });

  it('rechaza fechas inválidas o períodos al revés', async () => {
    const api = ownerA.as('a');
    await api.get('/reports/sales?from=2026-02-31&to=2026-03-01').expect(400);
    await api.get('/reports/sales?from=2026-03-02&to=2026-03-01').expect(400);
    await api.get('/reports/sales?from=2020-01-01&to=2026-01-01').expect(400);
    await api.get('/reports/sales?from=hoy&to=2026-03-01').expect(400);
  });
});

describe('subcategorías', () => {
  it('una subcategoría agrupa sus productos dentro de la categoría principal', async () => {
    const api = ownerA.as('a');
    const bodies = await api
      .post('/categories', { name: 'Bodies' })
      .expect(201);
    const mangaLarga = await api
      .post('/categories', { name: 'Manga larga', parentId: bodies.body.id })
      .expect(201);
    expect(mangaLarga.body.parentId).toBe(bodies.body.id);

    const product = await api
      .post('/products', {
        name: 'Helena',
        categoryId: mangaLarga.body.id,
        variants: [
          {
            size: 'Único',
            color: 'Negro',
            cost: 50,
            price: 120,
            initialStock: 3,
          },
        ],
      })
      .expect(201);
    const detail = await api.get(`/products/${product.body.id}`).expect(200);
    expect(detail.body.category.name).toBe('Manga larga');
    expect(detail.body.category.parent.name).toBe('Bodies');

    // Filtrar por la principal trae también lo de sus subcategorías.
    const byParent = await api
      .get(`/products?categoryId=${bodies.body.id}`)
      .expect(200);
    expect(
      byParent.body.items.map((item: { id: string }) => item.id),
    ).toContain(product.body.id);
    // Buscar por el nombre de la subcategoría también lo encuentra.
    const bySearch = await api.get('/products?search=manga larga').expect(200);
    expect(
      bySearch.body.items.map((item: { id: string }) => item.id),
    ).toContain(product.body.id);

    // En el reporte, lo vendido de la subcategoría suma a "Bodies".
    await api
      .post('/sales', {
        items: [{ variantId: product.body.variants[0].id, quantity: 1 }],
        payments: [{ amount: 120, method: 'CASH' }],
      })
      .expect(201);
    const report = await api
      .get(`/reports/sales?from=${today}&to=${today}&tzOffset=0`)
      .expect(200);
    const names = report.body.categories.map(
      (row: { name: string | null }) => row.name,
    );
    expect(names).toContain('Bodies');
    expect(names).not.toContain('Manga larga');
  });

  it('solo dos niveles, sin nombres repetidos en el mismo lugar y sin mezclar negocios', async () => {
    const api = ownerA.as('a');
    const tops = await api.post('/categories', { name: 'Tops' }).expect(201);
    const encaje = await api
      .post('/categories', { name: 'Encaje', parentId: tops.body.id })
      .expect(201);
    // No hay tercer nivel.
    await api
      .post('/categories', { name: 'Negro', parentId: encaje.body.id })
      .expect(400);
    // Una principal con subcategorías no pasa a ser subcategoría.
    const otra = await api.post('/categories', { name: 'Otra' }).expect(201);
    await api
      .patch(`/categories/${tops.body.id}`, {
        name: 'Tops',
        parentId: otra.body.id,
      })
      .expect(400);
    await api
      .patch(`/categories/${otra.body.id}`, {
        name: 'Otra',
        parentId: otra.body.id,
      })
      .expect(400);
    // Mismo nombre: no en el mismo lugar, sí en otra categoría.
    await api
      .post('/categories', { name: 'Encaje', parentId: tops.body.id })
      .expect(409);
    await api.post('/categories', { name: 'Tops' }).expect(409);
    await api
      .post('/categories', { name: 'Encaje', parentId: otra.body.id })
      .expect(201);
    // La categoría de otro negocio no sirve como padre.
    await api
      .post('/categories', { name: 'Ajena', parentId: b.categoryId })
      .expect(404);
    await ownerB
      .as('b')
      .post('/categories', { name: 'Ajena', parentId: tops.body.id })
      .expect(404);
  });

  it('borrar una categoría borra sus subcategorías y sus productos quedan sin categoría', async () => {
    const api = ownerA.as('a');
    const shorts = await api
      .post('/categories', { name: 'Shorts' })
      .expect(201);
    const jean = await api
      .post('/categories', { name: 'Jean', parentId: shorts.body.id })
      .expect(201);
    const product = await api
      .post('/products', {
        name: 'Luna',
        categoryId: jean.body.id,
        variants: [{ size: 'M', color: 'Azul', cost: 10, price: 20 }],
      })
      .expect(201);
    await api.delete(`/categories/${shorts.body.id}`).expect(204);
    const list = await api.get('/categories').expect(200);
    expect(
      list.body.some(
        (category: { id: string }) => category.id === jean.body.id,
      ),
    ).toBe(false);
    const detail = await api.get(`/products/${product.body.id}`).expect(200);
    expect(detail.body.category).toBeNull();
  });

  it('el vendedor ve las categorías pero no las crea', async () => {
    // Vendedor propio: el de los otros tests ya no es miembro (lo saca el test de miembros).
    await createUser(prisma, 'seller-cat@test.local', { a: 'SELLER' });
    const seller = (await sessionFor(app, 'seller-cat@test.local')).as('a');
    const list = await seller.get('/categories').expect(200);
    const parent = list.body.find(
      (category: { parentId: string | null }) => !category.parentId,
    );
    expect(parent).toBeDefined();
    await seller
      .post('/categories', { name: 'X', parentId: parent.id })
      .expect(403);
  });
});

describe('desactivar productos', () => {
  it('un producto desactivado no aparece para vender ni comprar, pero se puede ver y reactivar', async () => {
    const api = ownerA.as('a');
    const product = await api
      .post('/products', {
        name: 'Discontinuado',
        variants: [
          { size: 'S', color: 'Rojo', cost: 10, price: 30, initialStock: 2 },
        ],
      })
      .expect(201);
    const id = product.body.id;
    await api.patch(`/products/${id}`, { isActive: false }).expect(200);

    const ids = (res: { body: { items: { id: string }[] } }) =>
      res.body.items.map((item) => item.id);
    expect(
      ids(await api.get('/products?pageSize=100').expect(200)),
    ).not.toContain(id);
    expect(
      ids(await api.get('/products?status=inactive&pageSize=100').expect(200)),
    ).toEqual([id]);
    expect(
      ids(await api.get('/products?status=all&pageSize=100').expect(200)),
    ).toContain(id);
    const catalog = await api.get('/variants/catalog').expect(200);
    expect(
      catalog.body.some(
        (variant: { productId: string }) => variant.productId === id,
      ),
    ).toBe(false);

    await api.patch(`/products/${id}`, { isActive: true }).expect(200);
    expect(ids(await api.get('/products?pageSize=100').expect(200))).toContain(
      id,
    );
  });

  it('al reactivar un producto dado de baja entero vuelven sus variantes', async () => {
    const api = ownerA.as('a');
    const product = await api
      .post('/products', {
        name: 'Con historial',
        variants: [
          { size: 'S', color: 'Verde', cost: 10, price: 30, initialStock: 1 },
          { size: 'M', color: 'Verde', cost: 10, price: 30, initialStock: 1 },
        ],
      })
      .expect(201);
    // Tiene movimientos de stock, así que "eliminar" lo desactiva con sus variantes.
    const removed = await api
      .delete(`/products/${product.body.id}`)
      .expect(200);
    expect(removed.body.deactivated).toBe(true);
    const back = await api
      .patch(`/products/${product.body.id}`, { isActive: true })
      .expect(200);
    expect(back.body.isActive).toBe(true);
    expect(
      back.body.variants.every(
        (variant: { isActive: boolean }) => variant.isActive,
      ),
    ).toBe(true);
  });

  it('el vendedor no desactiva productos y otro negocio no los ve', async () => {
    await createUser(prisma, 'seller-off@test.local', { a: 'SELLER' });
    const seller = await sessionFor(app, 'seller-off@test.local');
    await seller
      .as('a')
      .patch(`/products/${a.productId}`, { isActive: false })
      .expect(403);
    await ownerB
      .as('b')
      .patch(`/products/${a.productId}`, { isActive: false })
      .expect(404);
    const others = await ownerB
      .as('b')
      .get('/products?status=all&pageSize=100')
      .expect(200);
    expect(
      others.body.items.every(
        (item: { id: string }) => item.id !== a.productId,
      ),
    ).toBe(true);
  });
});

describe('colores', () => {
  type Color = { id: string; name: string; variants: number };
  const colors = async (business: string, session = ownerA) =>
    (await session.as(business).get('/colors').expect(200)).body as Color[];

  it('cada negocio tiene su lista y se completa con los colores que se cargan', async () => {
    const api = ownerA.as('a');
    // El fixture cargó "Negro" en los dos negocios.
    expect((await colors('a')).map((c) => c.name)).toContain('Negro');
    const product = await api
      .post('/products', {
        name: 'Colores',
        variants: [
          { size: 'S', color: 'negro', cost: 1, price: 2 },
          { size: 'M', color: 'Turquesa', cost: 1, price: 2 },
          { size: 'L', color: 'Único', cost: 1, price: 2 },
          { size: 'XL', color: '', cost: 1, price: 2 },
        ],
      })
      .expect(201);
    // Se escribe como en la lista, y "Único" o vacío quedan "sin color".
    expect(product.body.variants.map((v: { color: string }) => v.color).sort()).toEqual(['', '', 'Negro', 'Turquesa']);
    const names = (await colors('a')).map((c) => c.name);
    expect(names).toContain('Turquesa');
    expect(names).not.toContain('Único');
    expect((await colors('b', ownerB)).map((c) => c.name)).not.toContain('Turquesa');
  });

  it('renombrar un color cambia sus variantes; no se repiten nombres ni se juntan variantes', async () => {
    const api = ownerA.as('a');
    const created = await api.post('/colors', { name: 'Bordo' }).expect(201);
    await api.post('/colors', { name: 'bordo' }).expect(409);
    await api.post('/colors', { name: 'Único' }).expect(409);
    const product = await api
      .post('/products', {
        name: 'Renombre',
        variants: [
          { size: 'S', color: 'Bordo', cost: 1, price: 2 },
          { size: 'M', color: 'Bordo', cost: 1, price: 2 },
          { size: 'M', color: 'Vino', cost: 1, price: 2 },
        ],
      })
      .expect(201);
    // "Vino" ya tiene talle M: pasar "Bordo" a "Vino" juntaría dos variantes.
    const vino = (await colors('a')).find((c) => c.name === 'Vino')!;
    await api.patch(`/colors/${created.body.id}`, { name: 'Vino' }).expect(409);
    await api.patch(`/colors/${vino.id}`, { name: 'Bordo' }).expect(409);

    await api.patch(`/colors/${created.body.id}`, { name: 'Bordó' }).expect(200);
    const after = await api.get(`/products/${product.body.id}`).expect(200);
    expect(after.body.variants.map((v: { color: string }) => v.color).sort()).toEqual(['Bordó', 'Bordó', 'Vino']);
    expect((await colors('a')).find((c) => c.name === 'Bordó')?.variants).toBe(2);
  });

  it('borrar un color lo saca de la lista sin tocar las variantes', async () => {
    const api = ownerA.as('a');
    const product = await api
      .post('/products', { name: 'Borrar color', variants: [{ size: 'S', color: 'Mostaza', cost: 1, price: 2 }] })
      .expect(201);
    const mostaza = (await colors('a')).find((c) => c.name === 'Mostaza')!;
    await api.delete(`/colors/${mostaza.id}`).expect(204);
    expect((await colors('a')).map((c) => c.name)).not.toContain('Mostaza');
    const after = await api.get(`/products/${product.body.id}`).expect(200);
    expect(after.body.variants[0].color).toBe('Mostaza');
  });

  it('el vendedor ve los colores pero no los cambia, y otro negocio no los encuentra', async () => {
    await createUser(prisma, 'seller-color@test.local', { a: 'SELLER' });
    const seller = await sessionFor(app, 'seller-color@test.local');
    const [first] = await colors('a', seller);
    await seller.as('a').post('/colors', { name: 'Coral' }).expect(403);
    await seller.as('a').patch(`/colors/${first.id}`, { name: 'Coral' }).expect(403);
    await seller.as('a').delete(`/colors/${first.id}`).expect(403);
    await ownerB.as('b').patch(`/colors/${first.id}`, { name: 'Coral' }).expect(404);
    await ownerB.as('b').delete(`/colors/${first.id}`).expect(404);
  });
});

describe('catálogo para vender', () => {
  it('trae la categoría con su principal y sin productos desactivados ni de otro negocio', async () => {
    const api = ownerA.as('a');
    const main = await api.post('/categories', { name: 'Catálogo' }).expect(201);
    const sub = await api.post('/categories', { name: 'Sub catálogo', parentId: main.body.id }).expect(201);
    const product = await api
      .post('/products', {
        name: 'En catálogo',
        categoryId: sub.body.id,
        variants: [{ size: 'S', color: '', cost: 1, price: 2, initialStock: 1 }],
      })
      .expect(201);
    const off = await api
      .post('/products', { name: 'Fuera de catálogo', variants: [{ size: 'S', color: '', cost: 1, price: 2 }] })
      .expect(201);
    await api.patch(`/products/${off.body.id}`, { isActive: false }).expect(200);

    type Item = { productId: string; product: { categoryId: string; category: { name: string; parent: { name: string } }; images: unknown[] } };
    const catalog = (await api.get('/variants/catalog').expect(200)).body as Item[];
    const item = catalog.find((variant) => variant.productId === product.body.id)!;
    expect(item.product.categoryId).toBe(sub.body.id);
    expect(item.product.category.name).toBe('Sub catálogo');
    expect(item.product.category.parent.name).toBe('Catálogo');
    expect(item.product.images).toEqual([]);
    expect(catalog.some((variant) => variant.productId === off.body.id)).toBe(false);
    const other = (await ownerB.as('b').get('/variants/catalog').expect(200)).body as Item[];
    expect(other.some((variant) => variant.productId === product.body.id)).toBe(false);
  });
});
