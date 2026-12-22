/**
 * The leave page of a sample place and a few requests: one of each kind of answer. Only called by resetDemoWork,
 * inside the transaction that made sure the place is a demo place.
 */
import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { nextCode } from '../access/employee-codes';
import { localDateOf } from '../access/hours-report';
import { makeLink } from '../leave-requests/leave-page-security';
import { addDays } from '../pay/pay-periods';
import { hashKioskPinAsync } from '../sync/kiosk-pin';

type Tx = Prisma.TransactionClient;

/** Of everyone at a sample place, whose people and requests are all made up. Public, like the rest of this file. */
const DEMO_LEAVE_PIN = '482615';

/** Before leave and its kinds go: requests point at both. */
export const clearDemoRequests = (tx: Tx, tenantId: string) => tx.leaveRequest.deleteMany({ where: { tenantId } });

interface Options {
  tenantId: string;
  now: Date;
  by: { createdById: string | null; createdByName: string };
  /** With fixed hours, in the order of planWork. */
  people: { memberId: string; isWorkingDay: (date: string) => boolean }[];
  kinds: { incentive: string; sick: string };
  /** Leave that is still to come: it was asked for on the page. */
  upcoming: { id: string; memberId: string; kindId: string; from: string; to: string; days: number; note: string }[];
}

export async function resetDemoRequests(tx: Tx, { tenantId, now, by, people, kinds, upcoming }: Options) {
  // The link stays, so a printed QR keeps working
  await tx.leavePage.upsert({
    where: { tenantId },
    create: { tenantId, token: makeLink(), isOn: true },
    update: { isOn: true, sendEmail: true },
  });
  await tx.leaveSignInTry.deleteMany({ where: { tenantId } });

  const profiles = await tx.gymMemberProfile.findMany({
    where: { tenantId, userId: { in: people.map((p) => p.memberId) } },
    select: { id: true, userId: true, externalMemberId: true },
  });
  const pinHash = await hashKioskPinAsync(DEMO_LEAVE_PIN);
  for (const { memberId } of people) {
    const profile = profiles.find((p) => p.userId === memberId)!;
    if (!profile.externalMemberId)
      await tx.gymMemberProfile.update({ where: { id: profile.id }, data: { externalMemberId: await nextCode(tx, tenantId) } });
    const access = {
      tenantId, pinHash, codeHash: null, codeExpiresAt: null, session: randomUUID(),
      givenById: by.createdById, givenByName: by.createdByName, givenAt: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000),
    };
    await tx.leaveAccess.upsert({ where: { memberId }, create: { memberId, ...access }, update: access });
  }

  const today = localDateOf(now);
  const ago = (hours: number) => new Date(now.getTime() - hours * 60 * 60 * 1000);
  /** The first `count` days someone works from a day on, without days they are off already. */
  const working = (n: number, start: string, count: number) => {
    const { memberId, isWorkingDay } = people[n];
    const dates: string[] = [];
    for (let d = start, i = 0; dates.length < count && i < 60; d = addDays(d, 1), i++)
      if (isWorkingDay(d) && !upcoming.some((l) => l.memberId === memberId && l.from <= d && d <= l.to)) dates.push(d);
    return dates;
  };
  const answer = { decidedById: by.createdById, decidedByName: by.createdByName };
  const requests: Prisma.LeaveRequestCreateManyInput[] = [];
  const ask = (n: number, start: string, count: number, more: Pick<Prisma.LeaveRequestCreateManyInput, 'kindId' | 'note' | 'createdAt'> & Partial<Prisma.LeaveRequestCreateManyInput>) => {
    if (!people[n]) return;
    const dates = working(n, start, count);
    if (dates.length)
      requests.push({ tenantId, memberId: people[n].memberId, from: dates[0], to: dates.at(-1)!, dayCount: dates.length * (more.half ? 0.5 : 1), ...more });
  };
  // On the same day as someone else's leave where there is any, to show who else is off
  ask(0, upcoming[0]?.from ?? addDays(today, 9), 2, { kindId: kinds.incentive, note: 'Family trip', createdAt: ago(20) });
  ask(1, addDays(today, 3), 1, { kindId: kinds.sick, half: true, note: 'Check-up at the clinic', createdAt: ago(3) });
  ask(people.length > 2 ? 2 : 0, addDays(today, 16), 3, {
    kindId: kinds.incentive, note: 'Going home to the province', createdAt: ago(76), status: 'DECLINED',
    declineReason: 'Two others are off that week. Please pick other days.', decidedAt: ago(52), ...answer,
  });
  for (const l of upcoming)
    requests.push({
      tenantId, memberId: l.memberId, kindId: l.kindId, from: l.from, to: l.to, dayCount: l.days, note: l.note,
      status: 'APPROVED', leaveId: l.id, createdAt: ago(100), decidedAt: ago(95), ...answer,
    });
  await tx.leaveRequest.createMany({ data: requests });
}
