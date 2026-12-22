import { Transform } from 'class-transformer';
import { Equals, IsIn, IsNotEmpty, IsObject, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { KEYS, type OfficialKey } from './official-rates.service';

const Trim = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

export class DraftDto {
  @IsIn(KEYS)
  benefit: OfficialKey;

  /** YYYY-MM */
  @IsString()
  from: string;

  @IsString()
  through: string;

  /** The circular, by number. */
  @Trim()
  @IsString()
  @Length(3, 200, { message: 'Type the name or number of the circular' })
  issuance: string;

  @IsString()
  @MaxLength(1000)
  source: string;

  /** Checked field by field in rate-numbers.ts. */
  @IsObject()
  numbers: object;
}

export class ConfirmDto {
  @IsString()
  @IsNotEmpty()
  seen: string;

  /** Ticked: "I compared these with the official paper". */
  @Equals(true, { message: 'Compare the numbers with the official paper first' })
  compared: boolean;
}

export class StillValidDto {
  @IsString()
  rateId: string;

  @IsString()
  through: string;

  @Equals(true, { message: 'Open the official source and compare first' })
  compared: boolean;
}

export class PageUrlDto {
  @Trim()
  @IsString()
  @MaxLength(1000)
  url: string;
}

export class SeenDto {
  /** The code of the reading that was on the screen. Left out: the page was looked at by hand. */
  @IsOptional()
  @IsString()
  reading?: string;
}
