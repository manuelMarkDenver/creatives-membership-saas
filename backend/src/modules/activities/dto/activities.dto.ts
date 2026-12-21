import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, Length } from 'class-validator';
import { Transform } from 'class-transformer';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateActivityDto {
  @Transform(trim)
  @IsString()
  @Length(1, 40, { message: 'Name must be 1 to 40 characters' })
  name!: string;
}

export class UpdateActivityDto {
  @Transform(trim)
  @IsOptional()
  @IsString()
  @Length(1, 40, { message: 'Name must be 1 to 40 characters' })
  name?: string;

  /** true = archive (hidden on the tablet), false = bring back. */
  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}

export class ReorderActivitiesDto {
  /** Activity ids in the new order. Ids not listed keep their place after the listed ones. */
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  ids!: string[];
}
