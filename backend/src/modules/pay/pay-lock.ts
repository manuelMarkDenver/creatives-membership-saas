import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { dayMark, payPlace, readHours } from './pay-hours';
import { addDays } from './pay-periods';

const lockKey = (tenantId: string) =>
  Prisma.sql`hashtextextended(${`staff-pay:${tenantId}`}, 0)`;

/** Until the transaction ends: no hours are corrected and nothing else is approved at this place. */
export const holdForApproval = (tx: Prisma.TransactionClient, tenantId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockKey(tenantId)})`;

const refuse = (date: string) =>
  new ConflictException(
    `Hours on ${date} are approved for pay, so they are locked. The owner can reopen them on the Staff pay page.`,
  );

/**
 * For whoever changes someone's hours on a day, inside its transaction. Refuses when the day is in an
 * approved pay period they are in. Call the returned check after the change: a tap after midnight can belong
 * to the shift of the day before, so a change next to a locked day may not alter that one either.
 *
 * Only while the add-on is on: without it nobody could reopen. The approved numbers are kept either way.
 */
export async function assertHoursOpen(
  tx: Prisma.TransactionClient,
  tenantId: string,
  memberId: string,
  date: string,
): Promise<() => Promise<void>> {
  const nothing = () => Promise.resolve();
  if (!(await payPlace(tx, tenantId)).isOn) return nothing;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${lockKey(tenantId)})`;
  const around = [addDays(date, -1), date, addDays(date, 1)];
  const records = await tx.payRecord.findMany({
    where: {
      tenantId,
      status: 'APPROVED',
      from: { lte: around[2] },
      to: { gte: around[0] },
      lines: { some: { memberId } },
    },
    select: { from: true, to: true },
  });
  const isLocked = (d: string) =>
    records.some((r) => r.from <= d && d <= r.to);
  if (isLocked(date)) throw refuse(date);
  const locked = around.filter(isLocked);
  if (!locked.length) return nothing;

  const marks = async () => {
    const { days } = await readHours(
      tx,
      tenantId,
      { from: around[0], to: around[2] },
      memberId,
    );
    return locked.map((d) => {
      const day = days.find((x) => x.date === d);
      return day ? dayMark(day) : '';
    });
  };
  const before = await marks();
  return async () => {
    const after = await marks();
    const changed = locked.find((_, i) => before[i] !== after[i]);
    if (changed) throw refuse(changed);
  };
}
