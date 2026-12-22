import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import type { PrismaService } from '../../core/prisma/prisma.service';
import { localDateOf } from '../access/hours-report';
import { visibleBranches, type Caller } from '../access/hours.service';
import { worksShifts } from '../access/shift-days';
import { payPlace, type Db } from '../pay/pay-hours';
import { holdForLocking } from '../pay/pay-lock';

/** Whom a login can do this for: the same branches as on Hours. */
export interface Reach {
  /** Every branch, so also what the whole place shares. */
  all: boolean;
  branchIds: Set<string>;
}

export async function reachOf(db: Db, caller: Caller, tenantId: string): Promise<Reach> {
  const seen = await visibleBranches(db as PrismaService, caller, tenantId);
  const all =
    caller.role !== Role.MANAGER || seen.length === (await db.branch.count({ where: { tenantId, deletedAt: null } }));
  return { all, branchIds: new Set(seen.map((b) => b.id)) };
}

export const canReach = (reach: Reach, homeBranchId: string | null) =>
  reach.all || (!!homeBranchId && reach.branchIds.has(homeBranchId));

// "Access denied" keeps the website from signing them out (frontend/lib/api/client.ts)
export function assertWholePlace(reach: Reach) {
  if (!reach.all)
    throw new ForbiddenException(
      'Access denied: this counts for every branch, and you have only some of them. Ask the owner.',
    );
}

const PERSON = {
  userId: true,
  isStaff: true,
  flexibleHours: true,
  joinedDate: true,
  endedOn: true,
  deletedAt: true,
  primaryBranchId: true,
  user: { select: { firstName: true, lastName: true, deletedAt: true } },
  tenant: { select: { placeType: true } },
} satisfies Prisma.GymMemberProfileSelect;
export type WorkPerson = Prisma.GymMemberProfileGetPayload<{ select: typeof PERSON }>;

/** The people here who can have a schedule: staff, and everyone at time-clock places. */
export async function workPeople(db: Db, tenantId: string, memberIds?: string[]): Promise<WorkPerson[]> {
  const people = await db.gymMemberProfile.findMany({
    where: { tenantId, ...(memberIds && { userId: { in: memberIds } }) },
    select: PERSON,
  });
  return people.filter((p) => worksShifts(p.tenant.placeType, p.isStaff));
}

/** Someone who works here, that this login may do things for. */
export async function personFor(db: Db, tenantId: string, reach: Reach, memberId: string): Promise<WorkPerson> {
  const [person] = await workPeople(db, tenantId, [memberId]);
  if (!person) throw new NotFoundException('Nobody who works here');
  if (!canReach(reach, person.primaryBranchId))
    throw new ForbiddenException('Access denied: they work at a branch you do not have');
  return person;
}

/** First and last day here, null = open. The same as for pay (pay-hours.ts). */
export const employedFrom = (p: WorkPerson) => (p.joinedDate ? localDateOf(p.joinedDate) : null);
export const employedTo = (p: WorkPerson) => p.endedOn ?? (p.deletedAt ? localDateOf(p.deletedAt) : null);

/** Not deleted, and their last day isn't over. */
export const isStillHere = (p: WorkPerson, today: string) => !p.deletedAt && !p.user.deletedAt && (!p.endedOn || p.endedOn >= today);

export const personName = (p: WorkPerson) => `${p.user.firstName ?? ''} ${p.user.lastName ?? ''}`.trim() || 'Unknown';

/**
 * For a change that counts from `date` on (or only on `until`): not in a period whose pay is locked, for
 * this person or for anyone. Until the transaction ends nothing is locked and no hours are corrected, so
 * these changes also come one after another.
 */
export async function assertPayOpen(
  tx: Prisma.TransactionClient,
  tenantId: string,
  { from, until, memberIds }: { from: string; until?: string; memberIds?: string[] },
) {
  await holdForLocking(tx, tenantId);
  if (!(await payPlace(tx, tenantId)).isOn) return;
  const last = await tx.payRecord.findFirst({
    where: {
      tenantId,
      status: 'APPROVED',
      to: { gte: from },
      ...(until && { from: { lte: until } }),
      ...(memberIds && { lines: { some: { memberId: { in: memberIds } } } }),
    },
    orderBy: { to: 'desc' },
    select: { from: true, to: true },
  });
  if (last)
    throw new ConflictException(
      `Pay from ${last.from} to ${last.to} is locked. Pick days after it, or reopen that period on the Staff pay page.`,
    );
}
