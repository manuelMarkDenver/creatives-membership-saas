import { HolidayKind } from '@prisma/client';
import { Transform } from 'class-transformer';
import { Equals, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Length, Max, MaxLength, Min, ValidateIf } from 'class-validator';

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
