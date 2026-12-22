import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  Min,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { PaySchedule, PayUnit } from '@prisma/client';
import { isDay } from './pay-periods';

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

export class CsvDto extends PeriodDto {
  @IsIn(['people', 'days'])
  kind!: 'people' | 'days';

  /** An older version instead of the period as it is now. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  recordId?: string;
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
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 200, { message: 'A reason is required (at most 200 characters)' })
  reason!: string;
}
