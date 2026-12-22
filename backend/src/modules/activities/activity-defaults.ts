import type { PrismaClient } from '@prisma/client';
import type { PlaceConfig } from '../place-types/place-types';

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

/** What someone at work can pick when they tap again. Every place can change them; the codes stay. */
export const DEFAULT_STAFF_BREAKS = [
  { code: 'staff-lunch', name: 'Lunch', paid: false, minMinutes: 60, maxMinutes: null },
  { code: 'staff-coffee-break', name: 'Coffee break', paid: true, minMinutes: null, maxMinutes: 15 },
  { code: 'staff-work-outside', name: 'Work outside', paid: true, minMinutes: null, maxMinutes: null },
  { code: 'staff-personal-errand', name: 'Personal errand', paid: false, minMinutes: null, maxMinutes: null },
] as const;

/** Places with a staff break list: those with staff, and time clocks, where everyone is staff. */
export const hasStaffBreaks = (place: PlaceConfig): boolean =>
  place.features.staffHours || place.group === 'time-clock';

/**
 * Makes the default staff breaks, once per place. At a time clock without separate staff they start
 * removed, so a list its people already use doesn't change until the owner brings them back.
 */
export async function ensureStaffBreaks(prisma: Db, tenantId: string, place: PlaceConfig): Promise<void> {
  const all = await prisma.activity.findMany({
    where: { tenantId },
    select: { code: true, name: true, kind: true, forStaff: true },
  });
  if (all.some((a) => a.forStaff)) return;
  const codes = all.map((a) => a.code);
  const inOut = all.filter((a) => a.kind === 'DEFAULT').map((a) => a.name.trim().toLowerCase());
  await prisma.activity.createMany({
    data: DEFAULT_STAFF_BREAKS.map((d, i) => ({
      ...d,
      tenantId,
      // The place may have an activity of its own called "Staff lunch".
      code: uniqueCode(d.code, codes),
      kind: 'CUSTOM' as const,
      forStaff: true,
      sortOrder: i,
      archivedAt: place.features.staffHours && !inOut.includes(d.name.toLowerCase()) ? null : new Date(),
    })),
    skipDuplicates: true,
  });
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
