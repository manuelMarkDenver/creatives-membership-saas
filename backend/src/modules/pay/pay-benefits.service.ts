import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PayAdditionTax, PayBenefit, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { OFFICIAL_BENEFITS } from './contribution-tables';
import { OFFICIAL_KEYS, OfficialKey, OfficialRules } from './official-rules';
import { BenefitSetup, PayRule, ruleText } from './pay-benefits';
import type { BenefitChangeDto, BenefitDto } from './pay.dto';
import { payPlace } from './pay-hours';
import { HIGHEST_AMOUNT } from './pay-money';
import { addDays } from './pay-periods';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthBefore = (month: string) => addDays(`${month}-01`, -1).slice(0, 7);

export interface PlaceBenefit extends BenefitSetup {
  isOn: boolean;
  forEveryone: boolean;
  /** An addition that is basic pay for the 13th month at this place. */
  partOfBasic: boolean;
  /** What an addition is for the withholding tax. Null = nobody said. */
  tax: PayAdditionTax | null;
  /** Who differs from `forEveryone`. */
  people: { memberId: string; on: boolean }[];
}

export const isOnFor = (b: PlaceBenefit, memberId: string) =>
  b.people.find((p) => p.memberId === memberId)?.on ?? b.forEveryone;

/** A rule as sent by the website. Anything odd is refused with a plain message. */
export function parseRule(value: unknown): Prisma.InputJsonObject {
  const bad = (message: string) => new BadRequestException(message);
  const v = (value ?? {}) as Record<string, unknown>;
  const amount = (x: unknown, what: string): number => {
    if (typeof x !== 'number' || !Number.isInteger(x) || x < 0 || x > HIGHEST_AMOUNT)
      throw bad(`${what} must be an amount from ₱0 to ₱1,000,000`);
    return x;
  };
  const optional = (x: unknown, what: string) =>
    x === null || x === undefined ? null : amount(x, what);
  const rate = (x: unknown, what: string): number => {
    if (typeof x !== 'number' || !Number.isInteger(x) || x < 0 || x > 10_000)
      throw bad(`${what} must be from 0% to 100%, with at most 2 decimals`);
    return x;
  };
  switch (v.kind) {
    case 'FIXED':
      return {
        kind: 'FIXED',
        employeeCentavos: amount(v.employeeCentavos, 'The amount'),
        employerCentavos: amount(v.employerCentavos ?? 0, 'The employer share'),
      };
    case 'PERCENT': {
      const floorCentavos = optional(v.floorCentavos, 'The lowest pay');
      const capCentavos = optional(v.capCentavos, 'The highest pay');
      if (floorCentavos !== null && capCentavos !== null && floorCentavos > capCentavos)
        throw bad('The lowest pay is above the highest');
      return {
        kind: 'PERCENT',
        employeeRate: rate(v.employeeRate, 'The percentage'),
        employerRate: rate(v.employerRate ?? 0, "The employer's percentage"),
        floorCentavos,
        capCentavos,
      };
    }
    case 'BRACKETS': {
      const rows = Array.isArray(v.brackets) ? (v.brackets as unknown[]) : [];
      if (!rows.length || rows.length > 200) throw bad('A table needs 1 to 200 rows');
      let last = -1;
      const brackets = rows.map((row) => {
        const r = (row ?? {}) as Record<string, unknown>;
        const payFrom = amount(r.payFrom, 'Pay from');
        if (payFrom <= last) throw bad('The rows must go from low pay to high pay');
        last = payFrom;
        return {
          payFrom,
          parts: [
            {
              name: 'Amount',
              employeeCentavos: amount(r.employeeCentavos, 'The amount'),
              employerCentavos: amount(r.employerCentavos ?? 0, 'The employer share'),
            },
          ],
        };
      });
      if (brackets[0].payFrom !== 0) throw bad('The first row must start at ₱0');
      return { kind: 'BRACKETS', brackets };
    }
    default:
      throw bad('Pick how the amount is worked out');
  }
}

/**
 * A place's benefits and deductions. SSS, PhilHealth and Pag-IBIG are on every place's list, switched off;
 * the place turns on the ones it uses. The rest it adds under its own names.
 */
@Injectable()
export class PayBenefitsService {
  constructor(
    private prisma: PrismaService,
    private official: OfficialRules,
  ) {}

  private async assertOn(tenantId: string) {
    if (!(await payPlace(this.prisma, tenantId)).isOn)
      throw new NotFoundException('Staff pay is not on for this place');
  }

  /** What counts in a period: only what is switched on. In the order it is on the list. */
  async inUse(tenantId: string): Promise<PlaceBenefit[]> {
    return (await this.all(tenantId)).filter((b) => b.isOn);
  }

  /** The official three first, those never touched included. */
  private async all(tenantId: string): Promise<PlaceBenefit[]> {
    const rows = await this.prisma.payBenefit.findMany({
      where: { tenantId, archivedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        rules: { orderBy: { startsIn: 'asc' } },
        people: { orderBy: { memberId: 'asc' } },
      },
    });
    const view = (b: (typeof rows)[number], rules: PayRule[]): PlaceBenefit => ({
      id: b.id,
      name: b.name,
      direction: b.direction,
      official: b.official as OfficialKey | null,
      takes: b.takes,
      countsAsPay: b.direction === 'ADD' && b.countsAsPay,
      rules,
      isOn: b.isOn,
      forEveryone: b.forEveryone,
      partOfBasic: b.direction === 'ADD' && b.partOfBasic,
      tax: b.direction === 'ADD' ? b.tax : null,
      people: b.people.map(({ memberId, on }) => ({ memberId, on })),
    });
    const official = await Promise.all(
      OFFICIAL_KEYS.map(async (key): Promise<PlaceBenefit> => {
        const rules = await this.official.rulesFor(key);
        const row = rows.find((b) => b.official === key);
        if (row) return view(row, rules);
        return {
          id: key,
          name: OFFICIAL_BENEFITS[key].name,
          direction: 'TAKE',
          official: key,
          takes: 'LAST',
          countsAsPay: false,
          rules,
          isOn: false,
          forEveryone: true,
          partOfBasic: false,
          tax: null,
          people: [],
        };
      }),
    );
    const own = rows
      .filter((b) => !b.official)
      .map((b) =>
        view(
          b,
          b.rules.map((r, i) => ({
            ...(r.rule as unknown as PayRule),
            from: r.startsIn,
            through: b.rules[i + 1] ? monthBefore(b.rules[i + 1].startsIn) : null,
          })),
        ),
      );
    return [...official, ...own];
  }

  async list(tenantId: string) {
    await this.assertOn(tenantId);
    return (await this.all(tenantId)).map((b) => ({
      ...b,
      // An official table is long, and nobody edits it here
      rules: b.rules.map((r) => ({
        ...(b.official ? { kind: r.kind } : r),
        from: r.from,
        through: r.through,
        text: ruleText(r, b.takes),
        issuance: r.issuance ?? null,
        source: r.source ?? null,
        checkedOn: r.checkedOn ?? null,
      })),
    }));
  }

  /** One of the place's own. */
  async add(tenantId: string, dto: BenefitDto) {
    await this.assertOn(tenantId);
    const rule = dto.rule ? parseRule(dto.rule) : null;
    if (rule && !dto.startsIn) throw new BadRequestException('Pick the first month');
    await this.assertNameFree(tenantId, dto.name);
    await this.prisma.payBenefit.create({
      data: {
        tenantId,
        name: dto.name,
        direction: dto.direction,
        takes: dto.takes,
        forEveryone: dto.forEveryone,
        countsAsPay: dto.direction === 'ADD' && (dto.countsAsPay ?? true),
        ...(rule && {
          rules: { create: { startsIn: this.month(dto.startsIn), rule: this.forDirection(rule, dto.direction) } },
        }),
      },
    });
    return this.list(tenantId);
  }

  /** On or off at this place. Its settings are kept while it is off. */
  async switchOfficial(tenantId: string, key: OfficialKey, isOn: boolean) {
    await this.assertOn(tenantId);
    await this.prisma.payBenefit.upsert({
      where: { tenantId_official: { tenantId, official: key } },
      create: { tenantId, official: key, name: OFFICIAL_BENEFITS[key].name, direction: 'TAKE', countsAsPay: false, isOn },
      update: { isOn },
    });
    return this.list(tenantId);
  }

  async change(tenantId: string, id: string, dto: BenefitChangeDto) {
    const benefit = await this.find(tenantId, id);
    if (benefit.official && dto.takes === 'EVERY')
      throw new BadRequestException(
        `${benefit.name} goes by the month, so it can't be worked out for each payday by itself`,
      );
    if (dto.name && dto.name !== benefit.name) {
      if (benefit.official) throw new BadRequestException(`${benefit.name} keeps its name`);
      await this.assertNameFree(tenantId, dto.name, id);
    }
    await this.prisma.payBenefit.update({
      where: { id },
      data: {
        name: dto.name,
        takes: dto.takes,
        forEveryone: dto.forEveryone,
        ...(benefit.direction === 'ADD' && { countsAsPay: dto.countsAsPay, partOfBasic: dto.partOfBasic, tax: dto.tax }),
      },
    });
    return this.list(tenantId);
  }

  /** Off the list from now on. Locked periods keep what they had. */
  async remove(tenantId: string, id: string) {
    const benefit = await this.find(tenantId, id);
    if (benefit.official)
      throw new BadRequestException(`${benefit.name} can't be deleted. Switch it off instead.`);
    await this.prisma.payBenefit.update({ where: { id }, data: { archivedAt: new Date() } });
    return this.list(tenantId);
  }

  /** A rule that starts in the same month as another replaces it. */
  async setRule(tenantId: string, id: string, startsIn: string, value: unknown) {
    const benefit = await this.find(tenantId, id);
    this.assertOwn(benefit);
    const rule = this.forDirection(parseRule(value), benefit.direction);
    const month = this.month(startsIn);
    await this.prisma.payBenefitRule.upsert({
      where: { benefitId_startsIn: { benefitId: id, startsIn: month } },
      create: { benefitId: id, startsIn: month, rule },
      update: { rule, createdAt: new Date() },
    });
    return this.list(tenantId);
  }

  async removeRule(tenantId: string, id: string, startsIn: string) {
    this.assertOwn(await this.find(tenantId, id));
    await this.prisma.payBenefitRule.deleteMany({ where: { benefitId: id, startsIn } });
    return this.list(tenantId);
  }

  async setPerson(tenantId: string, id: string, memberId: string, on: boolean) {
    await this.find(tenantId, id);
    if (!(await this.prisma.gymMemberProfile.count({ where: { tenantId, userId: memberId } })))
      throw new NotFoundException('Person not found');
    await this.prisma.payBenefitPerson.upsert({
      where: { benefitId_memberId: { benefitId: id, memberId } },
      create: { benefitId: id, memberId, on },
      update: { on },
    });
    return { on };
  }

  private async find(tenantId: string, id: string): Promise<PayBenefit> {
    await this.assertOn(tenantId);
    const benefit = await this.prisma.payBenefit.findFirst({ where: { id, tenantId, archivedAt: null } });
    if (!benefit) throw new NotFoundException('Not on your list');
    return benefit;
  }

  private assertOwn(b: PayBenefit) {
    if (b.official)
      throw new BadRequestException(`${b.name} uses the official rates, which can't be changed here`);
  }

  private month(value: string | undefined): string {
    if (!value || !MONTH.test(value)) throw new BadRequestException('Pick the first month');
    return value;
  }

  /** Only what is taken from pay has an employer share. */
  private forDirection(rule: Prisma.InputJsonObject, direction: 'ADD' | 'TAKE'): Prisma.InputJsonObject {
    if (direction === 'TAKE') return rule;
    if (rule.kind === 'PERCENT') return { ...rule, employerRate: 0 };
    if (rule.kind === 'FIXED') return { ...rule, employerCentavos: 0 };
    const brackets = rule.brackets as { payFrom: number; parts: { employerCentavos: number }[] }[];
    return {
      ...rule,
      brackets: brackets.map((b) => ({ ...b, parts: b.parts.map((p) => ({ ...p, employerCentavos: 0 })) })),
    };
  }

  /** Two lines with one name on a payslip can't be told apart. */
  private async assertNameFree(tenantId: string, name: string, except?: string) {
    const same = (other: string) => other.toLowerCase() === name.toLowerCase();
    if ((await this.all(tenantId)).some((b) => b.id !== except && same(b.name)))
      throw new ConflictException(`${name} is already on your list`);
  }
}
