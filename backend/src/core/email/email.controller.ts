import {
  Controller,
  Post,
  Get,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { EmailService } from './email.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthGuard } from '../auth/auth.guard';
import { RoleGuard } from '../auth/guards/role.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';

@Controller('email')
@UseGuards(AuthGuard, RoleGuard)
export class EmailController {
  constructor(
    private readonly emailService: EmailService,
    private readonly prisma: PrismaService,
  ) {}

  /** A super admin picks the tenant (or none); everyone else always gets their own. */
  private tenantFor(user: User, requested?: string): string | undefined {
    if (user.role === 'SUPER_ADMIN') return requested;
    if (!user.tenantId) {
      throw new ForbiddenException(
        'Access denied: this account is not linked to a tenant',
      );
    }
    return user.tenantId;
  }

  /** Global templates (no tenant) and other tenants' templates are the super admin's to change. */
  private async assertTemplateAccess(id: string, user: User) {
    if (user.role === 'SUPER_ADMIN') return;
    const template = await this.prisma.emailTemplate.findFirst({
      where: { id, tenantId: this.tenantFor(user) },
      select: { id: true },
    });
    if (!template) throw new NotFoundException('Email template not found');
  }

  // Template Management
  @Get('templates')
  @Roles('OWNER', 'MANAGER', 'SUPER_ADMIN')
  async getTemplates(
    @GetUser() user: User,
    @Query('tenantId') tenantId?: string,
  ) {
    return this.prisma.emailTemplate.findMany({
      where: {
        OR: [
          { tenantId: this.tenantFor(user, tenantId) },
          { tenantId: null }, // Global templates
        ],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Post('templates')
  @Roles('OWNER', 'SUPER_ADMIN')
  async createTemplate(
    @Body()
    data: {
      tenantId?: string;
      templateType: string;
      name: string;
      subject: string;
      htmlContent: string;
      textContent?: string;
      variables?: any;
    },
    @GetUser() user: User,
  ) {
    return this.prisma.emailTemplate.create({
      data: {
        ...data,
        tenantId: this.tenantFor(user, data.tenantId),
        isActive: true,
      },
    });
  }

  @Put('templates/:id')
  @Roles('OWNER', 'SUPER_ADMIN')
  async updateTemplate(
    @Param('id') id: string,
    @Body()
    data: Partial<{
      name: string;
      subject: string;
      htmlContent: string;
      textContent: string;
      variables: any;
      isActive: boolean;
    }>,
    @GetUser() user: User,
  ) {
    await this.assertTemplateAccess(id, user);
    const { name, subject, htmlContent, textContent, variables, isActive } =
      data;
    return this.prisma.emailTemplate.update({
      where: { id },
      data: { name, subject, htmlContent, textContent, variables, isActive },
    });
  }

  @Delete('templates/:id')
  @Roles('OWNER', 'SUPER_ADMIN')
  async deleteTemplate(@Param('id') id: string, @GetUser() user: User) {
    await this.assertTemplateAccess(id, user);
    return this.prisma.emailTemplate.update({
      where: { id },
      data: { isActive: false },
    });
  }

  // Email Logs
  @Get('logs')
  @Roles('OWNER', 'SUPER_ADMIN')
  async getEmailLogs(
    @GetUser() user: User,
    @Query('tenantId') tenantId?: string,
    @Query('status') status?: string,
    @Query('limit') limit = 50,
  ) {
    return this.prisma.emailLog.findMany({
      where: {
        tenantId: this.tenantFor(user, tenantId),
        ...(status && { status }),
      },
      include: {
        template: true,
      },
      orderBy: { createdAt: 'desc' },
      take: parseInt(limit.toString()),
    });
  }

  // Send Emails
  @Post('send-welcome')
  @Roles('OWNER', 'MANAGER')
  async sendWelcomeEmail(
    @Body()
    data: {
      email: string;
      name: string;
      tenantId: string;
      membershipPlanName?: string;
      registrationDate?: string;
      startDate?: string;
      endDate?: string;
    },
    @GetUser() user: User,
  ) {
    await this.emailService.sendWelcomeEmail(
      data.email,
      data.name,
      this.tenantFor(user, data.tenantId)!,
      data.membershipPlanName,
      data.registrationDate,
      data.startDate,
      data.endDate,
    );
    return { success: true, message: 'Welcome email sent successfully' };
  }

  @Post('send-admin-alert')
  @Roles('SUPER_ADMIN') // Only super admin can send admin alerts
  async sendAdminAlert(
    @Body() data: { tenantName: string; ownerEmail: string; tenantId: string },
  ) {
    await this.emailService.sendAdminAlert(
      data.tenantName,
      data.ownerEmail,
      data.tenantId,
    );
    return { success: true, message: 'Admin alert sent successfully' };
  }

  @Post('send-tenant-notification')
  @Roles('SUPER_ADMIN') // Only super admin can send tenant notifications
  async sendTenantNotification(
    @Body()
    data: {
      tenantId: string;
      memberName: string;
      memberEmail: string;
      membershipPlanName?: string;
    },
  ) {
    await this.emailService.sendTenantNotification(
      data.tenantId,
      data.memberName,
      data.memberEmail,
      data.membershipPlanName,
    );
    return { success: true, message: 'Tenant notification sent successfully' };
  }
}
