import { Prisma } from '@prisma/client';

/** In-memory stand-in for prisma.activity, just enough for the activities rules (tests only). */
export type FakeActivity = {
  id: string;
  tenantId: string;
  code: string;
  kind: 'DEFAULT' | 'CUSTOM';
  name: string;
  defaultName: string | null;
  sortOrder: number;
  archivedAt: Date | null;
  createdById: string | null;
  forStaff: boolean;
  pictureVersion: string | null;
  icon: string | null;
  color: string | null;
  paid: boolean;
  minMinutes: number | null;
  maxMinutes: number | null;
  createdAt: Date;
  updatedAt: Date;
};

function matches(row: FakeActivity, where: Record<string, any> = {}): boolean {
  return Object.entries(where).every(([key, want]) => {
    const have = (row as any)[key];
    if (want === null) return have === null;
    if (want && typeof want === 'object' && !(want instanceof Date)) {
      if ('not' in want) return have !== want.not;
      if ('in' in want) return want.in.includes(have);
      return true;
    }
    return have === want;
  });
}

const KIND_ORDER = { DEFAULT: 0, CUSTOM: 1 };

export function fakeActivityPrisma(seed: Partial<FakeActivity>[] = []) {
  let next = 1;
  let clock = Date.parse('2026-12-21T00:00:00Z');
  const tick = () => new Date((clock += 1000));
  const rows: FakeActivity[] = [];
  const add = (data: Partial<FakeActivity>): FakeActivity => {
    if (rows.some((r) => r.tenantId === (data.tenantId ?? 't1') && r.code === data.code)) {
      throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
    }
    const at = tick();
    const row: FakeActivity = {
      id: `a${next++}`,
      tenantId: 't1',
      code: 'x',
      kind: 'CUSTOM',
      name: 'x',
      defaultName: null,
      sortOrder: 0,
      archivedAt: null,
      createdById: null,
      forStaff: false,
      pictureVersion: null,
      icon: null,
      color: null,
      paid: true,
      minMinutes: null,
      maxMinutes: null,
      createdAt: at,
      updatedAt: at,
      ...data,
    } as FakeActivity;
    rows.push(row);
    return row;
  };
  for (const s of seed) add(s);

  const activity = {
    findMany: jest.fn(async ({ where }: any = {}) =>
      rows
        .filter((r) => matches(r, where))
        .sort(
          (a, b) =>
            KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.sortOrder - b.sortOrder || a.createdAt.getTime() - b.createdAt.getTime(),
        )
        .map((r) => ({ ...r })),
    ),
    findFirst: jest.fn(async ({ where }: any) => {
      const r = rows.find((x) => matches(x, where));
      return r ? { ...r } : null;
    }),
    create: jest.fn(async ({ data }: any) => ({ ...add(data) })),
    createMany: jest.fn(async ({ data, skipDuplicates }: any) => {
      let count = 0;
      for (const d of data) {
        try {
          add(d);
          count++;
        } catch (e) {
          if (!skipDuplicates) throw e;
        }
      }
      return { count };
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const r = rows.find((x) => x.id === where.id);
      if (!r) throw new Error('not found');
      Object.assign(r, data, { updatedAt: tick() });
      return { ...r };
    }),
  };
  const prisma = {
    activity,
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  return { prisma, rows };
}
