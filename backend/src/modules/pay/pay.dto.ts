import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { PayAdditionTax, PayDirection, PaySchedule, PayTakes, PayUnit } from '@prisma/client';
import { OFFICIAL_KEYS, type OfficialKey } from './official-rules';
import { HIGHEST_AMOUNT } from './pay-money';
import { isDay } from './pay-periods';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

@ValidatorConstraint({ name: 'isDay' })
class IsDay implements ValidatorConstraintInterface {
  validate = (value: unknown) => typeof value === 'string' && isDay(value);
  defaultMessage = () => 'Pick a real date';
}

export class PeriodDto {
  @Validate(IsDay)
  from!: string;

  @Validate(IsDay)
  to!: string;
}

export class VersionDto extends PeriodDto {
  /** An older version instead of the period as it is now. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  recordId?: string;
}

export class CsvDto extends VersionDto {
  @IsIn(['people', 'days', 'premiums'])
  kind!: 'people' | 'days' | 'premiums';
}

export class SettingsDto {
  @IsIn(Object.values(PaySchedule))
  schedule!: PaySchedule;

  @IsOptional()
  @Validate(IsDay)
  firstDay?: string | null;
}

export class RateDto {
  @IsString()
  @MaxLength(80)
  memberId!: string;

  @IsIn(Object.values(PayUnit))
  unit!: PayUnit;

  /** The highest allowed depends on the unit (pay.service.ts). */
  @IsInt({ message: 'The rate must be an amount in pesos and centavos' })
  @Min(1, { message: 'The rate must be more than 0' })
  centavos!: number;

  @Validate(IsDay)
  startsOn!: string;
}

export class AcceptDto {
  @IsString()
  @MaxLength(80)
  memberId!: string;

  @Validate(IsDay)
  date!: string;

  @IsBoolean()
  accepted!: boolean;
}

export class LockDto extends PeriodDto {
  /** PeriodView.fingerprint: what was on the page is what gets locked. */
  @IsString()
  @MaxLength(80)
  fingerprint!: string;

  /** They were asked, and want to lock a period without any hours or pay. */
  @IsOptional()
  @IsBoolean()
  emptyIsFine?: boolean;
}

export class ReopenDto {
  @Transform(trim)
  @IsString()
  @Length(1, 200, { message: 'A reason is required (at most 200 characters)' })
  reason!: string;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const NAME = { message: 'Type a name (at most 40 characters)' };

class BenefitSettingsDto {
  @IsOptional()
  @IsIn(Object.values(PayTakes))
  takes?: PayTakes;

  @IsOptional()
  @IsBoolean()
  forEveryone?: boolean;

  @IsOptional()
  @IsBoolean()
  countsAsPay?: boolean;
}

export class BenefitChangeDto extends BenefitSettingsDto {
  @IsOptional()
  @IsBoolean()
  partOfBasic?: boolean;

  /** What it is for the withholding tax. Null = not said. */
  @IsOptional()
  @IsIn(Object.values(PayAdditionTax))
  tax?: PayAdditionTax | null;

  @IsOptional()
  @Transform(trim)
  @IsString(NAME)
  @Length(1, 40, NAME)
  name?: string;
}

export class BenefitDto extends BenefitSettingsDto {
  @Transform(trim)
  @IsString(NAME)
  @Length(1, 40, NAME)
  name!: string;

  @IsIn(Object.values(PayDirection), {
    message: 'Pick whether it adds to pay or takes from it',
  })
  direction!: PayDirection;

  /** Without a rule its amounts are typed. Checked by parseRule(). */
  @IsOptional()
  @IsObject()
  rule?: object;

  @IsOptional()
  @Matches(MONTH, { message: 'Pick the first month' })
  startsIn?: string;
}

export class OfficialSwitchDto {
  @IsIn(OFFICIAL_KEYS)
  official!: OfficialKey;

  @IsBoolean()
  isOn!: boolean;
}

export class BenefitRuleDto {
  @Matches(MONTH, { message: 'Pick the first month' })
  startsIn!: string;

  @IsObject()
  rule!: object;
}

export class BenefitPersonDto {
  @IsBoolean()
  on!: boolean;
}

export const AMOUNT = { message: 'Type an amount from ₱0 to ₱1,000,000' };

/** Both null = back to the calculated amount. */
export class AmountDto extends PeriodDto {
  @IsString()
  @MaxLength(80)
  memberId!: string;

  /** A benefit's id, 'missed' for days taken off monthly pay, or the key of a premium. */
  @IsString()
  @MaxLength(80)
  what!: string;

  /** Below zero only for the tax: given back (pay.service.ts). */
  @IsOptional()
  @IsInt(AMOUNT)
  @Min(-HIGHEST_AMOUNT, AMOUNT)
  @Max(HIGHEST_AMOUNT, AMOUNT)
  employeeCentavos?: number | null;

  @IsOptional()
  @IsInt(AMOUNT)
  @Min(0, AMOUNT)
  @Max(HIGHEST_AMOUNT, AMOUNT)
  employerCentavos?: number | null;
}

class PremiumRulesDto {
  @IsOptional() @IsBoolean() overtime?: boolean;
  @IsOptional() @IsBoolean() night?: boolean;
  @IsOptional() @IsBoolean() restDay?: boolean;
  @IsOptional() @IsBoolean() specialDay?: boolean;
  @IsOptional() @IsBoolean() regularHoliday?: boolean;
  @IsOptional() @IsBoolean() holidayNotWorked?: boolean;
  @IsOptional() @IsBoolean() paidLeave?: boolean;
  @IsOptional() @IsBoolean() late?: boolean;
  @IsOptional() @IsBoolean() absent?: boolean;
}

class SalaryCoversDto {
  @IsOptional() @IsBoolean() restDays!: boolean | null;
  @IsOptional() @IsBoolean() specialDays!: boolean | null;
  @IsOptional() @IsBoolean() regularHolidays!: boolean | null;
}

const DAYS = { message: 'Type the working days per year, from 200 to 400' };

/** Only what is sent changes. */
export class PremiumSettingsDto {
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PremiumRulesDto)
  rules?: PremiumRulesDto;

  @IsOptional()
  @IsBoolean()
  overtimeByItself?: boolean;

  @IsOptional()
  @IsBoolean()
  needsDayBefore?: boolean;

  /** Hundredths of a percent by name; null = the official one. Checked by the service. */
  @IsOptional()
  @IsObject()
  percentages?: Record<string, number | null>;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, DAYS)
  @Min(200, DAYS)
  @Max(400, DAYS)
  daysPerYear?: number | null;

  /** What the salary pays for, with a number of days of the place's own. */
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => SalaryCoversDto)
  covers?: SalaryCoversDto | null;
}

export class OvertimeTickDto {
  @IsString()
  @MaxLength(80)
  memberId!: string;

  @Validate(IsDay)
  date!: string;

  @IsBoolean()
  ticked!: boolean;
}

export class LastOfMonthDto extends PeriodDto {
  @IsBoolean()
  isLastOfMonth!: boolean;
}

const YEAR = { message: 'Pick a year' };
const YEAR_AMOUNT = { message: 'Type an amount from ₱0 to ₱20,000,000' };

export class YearDto {
  @Type(() => Number)
  @IsInt(YEAR)
  @Min(2020, YEAR)
  @Max(2100, YEAR)
  year!: number;
}

export class OnOffDto {
  @IsBoolean()
  isOn!: boolean;
}

/** Null = take back what was typed. */
export class YearAmountDto extends YearDto {
  @IsString()
  @MaxLength(80)
  memberId!: string;

  @ValidateIf((o: YearAmountDto) => o.centavos !== null)
  @IsInt(YEAR_AMOUNT)
  @Min(0, YEAR_AMOUNT)
  @Max(20 * HIGHEST_AMOUNT, YEAR_AMOUNT)
  centavos!: number | null;
}

export class ThirteenthLockDto extends YearDto {
  @Validate(IsDay)
  paidOn!: string;

  /** ThirteenthView.fingerprint: what was on the page is what gets locked. */
  @IsString()
  @MaxLength(80)
  fingerprint!: string;
}

export class ThirteenthFileDto extends YearDto {
  /** One locked payment instead of the year as it is now. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  paymentId?: string;
}

class YearSoFarDto {
  @IsInt(YEAR_AMOUNT) @Min(0, YEAR_AMOUNT) @Max(20 * HIGHEST_AMOUNT, YEAR_AMOUNT) taxableCentavos!: number;
  @IsInt(YEAR_AMOUNT) @Min(0, YEAR_AMOUNT) @Max(20 * HIGHEST_AMOUNT, YEAR_AMOUNT) withheldCentavos!: number;
  /** All 13th month pay and bonuses, free or not. */
  @IsInt(YEAR_AMOUNT) @Min(0, YEAR_AMOUNT) @Max(20 * HIGHEST_AMOUNT, YEAR_AMOUNT) benefitsCentavos!: number;
}

const MONTHS = { message: 'Type the months, from 0 to 12' };
class OtherEmployerDto extends YearSoFarDto {
  /** Months paid there this year. Null = not known. */
  @IsOptional() @IsInt(MONTHS) @Min(0, MONTHS) @Max(12, MONTHS) months!: number | null;
}

class BeforeTap1kDto extends YearSoFarDto {
  /** TaxDetail.gap.day: everything before it. */
  @Validate(IsDay)
  day!: string;
}

/** Only what is sent changes; null takes it back. */
export class TaxPersonDto extends YearDto {
  @IsString()
  @MaxLength(80)
  memberId!: string;

  @IsOptional()
  @IsBoolean()
  minimumWage?: boolean | null;

  /** The first day of that answer. Left out = always. */
  @IsOptional()
  @Validate(IsDay)
  startsOn?: string;

  @IsOptional()
  @IsBoolean()
  earlierEmployer?: boolean | null;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => OtherEmployerDto)
  other?: OtherEmployerDto | null;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => BeforeTap1kDto)
  before?: BeforeTap1kDto | null;
}

export class PaydayDto extends PeriodDto {
  @Validate(IsDay)
  paidOn!: string;
}
