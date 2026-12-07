import {
  BadRequestException,
  Controller,
  Get,
  Injectable,
  Query,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { BusinessId, MinRole } from '../common/business.js';
import { Prisma, Role } from '../generated/prisma/client.js';
import { thumbKey } from '../products/images.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';

const DAY = 24 * 60 * 60 * 1000;
/** Hasta tres años por consulta: alcanza para comparar temporadas sin que una consulta pese de más. */
const MAX_DAYS = 3 * 366;
/** Hasta dos meses la serie va por día; más largo, por mes. Un solo día va por hora. */
const MAX_DAILY = 62;
const TOP_LIMIT = 10;

export class ReportQueryDto {
  /**
   * Diferencia en minutos entre UTC y la hora local del navegador
   * (`new Date().getTimezoneOffset()`). Argentina: 180.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-840)
  @Max(840)
  tzOffset: number = 180;
}

export class SalesReportQueryDto extends ReportQueryDto {
  /** Primer día del período, en la hora local (AAAA-MM-DD). */
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from: string;

  /** Último día del período, incluido. */
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to: string;
}

type Granularity = 'hour' | 'day' | 'month';

interface Window {
  start: Date;
  end: Date;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  /** Lo que se mira siempre en Inicio, sin importar el período: stock, deudas y sobreventas. */
  async dashboard(businessId: string) {
    const [[stock], [receivable], oversold] = await Promise.all([
      this.prisma.$queryRaw<
        {
          units: number;
          costValue: number;
          retailValue: number;
          variants: number;
        }[]
      >(Prisma.sql`
        SELECT COALESCE(SUM(v."stock"), 0)::int AS "units",
               COALESCE(SUM(v."stock" * v."cost"), 0)::float8 AS "costValue",
               COALESCE(SUM(v."stock" * v."price"), 0)::float8 AS "retailValue",
               COUNT(*)::int AS "variants"
        FROM "Variant" v JOIN "Product" p ON p."id" = v."productId"
        WHERE p."businessId" = ${businessId} AND v."isActive" AND p."isActive"`),
      this.prisma.$queryRaw<{ total: number; count: number }[]>(Prisma.sql`
        SELECT COALESCE(SUM(s."total" - s."paidAmount"), 0)::float8 AS "total", COUNT(*)::int AS "count"
        FROM "Sale" s
        WHERE s."businessId" = ${businessId} AND s."status" = 'COMPLETED' AND s."paidAmount" < s."total"`),
      this.prisma.sale.count({
        where: { businessId, oversold: true, oversoldReviewedAt: null },
      }),
    ]);
    // `oversold`: ventas sin conexión que al subirse dejaron stock negativo y nadie revisó todavía.
    return { stock, receivable, oversold };
  }

  /**
   * Ventas de un período cualquiera: totales comparados con el período anterior del mismo largo, la evolución,
   * los más vendidos con lo que queda de cada uno, los medios de pago y las categorías.
   */
  async sales(businessId: string, query: SalesReportQueryDto) {
    const shift = query.tzOffset * 60_000;
    const current: Window = {
      start: localDay(query.from, shift),
      end: new Date(localDay(query.to, shift).getTime() + DAY),
    };
    const days = Math.round(
      (current.end.getTime() - current.start.getTime()) / DAY,
    );
    if (Number.isNaN(days) || days < 1)
      throw new BadRequestException(
        'La fecha de inicio tiene que ser anterior a la de fin',
      );
    if (days > MAX_DAYS)
      throw new BadRequestException('El período puede ser de hasta 3 años');
    const previous: Window = {
      start: new Date(current.start.getTime() - days * DAY),
      end: current.start,
    };
    const granularity: Granularity =
      days === 1 ? 'hour' : days <= MAX_DAILY ? 'day' : 'month';

    const [totals, previousTotals, series, top, payments, categories] =
      await Promise.all([
        this.totals(businessId, current),
        this.totals(businessId, previous),
        this.series(businessId, current, granularity, query.tzOffset),
        this.topProducts(businessId, current),
        this.prisma.$queryRaw<
          { method: string; amount: number; count: number }[]
        >(Prisma.sql`
        SELECT pay."method"::text AS "method", SUM(pay."amount")::float8 AS "amount", COUNT(*)::int AS "count"
        FROM "Payment" pay JOIN "Sale" s ON s."id" = pay."saleId"
        WHERE s."businessId" = ${businessId} AND s."status" = 'COMPLETED'
          AND pay."createdAt" >= ${current.start} AND pay."createdAt" < ${current.end}
        GROUP BY 1 ORDER BY 2 DESC`),
        this.prisma.$queryRaw<
          {
            categoryId: string | null;
            name: string | null;
            units: number;
            revenue: number;
          }[]
        >(Prisma.sql`
        SELECT COALESCE(pc."id", c."id") AS "categoryId", COALESCE(pc."name", c."name") AS "name",
               SUM(i."quantity")::int AS "units",
               SUM(i."quantity" * i."unitPrice")::float8 AS "revenue"
        FROM "SaleItem" i
        JOIN "Sale" s ON s."id" = i."saleId"
        JOIN "Variant" v ON v."id" = i."variantId"
        JOIN "Product" p ON p."id" = v."productId"
        LEFT JOIN "Category" c ON c."id" = p."categoryId"
        -- Lo de una subcategoría suma a su categoría principal: "Bodies" junta manga larga, corta, etc.
        LEFT JOIN "Category" pc ON pc."id" = c."parentId"
        WHERE s."businessId" = ${businessId} AND s."status" = 'COMPLETED'
          AND s."date" >= ${current.start} AND s."date" < ${current.end}
        GROUP BY 1, 2 ORDER BY "revenue" DESC`),
      ]);

    return {
      from: query.from,
      to: query.to,
      days,
      granularity,
      totals,
      previous: previousTotals,
      series: fillSeries(series, current, granularity, shift),
      topProducts: top,
      payments,
      categories,
    };
  }

  /** Lo vendido (aunque falte cobrar), lo cobrado en el período (incluye saldos de ventas anteriores) y el costo. */
  private async totals(businessId: string, { start, end }: Window) {
    const [row] = await this.prisma.$queryRaw<
      {
        count: number;
        total: number;
        units: number;
        cost: number;
        collected: number;
      }[]
    >(Prisma.sql`
      WITH sales AS (
        SELECT s."id", s."total" FROM "Sale" s
        WHERE s."businessId" = ${businessId} AND s."status" = 'COMPLETED' AND s."date" >= ${start} AND s."date" < ${end}
      )
      SELECT (SELECT COUNT(*) FROM sales)::int AS "count",
             (SELECT COALESCE(SUM("total"), 0) FROM sales)::float8 AS "total",
             (SELECT COALESCE(SUM(i."quantity"), 0) FROM "SaleItem" i JOIN sales ON sales."id" = i."saleId")::int AS "units",
             (SELECT COALESCE(SUM(i."quantity" * i."unitCost"), 0) FROM "SaleItem" i JOIN sales ON sales."id" = i."saleId")::float8 AS "cost",
             (SELECT COALESCE(SUM(pay."amount"), 0) FROM "Payment" pay JOIN "Sale" s ON s."id" = pay."saleId"
               WHERE s."businessId" = ${businessId} AND s."status" = 'COMPLETED'
                 AND pay."createdAt" >= ${start} AND pay."createdAt" < ${end})::float8 AS "collected"`);
    // `cost` y `profit` no le llegan al vendedor (HideCostsInterceptor).
    return { ...row, profit: row.total - row.cost };
  }

  private series(
    businessId: string,
    { start, end }: Window,
    granularity: Granularity,
    tzOffset: number,
  ) {
    const format =
      granularity === 'hour'
        ? 'HH24'
        : granularity === 'day'
          ? 'YYYY-MM-DD'
          : 'YYYY-MM';
    return this.prisma.$queryRaw<
      { key: string; count: number; total: number }[]
    >(Prisma.sql`
      SELECT to_char(s."date" - make_interval(mins => ${tzOffset}::int), ${format}) AS "key",
             COUNT(*)::int AS "count",
             SUM(s."total")::float8 AS "total"
      FROM "Sale" s
      WHERE s."businessId" = ${businessId} AND s."status" = 'COMPLETED' AND s."date" >= ${start} AND s."date" < ${end}
      GROUP BY 1 ORDER BY 1`);
  }

  /** Los más vendidos del período, con lo que queda de cada talle y color para saber qué reponer. */
  private async topProducts(businessId: string, { start, end }: Window) {
    const products = await this.prisma.$queryRaw<
      {
        productId: string;
        name: string;
        units: number;
        revenue: number;
        image: string | null;
      }[]
    >(Prisma.sql`
      SELECT p."id" AS "productId", p."name",
             SUM(i."quantity")::int AS "units",
             SUM(i."quantity" * i."unitPrice")::float8 AS "revenue",
             (SELECT img."key" FROM "ProductImage" img WHERE img."productId" = p."id" ORDER BY img."position" LIMIT 1) AS "image"
      FROM "SaleItem" i
      JOIN "Sale" s ON s."id" = i."saleId"
      JOIN "Variant" v ON v."id" = i."variantId"
      JOIN "Product" p ON p."id" = v."productId"
      WHERE s."businessId" = ${businessId} AND s."status" = 'COMPLETED' AND s."date" >= ${start} AND s."date" < ${end}
      GROUP BY p."id", p."name"
      ORDER BY "units" DESC, "revenue" DESC
      LIMIT ${TOP_LIMIT}`);
    if (products.length === 0) return [];

    // Variantes activas (aunque no se hayan vendido: también cuentan para lo que queda) y las desactivadas que se vendieron.
    const variants = await this.prisma.$queryRaw<
      {
        id: string;
        productId: string;
        size: string;
        color: string;
        stock: number;
        minStock: number;
        units: number;
      }[]
    >(Prisma.sql`
      SELECT v."id", v."productId", v."size", v."color", v."stock", v."minStock", COALESCE(sold."units", 0)::int AS "units"
      FROM "Variant" v
      LEFT JOIN (
        SELECT i."variantId", SUM(i."quantity") AS "units"
        FROM "SaleItem" i JOIN "Sale" s ON s."id" = i."saleId"
        WHERE s."businessId" = ${businessId} AND s."status" = 'COMPLETED' AND s."date" >= ${start} AND s."date" < ${end}
        GROUP BY i."variantId"
      ) sold ON sold."variantId" = v."id"
      WHERE v."productId" IN (${Prisma.join(products.map((product) => product.productId))})
        AND (v."isActive" OR sold."units" > 0)
      ORDER BY "units" DESC, v."color", v."size"`);

    return products.map(({ image, ...product }) => {
      const own = variants
        .filter((variant) => variant.productId === product.productId)
        .map((variant) => ({
          id: variant.id,
          size: variant.size,
          color: variant.color,
          stock: variant.stock,
          minStock: variant.minStock,
          units: variant.units,
        }));
      return {
        ...product,
        thumbUrl: image ? this.storage.url(thumbKey(image)) : null,
        // Lo que queda nunca suma negativos: una sobreventa sin revisar no "descuenta" de otro talle.
        stock: own.reduce(
          (sum, variant) => sum + Math.max(variant.stock, 0),
          0,
        ),
        variants: own,
      };
    });
  }
}

/** Medianoche de un día local, en UTC. */
function localDay(ymd: string, shift: number) {
  const [year, month, day] = ymd.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day) + shift);
  // `Date.UTC` acepta 2026-02-31 y lo pasa a marzo: se rechaza para que el período sea el que se pidió.
  const check = new Date(date.getTime() - shift);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new BadRequestException(`La fecha ${ymd} no existe`);
  }
  return date;
}

/** Completa los tramos sin ventas para que el gráfico no tenga huecos. */
function fillSeries(
  rows: { key: string; count: number; total: number }[],
  { start, end }: Window,
  granularity: Granularity,
  shift: number,
) {
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const keys: string[] = [];
  if (granularity === 'hour') {
    for (let hour = 0; hour < 24; hour++)
      keys.push(String(hour).padStart(2, '0'));
  } else if (granularity === 'day') {
    for (let time = start.getTime(); time < end.getTime(); time += DAY)
      keys.push(new Date(time - shift).toISOString().slice(0, 10));
  } else {
    const first = new Date(start.getTime() - shift);
    const last = new Date(end.getTime() - shift - 1);
    for (
      let year = first.getUTCFullYear(), month = first.getUTCMonth();
      year * 12 + month <= last.getUTCFullYear() * 12 + last.getUTCMonth();
      month++
    ) {
      if (month === 12) {
        month = 0;
        year++;
      }
      keys.push(`${year}-${String(month + 1).padStart(2, '0')}`);
    }
  }
  return keys.map((key) => byKey.get(key) ?? { key, count: 0, total: 0 });
}

@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  // El vendedor lo ve sin costos (HideCostsInterceptor).
  @MinRole(Role.SELLER)
  @Get('dashboard')
  dashboard(@BusinessId() businessId: string) {
    return this.reports.dashboard(businessId);
  }

  // El vendedor lo ve sin costos ni ganancias (HideCostsInterceptor).
  @MinRole(Role.SELLER)
  @Get('sales')
  sales(@BusinessId() businessId: string, @Query() query: SalesReportQueryDto) {
    return this.reports.sales(businessId, query);
  }
}
