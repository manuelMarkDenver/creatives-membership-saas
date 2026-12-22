import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { AccountantMay } from '../../core/guard/accountant-access';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { placeOf } from '../../core/guard/tenant-scope';
import { CreateActivityDto, CreateStaffBreakDto, ReorderActivitiesDto, UpdateActivityDto } from './dto/activities.dto';
import { ActivitiesService } from './activities.service';

/** Tablets are sent nothing bigger (sync-photos.service.ts). */
const MAX_PICTURE_BYTES = 1024 * 1024;
const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

/**
 * Settings → Activities: the defaults IN / OUT (renamable, never removed) and the custom
 * ones a person who is IN can pick on the tablet. Rows are never deleted: Remove = archive, and
 * Restore (archived: false) may carry a new name when the old one is taken. One list per tenant (all branches share it).
 * Owner and managers of the caller's own tenant; a super admin for the place picked in the menu.
 */
@Controller('admin/activities')
@UseGuards(AuthGuard, RBACGuard)
export class ActivitiesController {
  constructor(private activities: ActivitiesService) {}

  @Get()
  @AccountantMay() // to pick from when correcting hours
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  list(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.list(placeOf(user, picked));
  }

  @Post()
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  create(@Body() body: CreateActivityDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.create(placeOf(user, picked), body.name, user.id);
  }

  /** Staff breaks: a list of its own (same rules, same PATCH). Empty at a place without staff. */
  @Get('staff')
  @AccountantMay() // to pick from when correcting hours
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  listStaffBreaks(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.listStaffBreaks(placeOf(user, picked));
  }

  @Post('staff')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  createStaffBreak(@Body() body: CreateStaffBreakDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.createStaffBreak(placeOf(user, picked), body, user.id);
  }

  @Put('order')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  reorder(@Body() body: ReorderActivitiesDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.reorder(placeOf(user, picked), body.ids);
  }

  @Patch(':id')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  update(@Param('id') id: string, @Body() body: UpdateActivityDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.update(placeOf(user, picked), id, body);
  }

  /** IN / OUT only: their name back to "IN" / "OUT". */
  @Post(':id/revert')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  revert(@Param('id') id: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.revertToDefault(placeOf(user, picked), id);
  }

  /** Shown on its button on the tablet. The website makes it small first. */
  @Post(':id/picture')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  @UseInterceptors(FileInterceptor('picture', { limits: { fileSize: MAX_PICTURE_BYTES, files: 1 } }))
  setPicture(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    if (!file || !PICTURE_TYPES.includes(file.mimetype)) throw new BadRequestException('Pick a JPG, PNG, GIF or WebP picture');
    return this.activities.setPicture(placeOf(user, picked), id, file);
  }

  @Delete(':id/picture')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  removePicture(@Param('id') id: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.removePicture(placeOf(user, picked), id);
  }
}
