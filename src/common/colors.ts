import type { Tx } from '../prisma/prisma.service.js';

/** "Único" era lo que se cargaba cuando la prenda no tenía color. Ahora es "sin color": vacío. */
const LEGACY_NO_COLOR = ['único', 'unico'];

export function normalizeColor(value: string) {
  const color = value.trim();
  return LEGACY_NO_COLOR.includes(color.toLocaleLowerCase('es')) ? '' : color;
}

/**
 * Pasa cada color a cómo está escrito en la lista del negocio ("negro" → "Negro") y agrega a la lista los que
 * no estén. El front elige de la lista, pero la versión vieja de la PWA todavía manda texto libre.
 */
export async function resolveColors(tx: Tx, businessId: string, colors: string[]) {
  const existing = await tx.color.findMany({ where: { businessId }, select: { name: true } });
  const byKey = new Map(existing.map(({ name }) => [name.toLocaleLowerCase('es'), name]));
  const missing = new Map<string, string>();
  for (const raw of colors) {
    const color = normalizeColor(raw);
    const key = color.toLocaleLowerCase('es');
    if (color && !byKey.has(key) && !missing.has(key)) missing.set(key, color);
  }
  if (missing.size) {
    await tx.color.createMany({
      data: [...missing.values()].map((name) => ({ name, businessId })),
      skipDuplicates: true,
    });
    for (const [key, name] of missing) byKey.set(key, name);
  }
  return (raw: string) => {
    const color = normalizeColor(raw);
    return color ? (byKey.get(color.toLocaleLowerCase('es')) ?? color) : '';
  };
}
