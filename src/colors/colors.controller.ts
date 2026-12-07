import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { BusinessId, MinRole } from '../common/business.js';
import { normalizeColor } from '../common/colors.js';
import { Role } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export class ColorDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name: string;
}

/** Colores que se eligen al cargar variantes. `Variant.color` guarda el nombre: al renombrar se actualizan. */
@Controller('colors')
export class ColorsController {
  constructor(private readonly prisma: PrismaService) {}

  /** Con cuántas variantes activas usan cada color, para avisar antes de borrar. */
  @MinRole(Role.SELLER)
  @Get()
  async list(@BusinessId() businessId: string) {
    const [colors, usage] = await Promise.all([
      this.prisma.color.findMany({ where: { businessId }, orderBy: { name: 'asc' } }),
      this.prisma.variant.groupBy({
        by: ['color'],
        where: { isActive: true, product: { businessId } },
        _count: { _all: true },
      }),
    ]);
    const count = new Map(usage.map((row) => [row.color, row._count._all]));
    return colors.map((color) => ({ ...color, variants: count.get(color.name) ?? 0 }));
  }

  @Post()
  async create(@BusinessId() businessId: string, @Body() dto: ColorDto) {
    const name = this.validName(dto.name);
    await this.assertFree(businessId, name);
    return this.prisma.color.create({ data: { name, businessId } });
  }

  /** Renombrar también cambia las variantes y fotos de ese color: así se corrige un nombre mal escrito. */
  @Patch(':id')
  async update(
    @BusinessId() businessId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ColorDto,
  ) {
    const color = await this.find(businessId, id);
    const name = this.validName(dto.name);
    if (name === color.name) return color;
    await this.assertFree(businessId, name, id);
    return this.prisma.$transaction(async (tx) => {
      const products = { businessId };
      // Si un producto ya tiene el mismo talle en el color nuevo, se juntarían dos variantes: no se permite.
      const moving = await tx.variant.findMany({
        where: { color: color.name, product: products },
        select: { productId: true, size: true },
      });
      const clash = moving.length
        ? await tx.variant.findFirst({
            where: {
              color: { equals: name, mode: 'insensitive' },
              OR: moving.map(({ productId, size }) => ({ productId, size })),
            },
            select: { size: true, product: { select: { name: true } } },
          })
        : null;
      if (clash) throw new ConflictException(`${clash.product.name} ya tiene el talle ${clash.size} en ${name}`);
      await tx.variant.updateMany({ where: { color: color.name, product: products }, data: { color: name } });
      await tx.productImage.updateMany({ where: { color: color.name, product: products }, data: { color: name } });
      return tx.color.update({ where: { id }, data: { name } });
    });
  }

  /** Se saca de la lista. Las variantes que ya lo usan lo conservan. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@BusinessId() businessId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.find(businessId, id);
    await this.prisma.color.delete({ where: { id } });
  }

  private async find(businessId: string, id: string) {
    const color = await this.prisma.color.findFirst({ where: { id, businessId } });
    if (!color) throw new NotFoundException('No se encontró el color');
    return color;
  }

  private validName(raw: string) {
    const name = normalizeColor(raw);
    if (!name) throw new ConflictException('"Sin color" ya existe: no hace falta agregarlo');
    return name;
  }

  private async assertFree(businessId: string, name: string, exceptId?: string) {
    const taken = await this.prisma.color.findFirst({
      where: { businessId, name: { equals: name, mode: 'insensitive' }, ...(exceptId && { id: { not: exceptId } }) },
    });
    if (taken) throw new ConflictException(`Ya existe el color ${taken.name}`);
  }
}
