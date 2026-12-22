import {
  IsEnum,
  IsOptional,
  IsString,
  IsEmail,
  IsBoolean,
  IsNotEmpty,
  IsIn,
} from 'class-validator';
import { BusinessCategory } from '@prisma/client';
import { PLACE_TYPE_KEYS } from '../../../modules/place-types/place-types';

export class RegisterTenantDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsEnum(BusinessCategory)
  category: BusinessCategory;

  /** Kind of place (see place-types.ts). Omitted: from the category. */
  @IsOptional()
  @IsIn(PLACE_TYPE_KEYS, { message: 'Unknown kind of place' })
  placeType?: string;

  @IsString()
  @IsNotEmpty()
  ownerFirstName: string;

  @IsString()
  @IsNotEmpty()
  ownerLastName: string;

  @IsEmail()
  @IsNotEmpty()
  ownerEmail: string;

  @IsOptional()
  @IsString()
  ownerPhoneNumber?: string; // Optional for MVP, collected for future SMS

  @IsBoolean()
  @IsOptional()
  agreeToTerms?: boolean;
}
