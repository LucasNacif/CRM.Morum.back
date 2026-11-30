import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import { Role } from '../generated/prisma/client.js';
import type { BusinessRequest } from './business.js';

/** Campos que revelan lo que se pagó o lo que se gana. */
const COST_KEYS = new Set(['cost', 'unitCost', 'landedCost', 'costValue', 'profit']);

/** Copia la respuesta sin los campos de costo. Solo recorre objetos planos y arrays: Decimal, Date, etc. quedan igual. */
export function withoutCosts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutCosts);
  if (value === null || typeof value !== 'object') return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !COST_KEYS.has(key))
      .map(([key, item]) => [key, withoutCosts(item)]),
  );
}

/**
 * El vendedor no ve costos ni ganancias. Se resuelve en un solo lugar, sobre la respuesta, para que
 * ninguna ruta nueva los filtre sin querer.
 */
@Injectable()
export class HideCostsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<BusinessRequest>();
    if (req.role !== Role.SELLER) return next.handle();
    return next.handle().pipe(map(withoutCosts));
  }
}
