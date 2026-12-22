import { HolidayKind } from '@prisma/client';
import { Transform } from 'class-transformer';
import { Equals, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export const Trim = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));
/** Left out is fine, null isn't. */
export const Optional = () => ValidateIf((_, value) => value !== undefined);

export class VersionDto {
  /** Checked day by day in schedule-rules.ts. */
  @IsArray()
  days: unknown[];

  @IsInt()
  @Min(0)
  @Max(120)
  graceMinutes: number;
}

export class NewScheduleDto extends VersionDto {
  @Trim()
  @IsString()
  @Length(1, 60, { message: 'Type a name of at most 60 characters' })
  name: string;

  /** It becomes the place's usual one from this day on. */
  @Optional()
  @IsString()
  usualFrom?: string;
}

export class NewVersionDto extends VersionDto {
  @IsString()
  startsOn: string;
}

export class ChangeScheduleDto {
  @Optional()
  @Trim()
  @IsString()
  @Length(1, 60, { message: 'Type a name of at most 60 characters' })
  name?: string;

  @Optional()
  @IsBoolean()
  archived?: boolean;
}

export class UsualDto {
  /** Null = no usual schedule from then on. */
  @ValidateIf((_, value) => value !== null)
  @IsString()
  scheduleId: string | null;

  @IsString()
  startsOn: string;
}

export class PersonScheduleDto extends UsualDto {
  /** Back to the place's usual one. */
  @IsOptional()
  @IsBoolean()
  followsUsual?: boolean;
}

export class HolidayDraftDto {
  @IsInt()
  year: number;

  /** Checked day by day in holidays.ts. */
  @IsArray()
  days: unknown[];

  /** The proclamation, by number. */
  @Trim()
  @IsString()
  @Length(3, 200, { message: 'Type the name or number of the proclamation' })
  issuance: string;

  @IsString()
  @MaxLength(1000)
  source: string;
}

export class ConfirmHolidaysDto {
  @IsString()
  @IsNotEmpty()
  seen: string;

  /** Ticked: "I compared these with the proclamation". */
  @Equals(true, { message: 'Compare the days with the proclamation first' })
  compared: boolean;
}

export class PlaceHolidayDto {
  @IsString()
  date: string;

  @Trim()
  @IsString()
  @Length(1, 100, { message: 'Type a name of at most 100 characters' })
  name: string;

  /** Left out: this day of the list doesn't count here. */
  @Optional()
  @IsIn(Object.values(HolidayKind))
  kind?: HolidayKind;
}

export class LeaveKindDto {
  @Trim()
  @IsString()
  @Length(1, 60, { message: 'Type a name of at most 60 characters' })
  name: string;

  @IsBoolean()
  paid: boolean;

  /** Whole or half days. Null = no limit. */
  @ValidateIf((_, value) => value !== null)
  @IsNumber()
  @Min(0.5)
  @Max(366)
  daysPerYear: number | null;

  /** On the leave page: also for up to a week afterwards. */
  @Optional()
  @IsBoolean()
  askAfterwards?: boolean;
}

export class ChangeLeaveKindDto {
  @Optional()
  @Trim()
  @IsString()
  @Length(1, 60, { message: 'Type a name of at most 60 characters' })
  name?: string;

  @Optional()
  @IsBoolean()
  paid?: boolean;

  @IsOptional() // null = no limit
  @IsNumber()
  @Min(0.5)
  @Max(366)
  daysPerYear?: number | null;

  /** On the leave page: also for up to a week afterwards. */
  @Optional()
  @IsBoolean()
  askAfterwards?: boolean;

  @Optional()
  @IsBoolean()
  archived?: boolean;
}

export class LeaveDto {
  @IsString()
  memberId: string;

  @IsString()
  kindId: string;

  @IsString()
  from: string;

  @IsString()
  to: string;

  /** Half of each day. */
  @IsBoolean()
  half: boolean;

  @Optional()
  @Trim()
  @IsString()
  @MaxLength(200)
  note?: string;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** The same days and person as GET /admin/hours. */
export class MarksQueryDto {
  @Matches(DATE_ONLY, { message: 'from must be YYYY-MM-DD' })
  from: string;

  @Matches(DATE_ONLY, { message: 'to must be YYYY-MM-DD' })
  to: string;

  @IsOptional()
  @IsString()
  memberId?: string;
}
