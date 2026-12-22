import { Transform } from 'class-transformer';
import { IsArray, IsBoolean, IsInt, IsOptional, IsString, Length, Max, Min, ValidateIf } from 'class-validator';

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
