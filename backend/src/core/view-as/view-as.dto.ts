import { Transform } from 'class-transformer';
import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class StartViewAsDto {
  @IsUUID()
  tenantId: string;
}

export class FullAccessDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(10, { message: 'Write a reason of at least 10 characters' })
  @MaxLength(500)
  reason: string;
}
