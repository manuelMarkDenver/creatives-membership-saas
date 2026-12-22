import type { PayUnit, Prisma } from '@prisma/client';
import { localDateOf } from '../access/hours-report';
import type { PayService } from '../pay/pay.service';
import { addDays, DEFAULT_SETTING, Period, recentPeriods } from '../pay/pay-periods';

/**
 * Made-up payroll for demo places. The seeder writes what each person earns in profileMetadata.demoPay, and
 * every reset builds the rates, benefits and typed amounts from that again, so whatever was changed while
 * showing Staff pay goes back. A demo place without any demoPay keeps its rates and benefits.
 */
export interface DemoPay {
  unit: PayUnit;
  centavos: number;
  /** Paid by the day or hour: official PhilHealth can't be worked out, so it is typed. */
  philhealthCentavos?: number;
  cashAdvanceCentavos?: number;
  /** The name on locked periods, at a place without an owner login. */
  locks?: boolean;
}

/** The first day of last month: where a paid demo place's history starts. */
export function demoPayStart(now: Date): string {
  const lastMonth = addDays(`${localDateOf(now).slice(0, 7)}-01`, -1);
  return `${lastMonth.slice(0, 7)}-01`;
}

/** Pay periods since then that are over, oldest first. */
export function endedPeriods(now: Date): Period[] {
  const today = localDateOf(now);
  return recentPeriods(DEFAULT_SETTING, today, 6)
    .filter((p) => p.from >= demoPayStart(now) && p.to < today)
    .reverse();
}

type Tx = Prisma.TransactionClient;

const demoPayOf = (metadata: Prisma.JsonValue): DemoPay | null =>
  (metadata as { demoPay?: DemoPay } | null)?.demoPay ?? null;

/** Everything that hangs on the old hours goes; with a baseline, rates and benefits are made again. */
export async function resetDemoPay(tx: Tx, tenantId: string, now: Date): Promise<void> {
  await tx.payRecordLine.deleteMany({ where: { record: { tenantId } } });
  await tx.payRecord.deleteMany({ where: { tenantId } });
  await tx.payAcceptedDay.deleteMany({ where: { tenantId } });
  await tx.payAmount.deleteMany({ where: { tenantId } });

  const profiles = await tx.gymMemberProfile.findMany({
    where: { tenantId, deletedAt: null },
    select: { userId: true, profileMetadata: true },
  });
  const paid = profiles.flatMap((p) => {
    const pay = demoPayOf(p.profileMetadata);
    return pay ? [{ memberId: p.userId, ...pay }] : [];
  });
  if (!paid.length) return;

  await tx.payPeriodChoice.deleteMany({ where: { tenantId } });
  await tx.paySettings.deleteMany({ where: { tenantId } });
  await tx.payRate.deleteMany({ where: { tenantId } });
  await tx.payBenefit.deleteMany({ where: { tenantId } });

  const from = demoPayStart(now);
  await tx.payRate.createMany({
    data: paid.map(({ memberId, unit, centavos }) => ({ tenantId, memberId, unit, centavos, startsOn: from, createdById: 'demo' })),
  });
  const official = (key: string, name: string) =>
    tx.payBenefit.create({
      data: { tenantId, official: key, name, direction: 'TAKE', takes: 'SPLIT', countsAsPay: false, isOn: true },
    });
  await official('sss', 'SSS');
  const philhealth = await official('philhealth', 'PhilHealth');
  await official('pagibig', 'Pag-IBIG');
  await tx.payBenefit.create({
    data: {
      tenantId, name: 'Rice allowance', direction: 'ADD', takes: 'EVERY', countsAsPay: false,
      rules: { create: { startsIn: from.slice(0, 7), rule: { kind: 'FIXED', employeeCentavos: 1_000_00, employerCentavos: 0 } } },
    },
  });
  const advances = paid.filter((p) => p.cashAdvanceCentavos);
  const advance = await tx.payBenefit.create({
    data: {
      tenantId, name: 'Cash advance', direction: 'TAKE', takes: 'EVERY', countsAsPay: false, forEveryone: false,
      people: { create: advances.map(({ memberId }) => ({ memberId, on: true })) },
    },
  });
  // Typed for the periods that are over. In the current one they are still to type, as on a real payday.
  const typed = (memberId: string, what: string, employeeCentavos: number, employerCentavos: number) =>
    endedPeriods(now).map(({ from, to }) => ({
      tenantId, memberId, from, to, what, employeeCentavos, employerCentavos, typedById: 'demo', typedByName: 'Sample',
    }));
  await tx.payAmount.createMany({
    data: [
      ...paid.flatMap((p) =>
        p.philhealthCentavos ? typed(p.memberId, philhealth.id, p.philhealthCentavos, p.philhealthCentavos) : [],
      ),
      ...advances.flatMap((p) => typed(p.memberId, advance.id, p.cashAdvanceCentavos!, 0)),
    ],
  });
}

/** Locks the periods that are over, the same way the Staff pay page does. Returns how many. */
export async function lockDemoPeriods(
  prisma: Pick<Tx, 'gymMemberProfile' | 'user'>,
  pay: PayService,
  tenantId: string,
  now: Date,
): Promise<number> {
  const profiles = await prisma.gymMemberProfile.findMany({
    where: { tenantId, deletedAt: null },
    select: { userId: true, profileMetadata: true },
  });
  const paid = profiles.filter((p) => demoPayOf(p.profileMetadata));
  if (!paid.length) return 0;
  const owner = await prisma.user.findFirst({ where: { tenantId, role: 'OWNER' }, select: { id: true } });
  const by = owner?.id ?? (paid.find((p) => demoPayOf(p.profileMetadata)?.locks) ?? paid[0]).userId;
  const periods = endedPeriods(now);
  for (const period of periods) {
    const { fingerprint } = await pay.period(tenantId, period);
    await pay.lock(by, tenantId, period, { fingerprint });
  }
  return periods.length;
}
