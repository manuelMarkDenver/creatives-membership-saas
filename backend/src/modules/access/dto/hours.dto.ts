import { IsOptional, IsString, Matches } from 'class-validator';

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
