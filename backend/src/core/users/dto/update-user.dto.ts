import { PartialType } from '@nestjs/mapped-types';
import {
  IsBoolean,
  IsOptional,
  Matches,
  IsDateString,
  IsString,
  IsUUID,
  IsObject,
  IsNumber,
  IsEnum,
  IsIn,
  ValidateIf,
} from 'class-validator';
import { AVATARS } from '../../../modules/sync/avatars';
import { CreateUserDto } from './create-user.dto';

export class UpdateUserDto extends PartialType(CreateUserDto) {
  // Override tenantId to be optional for updates
  @IsOptional()
  @IsUUID()
  tenantId?: string;

  // Override firstName and lastName to be optional for updates
  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsString()
  photoUrl?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsObject()
  businessData?: any;

  @IsOptional()
  @IsDateString()
  deletedAt?: string;

  @IsOptional()
  @IsString()
  deletedBy?: string;

  // Gym Member Profile fields
  /** Shown when there is no photo. null = the plain one. */
  @IsOptional()
  @IsIn(AVATARS, { message: 'Unknown avatar' })
  avatar?: string | null;

  // Only for people who work here (modules/access/employee-codes.ts checks them)
  /** Employee code, unique in the place. */
  @IsOptional()
  @IsString()
  externalMemberId?: string | null;

  /** Start date. */
  @ValidateIf((d: UpdateUserDto) => d.joinedDate !== undefined)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Start date must be a date' })
  joinedDate?: string;

  /** Last day they worked here. null = still here. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Last day must be a date' })
  endedOn?: string | null;

  /** No fixed hours. */
  @IsOptional()
  @IsBoolean()
  flexibleHours?: boolean;

  @IsOptional()
  @IsString()
  emergencyContactName?: string;

  @IsOptional()
  @IsString()
  emergencyContactPhone?: string;

  @IsOptional()
  @IsString()
  emergencyContactRelation?: string;

  @IsOptional()
  @IsString()
  medicalConditions?: string;

  @IsOptional()
  @IsString()
  fitnessGoals?: string;

  @IsOptional()
  @IsString()
  preferredTrainer?: string;

  @IsOptional()
  @IsString()
  trainerContactNumber?: string;

  @IsOptional()
  @IsString()
  gender?: string;

  @IsOptional()
  @IsNumber()
  height?: number;

  @IsOptional()
  @IsNumber()
  weight?: number;

  @IsOptional()
  @IsObject()
  allergies?: any;

  @IsOptional()
  @IsDateString()
  lastVisit?: string;

  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @IsOptional()
  @IsNumber()
  totalVisits?: number;

  @IsOptional()
  @IsString()
  fitnessLevel?: string;

  @IsOptional()
  @IsObject()
  notifications?: any;

  @IsOptional()
  @IsString()
  favoriteEquipment?: string;

  @IsOptional()
  @IsNumber()
  averageVisitsPerWeek?: number;

  @IsOptional()
  @IsString()
  preferredWorkoutTime?: string;

  @IsOptional()
  @IsObject()
  membershipHistory?: any;

  @IsOptional()
  @IsObject()
  profileMetadata?: any;

  // Branch relationship fields
  @IsOptional()
  @IsUUID()
  primaryBranchId?: string;

  @IsOptional()
  @IsEnum(['SINGLE_BRANCH', 'MULTI_BRANCH', 'ALL_BRANCHES'])
  accessLevel?: 'SINGLE_BRANCH' | 'MULTI_BRANCH' | 'ALL_BRANCHES';
}
