import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** GET /admin/hours query. Dates are local days in Asia/Manila, inclusive. */
export class GetHoursQueryDto {
  @Matches(DATE_ONLY, { message: 'from must be YYYY-MM-DD' })
  from!: string;

  @Matches(DATE_ONLY, { message: 'to must be YYYY-MM-DD' })
  to!: string;

  /** A branch id, or "all" / omitted for every branch the caller can see. */
  @IsString()
  @IsOptional()
  branchId?: string;

  /** A person's User id, or "all" / omitted for everyone. */
  @IsString()
  @IsOptional()
  memberId?: string;
}

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** One correction. ADD needs kind, at, branchId (+ activityId for an activity); CHANGE needs target and at; CANCEL needs target. */
export class HoursCorrectionItemDto {
  @IsIn(['ADD', 'CHANGE', 'CANCEL'])
  action!: 'ADD' | 'CHANGE' | 'CANCEL';

  /** ADD only: what to add. */
  @IsOptional()
  @IsIn(['TAP', 'ACTIVITY_START', 'ACTIVITY_END'])
  kind?: 'TAP' | 'ACTIVITY_START' | 'ACTIVITY_END';

  /** CHANGE / CANCEL: "e:<eventId>" (a tap or activity event) or "c:<correctionId>" (one added on the web). */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  target?: string;

  /** ADD of an activity start / end. */
  @IsOptional()
  @IsString()
  activityId?: string;

  /** ADD: the branch the event belongs to. */
  @IsOptional()
  @IsString()
  branchId?: string;

  /** ADD / CHANGE: the new time (ISO 8601 with offset). Same local day as `date`, not in the future. */
  @IsOptional()
  @IsISO8601({ strict: true })
  at?: string;
}

/** POST /admin/hours/corrections. All items share the person, the day and the reason; saved together or not at all. */
export class CreateHoursCorrectionsDto {
  @IsString()
  memberId!: string;

  /** The row's local day (YYYY-MM-DD, Asia/Manila). */
  @Matches(DATE_ONLY, { message: 'date must be YYYY-MM-DD' })
  date!: string;

  @Transform(trim)
  @IsString()
  @Length(1, 200, { message: 'A reason is required (at most 200 characters)' })
  reason!: string;

  /**
   * Hours for a day without any taps. Refused when the day has some by now, or when these times would
   * become part of the shift before or after.
   */
  @IsOptional()
  @IsBoolean()
  newDay?: boolean;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => HoursCorrectionItemDto)
  items!: HoursCorrectionItemDto[];
}
