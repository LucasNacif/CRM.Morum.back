import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { BusinessId, MinRole } from '../common/business.js';
import { CurrentUser, type AuthUser } from '../common/decorators.js';
import { paginated, PaginationDto } from '../common/pagination.dto.js';
import { Delivery, MovementType, PaymentMethod, Prisma, SaleStatus, Role } from '../generated/prisma/client.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { StockService } from '../stock/stock.service.js';

const DAY = 24 * 60 * 60 * 1000;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);

export class SaleItemDto {
  @IsUUID()
  variantId: string;

  @IsInt()
  @Min(1)
  quantity: number;

  /** Precio especial para esta prenda. Si no se envía se usa el precio actual. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  unitPrice?: number;
}

export class CreateSaleDto {
  /**
   * Id generado por el celular. Si la venta ya llegó (un reintento tras un corte), se devuelve
   * la existente en lugar de registrarla dos veces.
   */
  @IsOptional()
  @IsUUID()
  id?: string;

  /**
   * Cuándo se cobró, si se hizo sin conexión y se sube después. La venta se registra aunque
   * alguna prenda quede con stock negativo, y queda marcada para revisar.
   */
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  soldAt?: Date;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => SaleItemDto)
  items: SaleItemDto[];

  /** Descuento en pesos sobre el subtotal. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount?: number;

  /**
   * Pagos del momento, uno por medio (ej. parte en efectivo y parte por transferencia).
   * Si suman menos que el total, la diferencia queda como saldo por cobrar. Sin pagos es fiado.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PaymentDto)
  payments?: PaymentDto[];

  /** Forma anterior de un solo pago; se mantiene para versiones viejas del front. */
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  paidAmount?: number;

  /** Días para cobrar el saldo. Obligatorio cuando paga una parte. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  dueInDays?: number;

  /** Si paga una parte: se la lleva (DELIVERED) o queda apartada (RESERVED). */
  @IsOptional()
  @IsEnum(Delivery)
  delivery?: Delivery;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  customerName?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  customerPhone?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class PaymentDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @IsEnum(PaymentMethod)
  method: PaymentMethod;
}

/** Prendas que se suman a una venta ya hecha, con su cobro opcional. */
export class AddItemsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SaleItemDto)
  items: SaleItemDto[];

  /** Lo que se cobra en el momento. Si no cubre lo agregado, queda como saldo. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PaymentDto)
  payments?: PaymentDto[];

  /** Días para cobrar el saldo, si la venta no tenía fecha acordada. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  dueInDays?: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  customerName?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  customerPhone?: string;
}

export class SalesQueryDto extends PaginationDto {
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;

  /** Solo las sobreventas sin revisar. */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  oversold?: boolean;
}

const saleInclude = {
  items: {
    include: {
      variant: {
        select: { barcode: true, size: true, color: true, stock: true, product: { select: { id: true, name: true } } },
      },
    },
  },
  payments: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.SaleInclude;

type DueStatus = 'overdue' | 'soon' | 'ok';

@Injectable()
export class SalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
  ) {}

  /** Arma los renglones con el precio (actual o especial) y el costo del momento. */
  private async priceItems(tx: Tx, businessId: string, requested: SaleItemDto[]) {
    const variantIds = requested.map((item) => item.variantId);
    if (new Set(variantIds).size !== variantIds.length) {
      throw new BadRequestException('Hay una prenda repetida en la venta');
    }
    const variants = await tx.variant.findMany({ where: { id: { in: variantIds }, product: { businessId } } });
    const byId = new Map(variants.map((variant) => [variant.id, variant]));
    const items = requested.map((item) => {
      const variant = byId.get(item.variantId);
      if (!variant) throw new NotFoundException('Una de las prendas ya no existe');
      return {
        variantId: variant.id,
        quantity: item.quantity,
        unitPrice: new Prisma.Decimal(item.unitPrice ?? variant.price),
        unitCost: variant.cost,
      };
    });
    const subtotal = items.reduce((sum, item) => sum.plus(item.unitPrice.times(item.quantity)), new Prisma.Decimal(0));
    return { items, subtotal };
  }

  /** Descuenta las prendas vendidas. Devuelve si alguna quedó en negativo (solo posible con `allowNegative`). */
  private async discountStock(
    tx: Tx,
    items: { variantId: string; quantity: number }[],
    sale: { id: string; number: number },
    userId: string,
    allowNegative = false,
  ) {
    let oversold = false;
    // Una prenda reservada también sale del stock: no se puede vender a otro.
    for (const item of items) {
      const movement = await this.stock.applyMovement(tx, {
        variantId: item.variantId,
        quantity: -item.quantity,
        type: MovementType.SALE,
        userId,
        saleId: sale.id,
        note: `Venta #${sale.number}`,
        allowNegative,
      });
      if (movement.stockAfter < 0) oversold = true;
    }
    return oversold;
  }

  async create(businessId: string, dto: CreateSaleDto, userId: string) {
    if (dto.id) {
      const existing = await this.prisma.sale.findUnique({ where: { id: dto.id }, include: saleInclude });
      if (existing) return this.alreadyRegistered(existing, businessId);
    }
    try {
      return await this.register(businessId, dto, userId);
    } catch (error) {
      // Dos reintentos de la misma venta a la vez: el segundo choca con el id y devuelve la del primero.
      if (dto.id && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.sale.findUnique({ where: { id: dto.id }, include: saleInclude });
        if (existing) return this.alreadyRegistered(existing, businessId);
      }
      throw error;
    }
  }

  private alreadyRegistered<T extends { businessId: string }>(sale: T, businessId: string) {
    if (sale.businessId !== businessId) throw new ConflictException('Ese id de venta ya está en uso');
    return sale;
  }

  private register(businessId: string, dto: CreateSaleDto, userId: string) {
    // Una venta con fecha propia se cobró sin conexión: la prenda ya se entregó.
    const offline = dto.soldAt !== undefined;
    if (dto.soldAt) {
      // Margen hacia adelante por relojes de celular desfasados.
      if (dto.soldAt.getTime() > Date.now() + 10 * 60_000) throw new BadRequestException('La fecha de la venta está en el futuro');
      if (dto.soldAt.getTime() < Date.now() - 90 * DAY) throw new BadRequestException('La venta tiene más de 90 días: cargala a mano');
    }
    const soldAt = dto.soldAt ?? new Date();

    return this.prisma.$transaction(async (tx) => {
      const { items, subtotal } = await this.priceItems(tx, businessId, dto.items);
      const discount = new Prisma.Decimal(dto.discount ?? 0);
      if (discount.greaterThan(subtotal)) {
        throw new BadRequestException('El descuento no puede superar el subtotal');
      }
      const total = subtotal.minus(discount);
      const payments = (
        dto.payments ?? (dto.paymentMethod ? [{ method: dto.paymentMethod, amount: dto.paidAmount ?? total.toNumber() }] : [])
      ).filter((payment) => payment.amount > 0);
      const paid = payments.reduce((sum, payment) => sum.plus(payment.amount), new Prisma.Decimal(0));
      if (paid.greaterThan(total)) throw new BadRequestException('Lo que paga no puede superar el total');

      const partial = paid.lessThan(total);
      if (partial && !dto.customerName) throw new BadRequestException('Si queda saldo, cargá el nombre del cliente');
      if (partial && !dto.dueInDays) throw new BadRequestException('Si queda saldo, indicá en cuántos días lo paga');

      // La fila del negocio queda bloqueada hasta el final: dos ventas no pueden tomar el mismo número.
      const { lastSaleNumber: number } = await tx.business.update({
        where: { id: businessId },
        data: { lastSaleNumber: { increment: 1 } },
        select: { lastSaleNumber: true },
      });

      const sale = await tx.sale.create({
        data: {
          id: dto.id,
          businessId,
          number,
          date: soldAt,
          offline,
          subtotal,
          discount,
          total,
          paidAmount: paid,
          dueDate: partial ? new Date(soldAt.getTime() + dto.dueInDays! * DAY) : null,
          delivery: partial ? (dto.delivery ?? Delivery.DELIVERED) : Delivery.DELIVERED,
          // Medio principal, para listados. Sin pagos (fiado) queda como "Otro".
          paymentMethod: payments[0]?.method ?? PaymentMethod.OTHER,
          customerName: dto.customerName,
          customerPhone: dto.customerPhone,
          note: dto.note,
          userId,
          items: { create: items },
          payments: {
            create: payments.map((payment) => ({ amount: payment.amount, method: payment.method, userId, createdAt: soldAt })),
          },
        },
      });
      const oversold = await this.discountStock(tx, items, sale, userId, offline);
      if (oversold) await tx.sale.update({ where: { id: sale.id }, data: { oversold: true } });
      return tx.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleInclude });
    });
  }

  /** Da por resuelta una sobreventa: se repuso, se le avisó al cliente o se corrigió el stock. */
  async reviewOversold(businessId: string, id: string) {
    const { count } = await this.prisma.sale.updateMany({
      where: { id, businessId, oversold: true, oversoldReviewedAt: null },
      data: { oversoldReviewedAt: new Date() },
    });
    if (count === 0) throw new ConflictException('La venta no tiene una sobreventa pendiente de revisar');
    return this.get(businessId, id);
  }

  /**
   * Suma prendas a una venta ya hecha (el cliente se lleva algo más). Lo agregado se cobra
   * en el momento, en uno o varios medios, o queda como saldo con fecha de cobro.
   */
  addItems(businessId: string, id: string, dto: AddItemsDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "Sale" WHERE "id" = ${id} AND "businessId" = ${businessId} FOR UPDATE`,
      );
      if (rows.length === 0) throw new NotFoundException('No se encontró la venta');
      const sale = await tx.sale.findUniqueOrThrow({ where: { id } });
      if (sale.status === SaleStatus.CANCELLED) throw new ConflictException('La venta está anulada');

      const { items, subtotal: added } = await this.priceItems(tx, businessId, dto.items);
      const payments = dto.payments ?? [];
      const paidNow = payments.reduce((sum, payment) => sum.plus(payment.amount), new Prisma.Decimal(0));
      const total = sale.total.plus(added);
      const paidAmount = sale.paidAmount.plus(paidNow);
      if (paidAmount.greaterThan(total)) throw new BadRequestException('Lo que paga supera lo que debe');

      const customerName = dto.customerName ?? sale.customerName;
      const pending = paidAmount.lessThan(total);
      let dueDate = sale.dueDate;
      if (pending && !dueDate) {
        if (!dto.dueInDays) throw new BadRequestException('Si queda saldo, indicá en cuántos días lo paga');
        dueDate = new Date(Date.now() + dto.dueInDays * DAY);
      }
      if (pending && !customerName) throw new BadRequestException('Si queda saldo, cargá el nombre del cliente');

      await tx.sale.update({
        where: { id },
        data: {
          subtotal: sale.subtotal.plus(added),
          total,
          paidAmount,
          dueDate,
          customerName,
          customerPhone: dto.customerPhone ?? sale.customerPhone,
          items: { create: items },
          payments: { create: payments.map((payment) => ({ amount: payment.amount, method: payment.method, userId })) },
        },
      });
      await this.discountStock(tx, items, sale, userId);
      return tx.sale.findUniqueOrThrow({ where: { id }, include: saleInclude });
    });
  }

  /** Registra un pago del saldo. No permite cobrar más de lo que se debe. */
  addPayment(businessId: string, id: string, dto: PaymentDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "Sale" WHERE "id" = ${id} AND "businessId" = ${businessId} FOR UPDATE`,
      );
      if (rows.length === 0) throw new NotFoundException('No se encontró la venta');
      const sale = await tx.sale.findUniqueOrThrow({ where: { id } });
      if (sale.status === SaleStatus.CANCELLED) throw new ConflictException('La venta está anulada');
      const balance = sale.total.minus(sale.paidAmount);
      if (balance.lessThanOrEqualTo(0)) throw new ConflictException('La venta ya está paga');
      if (balance.lessThan(dto.amount)) {
        throw new BadRequestException(`El saldo es de $${balance.toFixed(2)}: no se puede cobrar más`);
      }
      await tx.payment.create({ data: { saleId: id, amount: dto.amount, method: dto.method, userId } });
      await tx.sale.update({ where: { id }, data: { paidAmount: { increment: dto.amount } } });
      return tx.sale.findUniqueOrThrow({ where: { id }, include: saleInclude });
    });
  }

  /** Entrega una prenda que había quedado reservada. */
  async deliver(businessId: string, id: string) {
    const { count } = await this.prisma.sale.updateMany({
      where: { id, businessId, status: SaleStatus.COMPLETED, delivery: Delivery.RESERVED },
      data: { delivery: Delivery.DELIVERED },
    });
    if (count === 0) throw new ConflictException('La venta no tiene prendas reservadas para entregar');
    return this.get(businessId, id);
  }

  /** Anula la venta y devuelve las prendas al stock. Los pagos recibidos quedan registrados. */
  cancel(businessId: string, id: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      // El updateMany condicional evita anular dos veces si llegan dos pedidos a la vez.
      const { count } = await tx.sale.updateMany({
        where: { id, businessId, status: SaleStatus.COMPLETED },
        data: { status: SaleStatus.CANCELLED, cancelledAt: new Date() },
      });
      const sale = await tx.sale.findFirst({ where: { id, businessId }, include: saleInclude });
      if (!sale) throw new NotFoundException('No se encontró la venta');
      if (count === 0) throw new ConflictException('La venta ya estaba anulada');

      for (const item of sale.items) {
        await this.stock.applyMovement(tx, {
          variantId: item.variantId,
          quantity: item.quantity,
          type: MovementType.SALE_CANCEL,
          userId,
          saleId: sale.id,
          note: `Anulación de venta #${sale.number}`,
        });
      }
      return sale;
    });
  }

  async list(businessId: string, q: SalesQueryDto) {
    const where: Prisma.SaleWhereInput = {
      businessId,
      date: q.from || q.to ? { gte: q.from, lte: q.to } : undefined,
      ...(q.oversold && { oversold: true, oversoldReviewedAt: null }),
    };
    const [items, total] = await Promise.all([
      this.prisma.sale.findMany({
        where,
        orderBy: { date: 'desc' },
        skip: q.skip,
        take: q.pageSize,
        include: { _count: { select: { items: true } } },
      }),
      this.prisma.sale.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  /** Ventas con saldo por cobrar, de la que vence primero a la última. */
  async pending(businessId: string) {
    // Comparar dos columnas entre sí no se puede expresar con el where de Prisma.
    const rows = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT "id" FROM "Sale"
      WHERE "businessId" = ${businessId} AND "status" = 'COMPLETED' AND "paidAmount" < "total"
      ORDER BY "dueDate" ASC NULLS LAST, "date" ASC`);
    const ids = rows.map((row) => row.id);
    const [sales, settings] = await Promise.all([
      this.prisma.sale.findMany({ where: { id: { in: ids } }, include: { _count: { select: { items: true } } } }),
      this.prisma.settings.findUnique({ where: { businessId } }),
    ]);
    const alertDays = settings?.dueAlertDays ?? 3;
    const byId = new Map(sales.map((sale) => [sale.id, sale]));
    const now = Date.now();

    const items = ids.flatMap((id) => {
      const sale = byId.get(id);
      if (!sale) return [];
      const daysLeft = sale.dueDate ? Math.ceil((sale.dueDate.getTime() - now) / DAY) : null;
      const dueStatus: DueStatus =
        daysLeft === null ? 'ok' : sale.dueDate!.getTime() < now ? 'overdue' : daysLeft <= alertDays ? 'soon' : 'ok';
      return [{ ...sale, balance: sale.total.minus(sale.paidAmount), daysLeft, dueStatus }];
    });
    return {
      items,
      overdue: items.filter((item) => item.dueStatus === 'overdue').length,
      soon: items.filter((item) => item.dueStatus === 'soon').length,
      total: items.reduce((sum, item) => sum.plus(item.balance), new Prisma.Decimal(0)),
    };
  }

  async get(businessId: string, id: string) {
    const sale = await this.prisma.sale.findFirst({ where: { id, businessId }, include: saleInclude });
    if (!sale) throw new NotFoundException('No se encontró la venta');
    return sale;
  }
}

@Controller('sales')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @MinRole(Role.SELLER)
  @Get()
  list(@BusinessId() businessId: string, @Query() q: SalesQueryDto) {
    return this.sales.list(businessId, q);
  }

  @MinRole(Role.SELLER)
  @Get('pending')
  pending(@BusinessId() businessId: string) {
    return this.sales.pending(businessId);
  }

  @MinRole(Role.SELLER)
  @Get(':id')
  get(@BusinessId() businessId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.sales.get(businessId, id);
  }

  @MinRole(Role.SELLER)
  @Post()
  create(@BusinessId() businessId: string, @Body() dto: CreateSaleDto, @CurrentUser() user: AuthUser) {
    return this.sales.create(businessId, dto, user.id);
  }

  @MinRole(Role.SELLER)
  @HttpCode(200)
  @Post(':id/payments')
  addPayment(
    @BusinessId() businessId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PaymentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.sales.addPayment(businessId, id, dto, user.id);
  }

  @MinRole(Role.SELLER)
  @HttpCode(200)
  @Post(':id/items')
  addItems(
    @BusinessId() businessId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddItemsDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.sales.addItems(businessId, id, dto, user.id);
  }

  @MinRole(Role.SELLER)
  @HttpCode(200)
  @Post(':id/deliver')
  deliver(@BusinessId() businessId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.sales.deliver(businessId, id);
  }

  @HttpCode(200)
  @Post(':id/oversold-reviewed')
  reviewOversold(@BusinessId() businessId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.sales.reviewOversold(businessId, id);
  }

  @HttpCode(200)
  @Post(':id/cancel')
  cancel(@BusinessId() businessId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.sales.cancel(businessId, id, user.id);
  }
}
