import type { PrismaClient } from '@prisma/client';

/**
 * IN and OUT: what a plain tap in / tap out is called. Every tenant has both (kind DEFAULT). The
 * migration made them for the tenants that existed then; any tenant made later gets them here, the
 * first time its activities are read (Settings, tablet sync, Hours). The unique (tenantId, code)
 * index makes that safe to run any number of times, from any number of requests at once.
 */
export const DEFAULT_ACTIVITIES = [
  { code: 'in', name: 'IN', sortOrder: 0 },
  { code: 'out', name: 'OUT', sortOrder: 1 },
] as const;

export type DefaultCode = (typeof DEFAULT_ACTIVITIES)[number]['code'];

type Db = Pick<PrismaClient, 'activity'>;

/** Creates whichever of IN / OUT the tenant is missing. Returns true when it created something. */
export async function ensureDefaultActivities(prisma: Db, tenantId: string): Promise<boolean> {
  const have = await prisma.activity.findMany({
    where: { tenantId, kind: 'DEFAULT' },
    select: { code: true },
  });
  const missing = DEFAULT_ACTIVITIES.filter((d) => !have.some((h) => h.code === d.code));
  if (missing.length === 0) return false;
  await prisma.activity.createMany({
    data: missing.map((d) => ({
      tenantId,
      code: d.code,
      kind: 'DEFAULT' as const,
      name: d.name,
      defaultName: d.name,
      sortOrder: d.sortOrder,
    })),
    skipDuplicates: true,
  });
  return true;
}

/** The current IN / OUT names of a tenant ("IN" / "OUT" until the owner renames them). */
export async function defaultLabels(prisma: Db, tenantId: string): Promise<{ in: string; out: string }> {
  await ensureDefaultActivities(prisma, tenantId);
  const rows = await prisma.activity.findMany({
    where: { tenantId, kind: 'DEFAULT' },
    select: { code: true, name: true },
  });
  return {
    in: rows.find((r) => r.code === 'in')?.name ?? 'IN',
    out: rows.find((r) => r.code === 'out')?.name ?? 'OUT',
  };
}

/**
 * Stable code from a name: "Coffee break!" -> "coffee-break". Letters and digits only (accents
 * dropped); "activity" when nothing is left (e.g. an emoji-only name).
 */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || 'activity';
}

/** `base`, or base-2, base-3 ... whichever is free. "in" / "out" are always taken (the defaults). */
export function uniqueCode(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (const d of DEFAULT_ACTIVITIES) used.add(d.code);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const code = `${base}-${n}`;
    if (!used.has(code)) return code;
  }
}
