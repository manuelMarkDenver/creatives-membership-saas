import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import type { TapsShown } from '../taps.service';

/** GET /admin/taps query. */
export class GetTapsQueryDto {
  /** Local day in Asia/Manila. */
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date!: string;

  /** A branch id, or "all" / omitted for every branch the caller can see. */
  @IsString()
  @IsOptional()
  branchId?: string;

  @IsIn(['all', 'in', 'refused', 'walk-ins'])
  @IsOptional()
  show?: TapsShown;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  @IsOptional()
  page?: number;
}
