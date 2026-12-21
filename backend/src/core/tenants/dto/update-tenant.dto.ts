import { PartialType } from '@nestjs/mapped-types';
import { CreateTenantDto } from './create-tenant.dto';
import { IsOptional, IsString, IsBoolean, IsArray, IsObject } from 'class-validator';

export class UpdateTenantDto extends PartialType(CreateTenantDto) {
  @IsOptional()
  @IsString()
  slug?: string; // we allow it in type but don't expect it from client

  /**
   * Super admin: this place's feature switches on top of its type, e.g. { hours: true }.
   * null or {} = back to the type's defaults. Unknown keys are dropped.
   */
  @IsOptional()
  @IsObject()
  featureOverrides?: Record<string, boolean> | null;

  // Email notification preferences
  @IsOptional()
  @IsBoolean()
  emailNotificationsEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  welcomeEmailEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  adminAlertEmailEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  tenantNotificationEmailEnabled?: boolean;

  @IsOptional()
  @IsString()
  digestFrequency?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  adminEmailRecipients?: string[];
}
