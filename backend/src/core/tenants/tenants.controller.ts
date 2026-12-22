import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Patch,
  ForbiddenException,
} from '@nestjs/common';
import { TenantsService } from './tenants.service';
import { TenantQueryDto } from './dto/tenant-query.dto';
import { CreateTenantDto } from './dto/create-tenant.dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';
import {
  RBACGuard,
  RequiredRoles,
  RequiredAccessLevel,
} from '../guard/rbac.guard';
import { AuthGuard } from '../auth/auth.guard';
import { placeForLogin } from '../auth/place-for-login';
import { AccountantMay } from '../guard/accountant-access';
import type { User } from '@prisma/client';
import { Role, AccessLevel } from '@prisma/client';
import { assertSameTenant } from '../guard/tenant-scope';
import { GetUser } from '../auth/decorators/get-user.decorator';

@Controller('tenants')
@UseGuards(AuthGuard, RBACGuard)
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  @Get('system/stats')
  @RequiredRoles(Role.SUPER_ADMIN)
  async getSystemStats() {
    return this.tenantsService.getSystemStats();
  }

  @Get()
  @RequiredRoles(Role.SUPER_ADMIN)
  async findAll(@Query() query: TenantQueryDto) {
    return this.tenantsService.listTenants(query.category);
  }

  @Get('public/list')
  async getPublicTenantList() {
    // Public endpoint for tenant selection during OAuth
    return this.tenantsService.getPublicTenantList();
  }

  /** The web reads the signed-in user's own tenant here; a super admin may read any. */
  @Get(':id')
  @AccountantMay()
  async getTenant(@Param('id') id: string, @GetUser() user: User) {
    assertSameTenant(user, id, 'Tenant not found');
    return placeForLogin(user.role, await this.tenantsService.getTenant(id));
  }

  @Post()
  @RequiredRoles(Role.SUPER_ADMIN)
  async create(@Body() createTenantDto: CreateTenantDto) {
    return this.tenantsService.createTenant(createTenantDto);
  }

  @Put(':id')
  @RequiredRoles(Role.SUPER_ADMIN)
  async update(
    @Param('id') id: string,
    @Body() updateTenantDto: UpdateTenantDto,
  ) {
    return this.tenantsService.updateTenant(id, updateTenantDto);
  }

  @Delete(':id')
  @RequiredRoles(Role.SUPER_ADMIN)
  async delete(@Param('id') id: string) {
    return this.tenantsService.deleteTenant(id);
  }

  @Patch(':id/free-branch-override')
  @RequiredRoles(Role.SUPER_ADMIN)
  async updateFreeBranchOverride(
    @Param('id') id: string,
    @Body() body: { override: number },
  ) {
    return this.tenantsService.updateFreeBranchOverride(id, body.override);
  }

  @Get(':id/owner')
  @RequiredRoles(Role.SUPER_ADMIN)
  async getTenantOwner(@Param('id') id: string) {
    return this.tenantsService.getTenantOwner(id);
  }

  @Put(':id/owner')
  @RequiredRoles(Role.SUPER_ADMIN)
  async updateTenantOwner(
    @Param('id') id: string,
    @Body()
    ownerData: {
      firstName?: string;
      lastName?: string;
      email?: string;
      phoneNumber?: string;
    },
  ) {
    return this.tenantsService.updateTenantOwner(id, ownerData);
  }

  @Post(':id/owner/reset-password')
  @RequiredRoles(Role.SUPER_ADMIN)
  async resetTenantOwnerPassword(@Param('id') id: string) {
    return this.tenantsService.resetTenantOwnerPassword(id);
  }

  // Onboarding endpoints - accessible by owners for their own tenant
  @Get(':id/onboarding-status')
  @RequiredRoles(Role.SUPER_ADMIN, Role.OWNER, Role.MANAGER)
  async getOnboardingStatus(@Param('id') id: string, @GetUser() user: User) {
    assertSameTenant(user, id, 'Tenant not found');
    return this.tenantsService.getTenantOnboardingStatus(id);
  }

  @Post(':id/complete-onboarding')
  @RequiredRoles(Role.SUPER_ADMIN, Role.OWNER)
  async completeOnboarding(@Param('id') id: string, @GetUser() user: User) {
    assertSameTenant(user, id, 'Tenant not found');
    return this.tenantsService.markOnboardingComplete(id);
  }

  @Post(':id/mark-password-changed')
  @RequiredRoles(Role.SUPER_ADMIN, Role.OWNER)
  async markPasswordChanged(@Param('id') id: string, @GetUser() user: User) {
    assertSameTenant(user, id, 'Tenant not found');
    return this.tenantsService.markOwnerPasswordChanged(id);
  }

  // Tenant settings endpoints - accessible by owners for their own tenant
  // Read by the add-member form too, so managers and staff may read them; only owners change them.
  @Get('current/settings')
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.STAFF)
  async getTenantSettings(@GetUser() user: any) {
    return this.tenantsService.getTenantSettings(user);
  }

  @Put('current/admin-emails')
  @RequiredRoles(Role.OWNER)
  async updateTenantAdminEmails(
    @GetUser() user: any,
    @Body()
    body: {
      adminEmailRecipients: string[];
      emailNotificationsEnabled: boolean;
    },
  ) {
    return this.tenantsService.updateTenantAdminEmails(
      user,
      body.adminEmailRecipients,
      body.emailNotificationsEnabled,
    );
  }

  @Put('current/settings')
  @RequiredRoles(Role.OWNER)
  async updateTenantSettings(
    @GetUser() user: any,
    @Body()
    body: {
      welcomeEmailEnabled?: boolean;
      tenantSignupNotificationEnabled?: boolean;
      tabletPhotosEnabled?: boolean;
    },
  ) {
    return this.tenantsService.updateTenantSettings(user, body);
  }
}
