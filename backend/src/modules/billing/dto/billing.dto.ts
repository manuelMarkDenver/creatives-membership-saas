import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PRICE_GROUP_KEYS } from '../../place-types/price-groups';
import type { PriceGroupKey } from '../../place-types/price-groups';
import type { Cycle } from '../billing-rules';

export const MAX_BLOCKS = 1000;
export const PAYMENT_METHODS = [
  'Cash',
  'GCash',
  'Maya',
  'Bank transfer',
  'Other',
] as const;

/** Blocks to add on top of the ones in use. */
export class AddBlocksDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_BLOCKS)
  add: number;
}

export class RenewalDto {
  @IsIn(['MONTHLY', 'YEARLY'])
  cycle: Cycle;

  /** Blocks for the next period. Omitted: the reduction already chosen, else the same as now. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_BLOCKS)
  blocks?: number;
}

export class NextBlocksDto {
  /** Fewer blocks from the next period on. null = keep the same. */
  @ValidateIf((o: NextBlocksDto) => o.blocks !== null)
  @IsInt()
  @Min(1)
  @Max(MAX_BLOCKS)
  blocks: number | null;
}

export class MarkPaidDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  method: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;
}

/** Super admin changes. Only the fields sent are changed. */
export class UpdateBillingDto {
  /** Another price group for this place; null = back to its place type's group. */
  @IsOptional()
  @IsIn([...PRICE_GROUP_KEYS])
  priceGroup?: PriceGroupKey | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_BLOCKS)
  blocks?: number;

  @IsOptional()
  @IsBoolean()
  complimentary?: boolean;

  /** Replace the agreed prices with the ones in price-groups.ts today. */
  @IsOptional()
  @IsBoolean()
  useCurrentPrices?: boolean;
}

export class ExtendPeriodDto {
  /** The new last day of the period (YYYY-MM-DD, Asia/Manila). */
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  lastDay: string;
}
