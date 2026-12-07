import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../common/pagination.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
// Los formularios mandan '' cuando el campo queda vacío: se trata como "no enviado".
const emptyToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === ''
    ? undefined
    : trim({ value });
const toBoolean = ({ value }: { value: unknown }) =>
  value === true || value === 'true';

// Solo dígitos: es lo que cualquier lector lee sin configurarlo, y cubre los códigos de fábrica (EAN/UPC).
const BARCODE_PATTERN = /^\d{4,20}$/;
const BARCODE_MESSAGE =
  'Código de barras inválido. Solo números (4 a 20 dígitos)';

export class CreateVariantDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  size: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  color: string;

  /** Si no se envía se asigna el siguiente código interno. Sirve para cargar un código de fábrica. */
  @IsOptional()
  @Transform(emptyToUndefined)
  @Matches(BARCODE_PATTERN, { message: BARCODE_MESSAGE })
  barcode?: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  cost: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minStock?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  initialStock?: number;
}

export class UpdateVariantDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  size?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  color?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(BARCODE_PATTERN, { message: BARCODE_MESSAGE })
  barcode?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  cost?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minStock?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateProductDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  brand?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CreateVariantDto)
  variants?: CreateVariantDto[];
}

export class UpdateProductDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  brand?: string;

  /** `null` deja el producto sin categoría. */
  @IsOptional()
  @Transform(({ value }) => (value === '' ? null : value))
  @IsUUID()
  categoryId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;
}

export class ProductsQueryDto extends PaginationDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  search?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  /** Con los desactivados también. Lo reemplaza `status`, pero se sigue aceptando. */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  includeInactive?: boolean;

  /** Activos (el valor por defecto), solo los desactivados o todos. */
  @IsOptional()
  @IsIn(['active', 'inactive', 'all'])
  status?: 'active' | 'inactive' | 'all';

  /** Solo los productos que entraron en esta compra. */
  @IsOptional()
  @IsUUID()
  purchaseId?: string;

  /** Solo los productos que todavía no tienen ninguna foto. */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  withoutImages?: boolean;
}

export class VariantsQueryDto extends PaginationDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  search?: string;

  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  lowStock?: boolean;
}

export class SetPriceDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price: number;
}

export class BulkPricesDto {
  /** Sin categoría se aplica a todos los productos activos del emprendimiento. */
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID()
  categoryId?: string;

  /** Porcentaje de aumento (negativo para bajar). */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-90)
  @Max(1000)
  percent: number;

  /** Múltiplo al que se redondea hacia arriba (0 = sin redondeo). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  roundTo?: number;

  /** false o ausente: solo vista previa. */
  @IsOptional()
  @IsBoolean()
  apply?: boolean;
}
