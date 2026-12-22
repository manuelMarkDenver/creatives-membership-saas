import {
  fakeActivityPrisma,
  FakeActivity,
} from '../activities/activities.fake';

/** In-memory stand-in for the prisma parts Hours and its corrections use (tests only). */
export type FakeEvent = {
  id: string;
  gymId: string;
  tenantId: string;
  type: string;
  memberId: string | null;
  createdAt: Date;
  meta?: Record<string, unknown> | null;
};

export type FakeBranch = {
  id: string;
  name: string;
  tenantId: string;
  managers?: string[];
};

function matchValue(have: any, want: any): boolean {
  if (want === undefined) return true;
  if (want === null) return have === null || have === undefined;
  if (want instanceof Date)
    return have instanceof Date && have.getTime() === want.getTime();
  if (typeof want === 'object') {
    if ('in' in want && !want.in.includes(have)) return false;
    if ('not' in want && have === want.not) return false;
    if ('gte' in want && !(have >= want.gte)) return false;
    if ('lte' in want && !(have <= want.lte)) return false;
    if ('lt' in want && !(have < want.lt)) return false;
    return true;
  }
  return have === want;
}

const matches = (row: Record<string, any>, where: Record<string, any> = {}) =>
  Object.entries(where).every(([k, v]) => matchValue(row[k], v));

export function fakeHoursPrisma(opts: {
  branches: FakeBranch[];
  events: FakeEvent[];
  /** userId -> tenantId of their member profile. */
  members: Record<string, string>;
  users?: Record<string, { firstName: string; lastName: string }>;
  activities?: Partial<FakeActivity>[];
}) {
  const { prisma: act, rows: activityRows } = fakeActivityPrisma(
    opts.activities ?? [],
  );
  const corrections: any[] = [];
  let next = 1;
  const users = opts.users ?? {};
  const tenantOfBranch = (id: string) =>
    opts.branches.find((b) => b.id === id)?.tenantId;

  const prisma: any = {
    ...act,
    branch: {
      findMany: jest.fn(async ({ where }: any) =>
        opts.branches
          .filter(
            (b) =>
              b.tenantId === where.tenantId &&
              (!where.gymUserBranches ||
                (b.managers ?? []).includes(where.gymUserBranches.some.userId)),
          )
          .map((b) => ({ id: b.id, name: b.name })),
      ),
    },
    tenant: { findUnique: async () => ({ placeType: 'home' }) },
    gymMemberProfile: {
      findMany: jest.fn(async ({ where }: any) =>
        Object.entries(opts.members)
          .filter(([, t]) => t === where.tenantId)
          .map(([userId]) => ({
            userId,
            profileMetadata: {},
            user: users[userId] ?? { firstName: userId, lastName: '' },
          })),
      ),
      findFirst: jest.fn(async ({ where }: any) =>
        opts.members[where.userId] === where.tenantId
          ? { userId: where.userId }
          : null,
      ),
    },
    event: {
      findMany: jest.fn(async ({ where }: any) => {
        const { gym, createdAt, ...rest } = where;
        return opts.events
          .filter(
            (e) =>
              (!gym || tenantOfBranch(e.gymId) === gym.tenantId) &&
              matches(e, rest) &&
              matchValue(e.createdAt.getTime(), {
                gte: createdAt.gte.getTime(),
                lt: createdAt.lt.getTime(),
              }),
          )
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map((e) => ({ ...e, meta: e.meta ?? null }));
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        const e = opts.events.find(
          (x) =>
            x.id === where.id && tenantOfBranch(x.gymId) === where.gym.tenantId,
        );
        return e ? { ...e, meta: e.meta ?? null } : null;
      }),
    },
    eventCorrection: {
      findMany: jest.fn(async ({ where, include }: any) =>
        corrections
          .filter((c) => matches(c, where))
          .sort(
            (a, b) =>
              a.createdAt.getTime() - b.createdAt.getTime() ||
              a.id.localeCompare(b.id),
          )
          .map((c) => ({
            ...c,
            ...(include?.createdBy && {
              createdBy: {
                id: c.createdById,
                ...(users[c.createdById] ?? {
                  firstName: null,
                  lastName: null,
                }),
              },
            }),
          })),
      ),
      findFirst: jest.fn(async ({ where }: any) => {
        const c = corrections.find((x) => matches(x, where));
        return c ? { ...c } : null;
      }),
      create: jest.fn(async ({ data }: any) => {
        const row = {
          id: `corr-${String(next++).padStart(3, '0')}`,
          targetEventId: null,
          targetCorrectionId: null,
          activityId: null,
          oldAt: null,
          newAt: null,
          createdAt: new Date(),
          ...data,
        };
        corrections.push(row);
        return { ...row };
      }),
    },
    user: {
      findMany: jest.fn(async ({ where }: any) =>
        where.id.in.map((id: string) => ({
          id,
          ...(users[id] ?? { firstName: id, lastName: '' }),
        })),
      ),
    },
  };
  // Interactive transactions run against the same fake (no rollback: tests don't rely on it).
  prisma.$transaction = jest.fn(async (arg: any) =>
    typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
  );
  return { prisma, corrections, activityRows };
}
