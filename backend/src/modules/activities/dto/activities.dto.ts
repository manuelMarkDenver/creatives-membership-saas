import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, Min, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { ACTIVITY_COLORS, ACTIVITY_ICONS } from '../activity-looks';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

const MINUTES = { message: 'Minutes must be a whole number from 1 to 720' };

/** Staff breaks only. Minutes: null = no limit. */
class BreakRulesDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  paid?: boolean;

  @IsOptional()
  @IsInt(MINUTES)
  @Min(1, MINUTES)
  @Max(720, MINUTES)
  minMinutes?: number | null;

  @IsOptional()
  @IsInt(MINUTES)
  @Min(1, MINUTES)
  @Max(720, MINUTES)
  maxMinutes?: number | null;
}

export class CreateActivityDto {
  @Transform(trim)
  @IsString()
  @Length(1, 40, { message: 'Name must be 1 to 40 characters' })
  name!: string;
}

export class CreateStaffBreakDto extends BreakRulesDto {
  @Transform(trim)
  @IsString()
  @Length(1, 40, { message: 'Name must be 1 to 40 characters' })
  name!: string;
}

export class UpdateActivityDto extends BreakRulesDto {
  @Transform(trim)
  @IsOptional()
  @IsString()
  @Length(1, 40, { message: 'Name must be 1 to 40 characters' })
  name?: string;

  /** true = archive (hidden on the tablet), false = bring back. */
  @IsOptional()
  @IsBoolean()
  archived?: boolean;

  /** null = none. Setting one takes the picture away. */
  @IsOptional()
  @IsIn(ACTIVITY_ICONS, { message: 'Unknown icon' })
  icon?: string | null;

  /** null = the usual color. */
  @IsOptional()
  @IsIn(ACTIVITY_COLORS, { message: 'Unknown color' })
  color?: string | null;
}

export class ReorderActivitiesDto {
  /** Activity ids in the new order. Ids not listed keep their place after the listed ones. */
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  ids!: string[];
}
