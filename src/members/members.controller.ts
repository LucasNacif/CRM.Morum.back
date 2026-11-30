import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import bcrypt from 'bcryptjs';
import { BusinessId, CurrentRole, hasRole } from '../common/business.js';
import { CurrentUser, type AuthUser } from '../common/decorators.js';
import { Role } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export class AddMemberDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.toLowerCase().trim() : value))
  @IsEmail()
  email: string;

  @IsEnum(Role)
  role: Role;

  /** Solo para un usuario nuevo: si el email ya tiene cuenta, entra con la suya. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsString()
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(8, { message: 'La contraseña debe tener al menos 8 caracteres' })
  @MaxLength(100)
  password?: string;
}

export class UpdateMemberDto {
  @IsEnum(Role)
  role: Role;
}

const memberSelect = {
  role: true,
  createdAt: true,
  user: { select: { id: true, name: true, email: true } },
} as const;

type MemberRow = { role: Role; createdAt: Date; user: { id: string; name: string; email: string } };
const present = ({ user, ...member }: MemberRow) => ({ ...user, ...member });

@Injectable()
export class MembersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(businessId: string) {
    const members = await this.prisma.membership.findMany({
      where: { businessId, user: { isActive: true } },
      select: memberSelect,
      orderBy: { createdAt: 'asc' },
    });
    return members.map(present);
  }

  /**
   * Suma a alguien al negocio. Si el email ya tiene cuenta (por ejemplo, porque tiene su propio
   * emprendimiento) se usa esa; si no, se crea con el nombre y la contraseña que se cargan acá.
   */
  async add(businessId: string, actorRole: Role, dto: AddMemberDto) {
    this.assertCanGrant(actorRole, dto.role);
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });

    if (existing?.isActive) {
      const already = await this.prisma.membership.findUnique({
        where: { userId_businessId: { userId: existing.id, businessId } },
      });
      if (already) throw new ConflictException('Esa persona ya es parte del emprendimiento');
      const member = await this.prisma.membership.create({
        data: { userId: existing.id, businessId, role: dto.role },
        select: memberSelect,
      });
      return present(member);
    }

    if (!dto.name || !dto.password) {
      throw new BadRequestException('Ese email no tiene cuenta: cargá su nombre y una contraseña');
    }
    const passwordHash = await bcrypt.hash(dto.password, 12);
    return this.prisma.$transaction(async (tx) => {
      // Un email dado de baja se vuelve a usar con los datos nuevos.
      const user = existing
        ? await tx.user.update({ where: { id: existing.id }, data: { name: dto.name!, passwordHash, isActive: true } })
        : await tx.user.create({ data: { email: dto.email, name: dto.name!, passwordHash } });
      const member = await tx.membership.upsert({
        where: { userId_businessId: { userId: user.id, businessId } },
        update: { role: dto.role },
        create: { userId: user.id, businessId, role: dto.role },
        select: memberSelect,
      });
      return present(member);
    });
  }

  async updateRole(businessId: string, actor: { id: string; role: Role }, userId: string, role: Role) {
    if (userId === actor.id) throw new BadRequestException('No podés cambiar tu propio rol');
    const target = await this.get(businessId, userId);
    this.assertCanManage(actor.role, target.role);
    this.assertCanGrant(actor.role, role);
    const member = await this.prisma.membership.update({
      where: { userId_businessId: { userId, businessId } },
      data: { role },
      select: memberSelect,
    });
    return present(member);
  }

  /**
   * Saca a alguien del negocio. Su cuenta y lo que registró (ventas, movimientos) quedan: solo deja
   * de tener acceso. Como nadie puede sacarse a sí mismo, siempre queda al menos un dueño.
   */
  async remove(businessId: string, actor: { id: string; role: Role }, userId: string) {
    if (userId === actor.id) throw new BadRequestException('No podés sacarte a vos del emprendimiento');
    const target = await this.get(businessId, userId);
    this.assertCanManage(actor.role, target.role);
    await this.prisma.membership.delete({ where: { userId_businessId: { userId, businessId } } });
  }

  private async get(businessId: string, userId: string) {
    const member = await this.prisma.membership.findUnique({ where: { userId_businessId: { userId, businessId } } });
    if (!member) throw new NotFoundException('Esa persona no es parte del emprendimiento');
    return member;
  }

  /** Nadie puede dar un rol mayor que el propio: un administrador no puede crear dueños. */
  private assertCanGrant(actorRole: Role, role: Role) {
    if (!hasRole(actorRole, role)) throw new ForbiddenException('No podés dar un rol mayor que el tuyo');
  }

  /** A un dueño solo lo toca otro dueño. */
  private assertCanManage(actorRole: Role, targetRole: Role) {
    if (!hasRole(actorRole, targetRole)) throw new ForbiddenException('Solo un dueño puede cambiar a otro dueño');
  }
}

/** Personas con acceso al emprendimiento activo y su rol. Solo administradores y dueños. */
@Controller('members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get()
  list(@BusinessId() businessId: string) {
    return this.members.list(businessId);
  }

  @Post()
  add(@BusinessId() businessId: string, @CurrentRole() role: Role, @Body() dto: AddMemberDto) {
    return this.members.add(businessId, role, dto);
  }

  @Patch(':userId')
  update(
    @BusinessId() businessId: string,
    @CurrentUser() user: AuthUser,
    @CurrentRole() role: Role,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateMemberDto,
  ) {
    return this.members.updateRole(businessId, { id: user.id, role }, userId, dto.role);
  }

  @HttpCode(204)
  @Delete(':userId')
  async remove(
    @BusinessId() businessId: string,
    @CurrentUser() user: AuthUser,
    @CurrentRole() role: Role,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    await this.members.remove(businessId, { id: user.id, role }, userId);
  }
}
