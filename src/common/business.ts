import {
  BadRequestException,
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Role } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { IS_PUBLIC_KEY, type AuthUser } from './decorators.js';

export type BusinessRequest = Request & { user?: AuthUser; businessId?: string; role?: Role };

const RANK: Record<Role, number> = { SELLER: 0, ADMIN: 1, OWNER: 2 };
/** Cada rol incluye lo que puede hacer el anterior: el dueño puede todo lo del administrador. */
export const hasRole = (role: Role, min: Role) => RANK[role] >= RANK[min];

const MIN_ROLE_KEY = 'minRole';
/**
 * Rol mínimo para usar la ruta dentro del negocio. Sin este decorador hace falta ser administrador:
 * así una ruta nueva nace cerrada para el vendedor y hay que abrirla a propósito.
 */
export const MinRole = (role: Role) => SetMetadata(MIN_ROLE_KEY, role);

const WITHOUT_BUSINESS_KEY = 'withoutBusiness';
/** La ruta es de la cuenta y no de un negocio (login, mis datos): se ignora el header `X-Business`. */
export const WithoutBusiness = () => SetMetadata(WITHOUT_BUSINESS_KEY, true);

/**
 * Lee el negocio activo del encabezado `X-Business` y verifica que el usuario sea miembro, con un rol
 * suficiente para la ruta. Corre después de `JwtAuthGuard`, así que el usuario ya está identificado.
 * Si no viene el header, las rutas que lo necesitan lo rechazan al pedirlo con `@BusinessId()`.
 */
@Injectable()
export class BusinessGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(WITHOUT_BUSINESS_KEY, targets)) return true;

    const req = context.switchToHttp().getRequest<BusinessRequest>();
    const header = req.headers['x-business'];
    if (typeof header !== 'string' || header === '') return true;
    if (!req.user) throw new UnauthorizedException('Sesión no iniciada');

    const membership = await this.prisma.membership.findUnique({
      where: { userId_businessId: { userId: req.user.id, businessId: header } },
      select: { role: true },
    });
    // Mismo error para un negocio ajeno que para uno inexistente: no se revela qué negocios hay.
    if (!membership) throw new ForbiddenException('No tenés acceso a este emprendimiento');

    const min = this.reflector.getAllAndOverride<Role | undefined>(MIN_ROLE_KEY, targets) ?? Role.ADMIN;
    if (!hasRole(membership.role, min)) throw new ForbiddenException('Tu usuario no tiene permiso para hacer esto');

    req.businessId = header;
    req.role = membership.role;
    return true;
  }
}

/** Id del negocio activo. Toda consulta de datos del negocio se filtra con este valor. */
export const BusinessId = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  const businessId = ctx.switchToHttp().getRequest<BusinessRequest>().businessId;
  if (!businessId) throw new BadRequestException('Falta indicar el emprendimiento');
  return businessId;
});

/** Rol del usuario en el negocio activo. */
export const CurrentRole = createParamDecorator((_: unknown, ctx: ExecutionContext): Role => {
  const role = ctx.switchToHttp().getRequest<BusinessRequest>().role;
  if (!role) throw new BadRequestException('Falta indicar el emprendimiento');
  return role;
});
