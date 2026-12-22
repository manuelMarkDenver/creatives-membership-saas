import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { Optional, Trim } from '../work-days/work-days.dto';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** One line of plain text: no characters nobody can see. */
const OneLine = () =>
  Transform(({ value }: { value: unknown }) =>
    // eslint-disable-next-line no-control-regex
    typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g, ' ').trim() : value,
  );

export class SignInDto {
  @OneLine()
  @IsString()
  @Length(1, 30, { message: 'Type your employee code' })
  code: string;

  @Trim()
  @Matches(/^\d{6}$/, { message: 'The PIN has 6 digits' })
  pin: string;
}

export class SetPinDto extends SignInDto {
  @OneLine()
  @IsString()
  @Length(1, 20, { message: 'Type the one-time code' })
  oneTimeCode: string;
}

export class AskDto {
  @IsString()
  @MaxLength(60)
  kindId: string;

  @Matches(DAY, { message: 'Pick the first day' })
  from: string;

  @Matches(DAY, { message: 'Pick the last day' })
  to: string;

  /** Half of each day. */
  @IsBoolean()
  half: boolean;

  @Optional()
  @OneLine()
  @IsString()
  @MaxLength(200, { message: 'The note can have at most 200 characters' })
  note?: string;
}

export class ListQueryDto {
  @IsIn(['waiting', 'all'])
  show: 'waiting' | 'all';

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;
}

export class ApproveDto {
  /** The days on the screen when they pressed Approve. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @Matches(DAY, { each: true })
  dates: string[];
}

export class DeclineDto {
  @OneLine()
  @IsString()
  @Length(3, 200, { message: 'Type a short reason, of at most 200 characters' })
  reason: string;
}

export class LeavePageSettingsDto {
  @Optional()
  @IsBoolean()
  isOn?: boolean;

  @Optional()
  @IsBoolean()
  sendEmail?: boolean;
}
