import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { localDateOf, localDayStart } from './hours-report';
import { worksShifts } from './shift-days';

/**
 * What a place keeps about the people who work there: staff, and everyone at time-clock places (worksShifts).
 *
 * The employee code is GymMemberProfile.externalMemberId, unique in the place. It is made here (E-001,
 * E-002...) for whoever has none. Members elsewhere only have one if it came from an import.
 */
type Tx = Prisma.TransactionClient;

const MADE = /^E-(\d{1,8})$/i;
const MAX_LENGTH = 30;

export const codeFor = (n: number) => `E-${String(n).padStart(3, '0')}`;

/** The highest number used in codes like ours. */
export const topNumber = (codes: (string | null)[]) =>
  Math.max(0, ...codes.map((c) => Number(MADE.exec(c ?? '')?.[1] ?? 0)));

/** Until the transaction ends nobody else gets or changes a code in this place. */
export const holdCodes = (tx: Tx, tenantId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`employee-codes:${tenantId}`}, 0))`;

/** The next free code. The place's codes stay held until the transaction ends. */
export async function nextCode(tx: Tx, tenantId: string): Promise<string> {
  await holdCodes(tx, tenantId);
  const used = await tx.gymMemberProfile.findMany({
    where: { tenantId, externalMemberId: { startsWith: 'E-', mode: 'insensitive' } },
    select: { externalMemberId: true },
  });
  return codeFor(topNumber(used.map((p) => p.externalMemberId)) + 1);
}

/** A code someone typed: trimmed, and refused when somebody else in the place has it, also as "e-001". */
export async function typedCode(tx: Tx, tenantId: string, value: unknown, userId?: string): Promise<string> {
  const code = typeof value === 'string' ? value.trim() : '';
  if (!code) throw new BadRequestException("The employee code can't be empty");
  if (code.length > MAX_LENGTH)
    throw new BadRequestException(`The employee code can have at most ${MAX_LENGTH} characters`);
  await holdCodes(tx, tenantId);
  // Compared here: a LIKE would read % and _ in a code as wildcards.
  const everyone = await tx.gymMemberProfile.findMany({
    where: { tenantId, externalMemberId: { not: null }, ...(userId && { userId: { not: userId } }) },
    select: { externalMemberId: true, user: { select: { firstName: true, lastName: true } } },
  });
  const owner = everyone.find((p) => p.externalMemberId?.toLowerCase() === code.toLowerCase());
  if (owner) {
    const name = `${owner.user.firstName ?? ''} ${owner.user.lastName ?? ''}`.trim() || 'someone else';
    throw new ConflictException(`Employee code ${code} is already used by ${name}`);
  }
  return code;
}

/**
 * Codes for people who work here and have none: added by the server version before this one, or here from
 * before the place became a time-clock place. "updatedAt" stays, so tablets don't fetch them again.
 */
export async function giveMissingCodes(
  db: { $transaction: <T>(work: (tx: Tx) => Promise<T>) => Promise<T> },
  tenantId: string,
): Promise<void> {
  await db.$transaction(async (tx) => {
    await holdCodes(tx, tenantId);
    const place = await tx.tenant.findUnique({ where: { id: tenantId }, select: { placeType: true } });
    const waiting = await tx.gymMemberProfile.findMany({
      where: {
        tenantId,
        externalMemberId: null,
        user: { role: 'CLIENT' },
        ...(!worksShifts(place?.placeType, false) && { isStaff: true }),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    for (const { id } of waiting) {
      const code = await nextCode(tx, tenantId);
      await tx.$executeRaw`UPDATE "GymMemberProfile" SET "externalMemberId" = ${code} WHERE "id" = ${id}`;
    }
  });
}

/** A day someone picked, YYYY-MM-DD. */
function dayOf(value: unknown, name: string): string {
  try {
    if (typeof value !== 'string') throw new Error();
    localDayStart(value);
    return value;
  } catch {
    throw new BadRequestException(`${name} must be a date`);
  }
}

/** Kept at midnight UTC, which is the same day in Manila. */
export const startDateOf = (value?: unknown) =>
  new Date(`${value === undefined ? localDateOf(new Date()) : dayOf(value, 'Start date')}T00:00:00.000Z`);

export const WORK_FIELDS = ['externalMemberId', 'joinedDate', 'endedOn', 'flexibleHours'] as const;
export type WorkDetails = Partial<Record<(typeof WORK_FIELDS)[number], unknown>>;

/** Checks changed work details of one person and gives back what to save. */
export async function workDetailsData(
  tx: Tx,
  userId: string,
  asked: WorkDetails,
): Promise<Prisma.GymMemberProfileUpdateInput> {
  const profile = await tx.gymMemberProfile.findUnique({
    where: { userId },
    select: {
      tenantId: true,
      isStaff: true,
      joinedDate: true,
      endedOn: true,
      tenant: { select: { placeType: true } },
    },
  });
  if (!profile || !worksShifts(profile.tenant.placeType, profile.isStaff))
    throw new BadRequestException('Only people who work here have these details');
  const data: Prisma.GymMemberProfileUpdateInput = {};
  if (asked.joinedDate !== undefined) data.joinedDate = startDateOf(asked.joinedDate);
  if (asked.endedOn !== undefined)
    data.endedOn = asked.endedOn === null ? null : dayOf(asked.endedOn, 'Last day');
  if (asked.flexibleHours !== undefined) data.flexibleHours = asked.flexibleHours === true;
  const start = (data.joinedDate as Date | undefined) ?? profile.joinedDate;
  const end = asked.endedOn !== undefined ? data.endedOn : profile.endedOn;
  const datesAsked = asked.joinedDate !== undefined || asked.endedOn !== undefined;
  if (datesAsked && start && typeof end === 'string' && end < localDateOf(start))
    throw new BadRequestException("The last day can't be before the start date");
  if (asked.externalMemberId !== undefined)
    data.externalMemberId = await typedCode(tx, profile.tenantId, asked.externalMemberId, userId);
  return data;
}
