import { describe, expect, it } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { withoutCosts } from './hide-costs.interceptor.js';

describe('withoutCosts', () => {
  it('saca los costos en cualquier nivel y deja el resto', () => {
    const date = new Date('2026-11-10T12:00:00Z');
    const price = new Prisma.Decimal('1500.50');
    const result = withoutCosts({
      items: [{ unitPrice: price, unitCost: '800', variant: { cost: '800', price, stock: 2 } }],
      stock: { units: 3, costValue: 10, retailValue: 20 },
      salesMonth: { total: 100, profit: 40 },
      date,
    }) as Record<string, any>;

    expect(result.items[0]).toEqual({ unitPrice: price, variant: { price, stock: 2 } });
    expect(result.stock).toEqual({ units: 3, retailValue: 20 });
    expect(result.salesMonth).toEqual({ total: 100 });
    // Los valores que no son objetos planos se devuelven tal cual.
    expect(result.date).toBe(date);
    expect(result.items[0].unitPrice).toBe(price);
  });
});
