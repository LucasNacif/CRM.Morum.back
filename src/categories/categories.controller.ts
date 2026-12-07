import {
  BadRequestException,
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
import {
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { BusinessId, MinRole } from '../common/business.js';
import { Prisma, Role } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export class CategoryDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;

  /** Categoría a la que pertenece, si es una subcategoría. `null` la vuelve principal. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  parentId?: string | null;
}

@Controller('categories')
export class CategoriesController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Lista plana: las principales tienen `parentId` nulo y las subcategorías, el de su categoría. Primero las
   * principales y después las subcategorías, cada grupo por nombre.
   */
  @MinRole(Role.SELLER)
  @Get()
  list(@BusinessId() businessId: string) {
    return this.prisma.category.findMany({
      where: { businessId },
      orderBy: [{ parentId: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }],
      include: { _count: { select: { products: true, children: true } } },
    });
  }

  @Post()
  async create(@BusinessId() businessId: string, @Body() dto: CategoryDto) {
    await this.assertParent(businessId, dto.parentId);
    return this.unique(() =>
      this.prisma.category.create({
        data: { name: dto.name, parentId: dto.parentId ?? null, businessId },
      }),
    );
  }

  @Patch(':id')
  async update(
    @BusinessId() businessId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CategoryDto,
  ) {
    const category = await this.prisma.category.findFirst({
      where: { id, businessId },
      include: { _count: { select: { children: true } } },
    });
    if (!category) throw new NotFoundException('No se encontró la categoría');
    if (dto.parentId !== undefined && dto.parentId !== category.parentId) {
      if (dto.parentId === id)
        throw new BadRequestException(
          'Una categoría no puede estar dentro de sí misma',
        );
      if (dto.parentId && category._count.children > 0) {
        throw new BadRequestException(
          'Una categoría con subcategorías no puede pasar a ser subcategoría',
        );
      }
      await this.assertParent(businessId, dto.parentId);
    }
    return this.unique(() =>
      this.prisma.category.update({
        where: { id },
        data: {
          name: dto.name,
          ...(dto.parentId !== undefined && { parentId: dto.parentId }),
        },
      }),
    );
  }

  // Se borran también sus subcategorías, y los productos de todas quedan sin categoría (onDelete: SetNull).
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @BusinessId() businessId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { count } = await this.prisma.category.deleteMany({
      where: { id, businessId },
    });
    if (count === 0) throw new NotFoundException('No se encontró la categoría');
  }

  /** Solo dos niveles: la categoría padre tiene que ser de este negocio y ser principal. */
  private async assertParent(businessId: string, parentId?: string | null) {
    if (!parentId) return;
    const parent = await this.prisma.category.findFirst({
      where: { id: parentId, businessId },
    });
    if (!parent) throw new NotFoundException('No se encontró la categoría');
    if (parent.parentId)
      throw new BadRequestException(
        'Una subcategoría no puede tener subcategorías',
      );
  }

  private async unique<T>(query: () => Promise<T>) {
    try {
      return await query();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Ya existe una categoría con ese nombre en el mismo lugar',
        );
      }
      throw error;
    }
  }
}
