import type { PayUnit, Prisma } from '@prisma/client';
import { localDateOf } from '../access/hours-report';
import type { PremiumItem } from '../pay/pay-premiums';
import type { PayPremiumsService } from '../pay/pay-premiums.service';
import type { PayService } from '../pay/pay.service';
import { addDays, DEFAULT_SETTING, Period, periodOf, recentPeriods } from '../pay/pay-periods';
import type { SamplePlace } from './demo-people';

/**
 * Made-up payroll for demo places. The seeder writes what each person earns in profileMetadata.demoPay, and
 * every reset builds the rates, benefits and typed amounts from that again, so whatever was changed while
 * showing Staff pay goes back. A demo place without any demoPay keeps its rates, benefits and switches.
 */
export interface DemoPay {
  unit: PayUnit;
  centavos: number;
  /** Paid by the day or hour: official PhilHealth can't be worked out, so it is typed. */
  philhealthCentavos?: number;
  cashAdvanceCentavos?: number;
  /** The boss: the name on locked periods, and on the owner login of an office. */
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

const currentPeriod = (now: Date): Period => periodOf(DEFAULT_SETTING, localDateOf(now))!;

/** Working days a year behind a salary: five days a week, or six at a gym. */
const daysPerYear = (isGym: boolean) => (isGym ? 313 : 261);

type Tx = Prisma.TransactionClient;

const demoPayOf = (metadata: Prisma.JsonValue): DemoPay | null =>
  (metadata as { demoPay?: DemoPay } | null)?.demoPay ?? null;

/** Everything that hangs on the old hours goes; with a baseline, rates and benefits are made again. */
export async function resetDemoPay(tx: Tx, tenantId: string, now: Date, place: SamplePlace | null): Promise<void> {
  await tx.payRecordLine.deleteMany({ where: { record: { tenantId } } });
  await tx.payRecord.deleteMany({ where: { tenantId } });
  await tx.payAcceptedDay.deleteMany({ where: { tenantId } });
  await tx.payAmount.deleteMany({ where: { tenantId } });
  await tx.payOvertimeTick.deleteMany({ where: { tenantId } });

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
  await tx.payPremiumSettings.deleteMany({ where: { tenantId } });
  await tx.payPremiumSettings.create({
    data: {
      tenantId, overtime: true, night: true, restDay: true, specialDay: true, regularHoliday: true, holidayNotWorked: true,
      paidLeave: true, late: true, absent: true, daysPerYear: daysPerYear(!!place?.isGym),
      updatedById: place?.owner?.id ?? 'demo', updatedByName: place?.owner?.name ?? 'Sample',
    },
  });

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
  // PhilHealth of people without a salary is typed. In the current period one is still to type, as on a real payday.
  const ended = endedPeriods(now);
  const current = currentPeriod(now);
  const typed = (periods: Period[], memberId: string, what: string, employeeCentavos: number, employerCentavos: number) =>
    periods.map(({ from, to }) => ({
      tenantId, memberId, from, to, what, employeeCentavos, employerCentavos,
      typedById: place?.owner?.id ?? 'demo', typedByName: place?.owner?.name ?? 'Sample',
    }));
  const asked = paid.filter((p) => p.philhealthCentavos);
  await tx.payAmount.createMany({
    data: [
      ...asked.flatMap((p, i) =>
        typed(i < asked.length - 1 ? [...ended, current] : ended, p.memberId, philhealth.id, p.philhealthCentavos!, p.philhealthCentavos!),
      ),
      ...advances.flatMap((p) => typed([...ended, current], p.memberId, advance.id, p.cashAdvanceCentavos!, 0)),
    ],
  });
}

/** Shorter than this is somebody packing up, not overtime anyone would tick. */
const WORTH_TICKING = 60;

/**
 * What an owner does on payday, through the same code as the Staff pay page: ticks overtime (all but the last
 * one), types what the server can't work out, and locks. For the periods that are over; the current one isn't
 * locked. Returns how many were.
 */
export async function finishDemoPay(
  prisma: Pick<Tx, 'gymMemberProfile' | 'user'>,
  { pay, premiums }: { pay: PayService; premiums: PayPremiumsService },
  tenantId: string,
  now: Date,
): Promise<number> {
  const profiles = await prisma.gymMemberProfile.findMany({
    where: { tenantId, deletedAt: null },
    select: { userId: true, profileMetadata: true, user: { select: { firstName: true, lastName: true } } },
  });
  const paid = profiles.filter((p) => demoPayOf(p.profileMetadata));
  if (!paid.length) return 0;
  const owner = await prisma.user.findFirst({
    where: { tenantId, role: 'OWNER', deletedAt: null },
    select: { id: true, firstName: true, lastName: true },
  });
  const boss = paid.find((p) => demoPayOf(p.profileMetadata)?.locks) ?? paid[0];
  const { id, firstName, lastName } = owner ?? { id: boss.userId, ...boss.user };
  const by = { id, name: `${firstName} ${lastName}`.trim() };
  const leftToType = paid.filter((p) => demoPayOf(p.profileMetadata)?.philhealthCentavos).at(-1)?.userId;

  const ended = endedPeriods(now);
  const isGym = (await premiums.settings(tenantId)).daysPerYear === daysPerYear(true);
  for (const period of [...ended, currentPeriod(now)]) {
    const isOver = ended.includes(period);
    const possible = (await pay.period(tenantId, period)).people
      .flatMap((p) => (p.overtime ?? []).filter((o) => o.minutes >= WORTH_TICKING).map(({ date }) => ({ memberId: p.memberId, date })))
      .sort((a, b) => a.date.localeCompare(b.date));
    for (const { memberId, date } of possible.length > 1 ? possible.slice(0, -1) : possible)
      await premiums.tick(tenantId, by, { memberId, date, ticked: true });

    // Benefits go by the pay with everything in it, so lines about days first
    for (const p of (await pay.period(tenantId, period)).people)
      for (const i of p.premiums ?? [])
        if (i.missing)
          await pay.saveAmount(id, tenantId, { ...period, memberId: p.memberId, what: i.key, employeeCentavos: premiumGuess(i, p.premiums ?? [], p.rates.at(-1), isGym) });
    for (const p of (await pay.period(tenantId, period)).people)
      for (const i of p.items) {
        if (!i.missing.length || (!isOver && i.official === 'philhealth' && p.memberId === leftToType)) continue;
        await pay.saveAmount(id, tenantId, { ...period, memberId: p.memberId, what: i.benefitId, ...benefitGuess(i.official, p.grossCentavos ?? 0) });
      }

    if (!isOver) continue;
    const { fingerprint } = await pay.period(tenantId, period);
    await pay.lock(id, tenantId, period, { fingerprint });
  }
  return ended.length;
}

/**
 * An amount for a line the server asks about. Made up, like all pay here: up to a day's pay, less what the same
 * holiday already pays (a night shift that only touches it), or nothing taken off.
 */
function premiumGuess(item: PremiumItem, all: PremiumItem[], rate: { unit: PayUnit; centavos: number } | undefined, isGym: boolean): number {
  if (item.direction === 'TAKE' || !rate) return 0;
  const day =
    rate.unit === 'MONTH' ? Math.round((rate.centavos * 12) / daysPerYear(isGym)) : rate.unit === 'HOUR' ? rate.centavos * 8 : rate.centavos;
  const paid = all
    .filter((i) => i.kind === 'REGULAR_HOLIDAY')
    .flatMap((i) => i.parts)
    .filter((part) => item.days.includes(part.clockDate))
    .reduce((n, part) => n + (part.centavos ?? 0), 0);
  return Math.max(0, day - paid);
}

const share = (centavos: number, percent: number) => Math.round((centavos * percent) / 100 / 100) * 100;

/** For months whose official rate nobody has confirmed yet: about what it was, in whole pesos. */
function benefitGuess(official: string | null, grossCentavos: number) {
  if (official === 'sss') return { employeeCentavos: share(grossCentavos, 5), employerCentavos: share(grossCentavos, 10) };
  if (official === 'philhealth') return { employeeCentavos: share(grossCentavos, 2.5), employerCentavos: share(grossCentavos, 2.5) };
  if (official === 'pagibig') return { employeeCentavos: 100_00, employerCentavos: 100_00 };
  return { employeeCentavos: 0, employerCentavos: 0 };
}
