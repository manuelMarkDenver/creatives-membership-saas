import { worksShifts } from '../../modules/access/shift-days';
import {
  giveMissingCodes,
  WORK_FIELDS,
  type WorkDetails,
  workDetailsData,
} from '../../modules/access/employee-codes';
import { NotificationsService } from '../notifications/notifications.service';
import type { StorageProvider } from '../storage/storage-provider.interface';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  InternalServerErrorException,
  Logger,
  Inject,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { Prisma, Role } from '@prisma/client';
import { STORAGE_PROVIDER } from '../storage/storage.module';
import { BillingService } from '../../modules/billing/billing.service';
import { lostWith, recordLoginChange } from '../auth/login-changes';
import { assertSameTenant, TenantCaller } from '../guard/tenant-scope';
import {
  lockMember,
  NOTHING_TO_REOPEN,
  reopenCancelledPass,
} from '../../modules/gym/passes/pass-sales';
import { NOT_HIDDEN } from '../../modules/gym/passes/pass-changes';
import {
  countryOf,
  phoneSearches,
  phoneToSave,
} from '../../common/utils/ph-phone';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
    @Inject(STORAGE_PROVIDER) private storageService: StorageProvider,
    private billingService: BillingService,
  ) {}

  /** 404 unless the user belongs to the caller's tenant. Returns the user's tenant. */
  async assertUserInTenant(
    id: string,
    caller: TenantCaller,
  ): Promise<{ tenantId: string | null }> {
    if (!this.isValidUUID(id)) {
      throw new BadRequestException('Invalid user ID format');
    }
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        tenantId: true,
        gymMemberProfile: { select: { tenantId: true } },
      },
    });
    const message = `User with ID '${id}' not found`;
    if (!user) {
      throw new NotFoundException(message);
    }
    const tenantId = user.tenantId ?? user.gymMemberProfile?.tenantId ?? null;
    assertSameTenant(caller, tenantId, message);
    return { tenantId };
  }

  /** Nobody can hand out a role above their own. */
  assertCanGrantRole(role: Role | undefined, caller: TenantCaller): void {
    if (!role || caller.role === Role.SUPER_ADMIN) return;
    if (
      role === Role.SUPER_ADMIN ||
      ((role === Role.OWNER || role === Role.ACCOUNTANT) &&
        caller.role !== Role.OWNER)
    ) {
      throw new ForbiddenException('You cannot give this role');
    }
  }

  /**
   * Nobody can change the account of someone above them: a manager can't touch the owner's, an accountant's,
   * or one that is let into Staff pay (with a new email they could sign in as them and see pay).
   */
  async assertCanChangeUser(id: string, caller: TenantCaller): Promise<void> {
    if (caller.role === Role.SUPER_ADMIN) return;
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { role: true, canManagePay: true },
    });
    const ownersOnly = user?.role === Role.ACCOUNTANT || user?.canManagePay;
    if (ownersOnly && caller.role !== Role.OWNER && caller.id !== id) {
      throw new ForbiddenException(
        'Access denied: only the owner can change this login',
      );
    }
    if (
      user?.role === Role.SUPER_ADMIN ||
      (user?.role === Role.OWNER && caller.role !== Role.OWNER)
    ) {
      throw new ForbiddenException("You cannot change this person's account");
    }
  }

  /** A user can't be moved to another tenant, or to another tenant's branch. */
  async assertUpdateStaysInTenant(
    userTenantId: string | null,
    data: UpdateUserDto,
    caller: TenantCaller,
  ): Promise<void> {
    if (data.tenantId) {
      assertSameTenant(caller, data.tenantId, 'Tenant not found');
    }
    if (data.primaryBranchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: data.primaryBranchId },
        select: { tenantId: true },
      });
      if (!branch || branch.tenantId !== (data.tenantId ?? userTenantId)) {
        throw new NotFoundException('Branch not found');
      }
    }
  }

  async createUser(
    data: CreateUserDto,
    tenantId?: string | null,
    createdBy?: string,
  ) {
    try {
      // Validate required fields
      if (!data.firstName?.trim()) {
        throw new BadRequestException(
          'First name is required and cannot be empty',
        );
      }

      if (!data.lastName?.trim()) {
        throw new BadRequestException(
          'Last name is required and cannot be empty',
        );
      }

      // Validate email format if provided
      if (data.email && !this.isValidEmail(data.email)) {
        throw new BadRequestException('Invalid email format');
      }

      // Validate role if provided
      if (data.role && !Object.values(Role).includes(data.role)) {
        throw new BadRequestException(
          `Invalid role. Must be one of: ${Object.values(Role).join(', ')}`,
        );
      }

      // Clean and prepare data
      const userData: any = {
        firstName: data.firstName.trim(),
        lastName: data.lastName.trim(),
        tenantId: tenantId || null,
        email: data.email?.trim().toLowerCase() || null,
        phoneNumber: data.phoneNumber
          ? phoneToSave(
              data.phoneNumber,
              null,
              await countryOf(this.prisma, tenantId),
            )
          : null,
        notes: data.notes?.trim() || null,
        role: data.role || null,
        photoUrl: data.photoUrl || null,
        businessData: data.businessData || null,
      };

      const user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({ data: userData });
        if (created.role && created.role !== Role.CLIENT) {
          await recordLoginChange(tx, {
            type: 'LOGIN_ROLE',
            tenantId: created.tenantId,
            byUserId: createdBy,
            loginId: created.id,
            meta: { from: null, to: created.role },
          });
        }
        return created;
      });

      this.logger.log(
        `Created user: ${user.firstName} ${user.lastName} (${user.id})`,
      );
      return user;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') {
          const field = error.meta?.target as string[];
          if (field?.includes('email')) {
            throw new ConflictException(
              'A user with this email address already exists',
            );
          }
          throw new ConflictException(
            'A user with this information already exists',
          );
        }
        if (error.code === 'P2003') {
          throw new BadRequestException('Invalid data provided');
        }
      }

      this.logger.error(
        `Failed to create user: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'Failed to create user. Please try again.',
      );
    }
  }

  async getAllUsers() {
    try {
      const users = await this.prisma.user.findMany({
        include: {
          tenant: {
            select: {
              id: true,
              name: true,
              category: true,
              slug: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      // Refresh signed URLs for photos
      const usersWithFreshUrls = await Promise.all(
        users.map((user) => this.withFreshPhoto(user)),
      );

      this.logger.log(`Retrieved ${users.length} users`);
      return usersWithFreshUrls;
    } catch (error) {
      this.logger.error(
        `Failed to get all users: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'Failed to retrieve users. Please try again.',
      );
    }
  }

  /** The phones in a change, checked. One that is already saved passes, whatever it is. */
  private async phonesToSave(
    user: { id: string; tenantId: string | null; phoneNumber: string | null },
    data: UpdateUserDto,
  ) {
    const { phoneNumber, emergencyContactPhone, trainerContactNumber } = data;
    if (!phoneNumber && !emergencyContactPhone && !trainerContactNumber)
      return {};
    const country = await countryOf(this.prisma, user.tenantId);
    const profile =
      emergencyContactPhone || trainerContactNumber
        ? await this.prisma.gymMemberProfile.findUnique({
            where: { userId: user.id },
            select: { emergencyContactPhone: true, trainerContactNumber: true },
          })
        : null;
    return {
      ...(phoneNumber && {
        phoneNumber: phoneToSave(phoneNumber, user.phoneNumber, country),
      }),
      ...(emergencyContactPhone && {
        emergencyContactPhone: phoneToSave(
          emergencyContactPhone,
          profile?.emergencyContactPhone,
          country,
        ),
      }),
      ...(trainerContactNumber && {
        trainerContactNumber: phoneToSave(
          trainerContactNumber,
          profile?.trainerContactNumber,
          country,
        ),
      }),
    };
  }

  async updateUser(id: string, data: UpdateUserDto, changedBy?: string) {
    try {
      // Validate user ID format
      if (!this.isValidUUID(id)) {
        throw new BadRequestException('Invalid user ID format');
      }

      // Check if user exists
      const existingUser = await this.prisma.user.findUnique({
        where: { id },
      });

      if (!existingUser) {
        throw new NotFoundException(`User with ID '${id}' not found`);
      }

      await this.assertRoomFor(existingUser, data);

      // Clean and prepare update data
      const updateData: any = { ...data };
      if (updateData.firstName)
        updateData.firstName = updateData.firstName.trim();
      if (updateData.lastName) updateData.lastName = updateData.lastName.trim();
      if (updateData.email)
        updateData.email = updateData.email.trim().toLowerCase();
      Object.assign(updateData, await this.phonesToSave(existingUser, data));
      if (updateData.notes) updateData.notes = updateData.notes.trim();

      const workDetails: WorkDetails = {};
      for (const field of WORK_FIELDS) {
        if (updateData[field] !== undefined)
          workDetails[field] = updateData[field];
        delete updateData[field];
      }

      // Separate gym member profile fields
      const gymProfileFields = [
        'emergencyContactName',
        'emergencyContactPhone',
        'emergencyContactRelation',
        'medicalConditions',
        'fitnessGoals',
        'preferredTrainer',
        'trainerContactNumber',
        'gender',
        'height',
        'weight',
        'allergies',
        'lastVisit',
        'dateOfBirth',
        'totalVisits',
        'fitnessLevel',
        'notifications',
        'favoriteEquipment',
        'averageVisitsPerWeek',
        'preferredWorkoutTime',
        'membershipHistory',
        'profileMetadata',
        'primaryBranchId',
        'accessLevel',
        'avatar',
      ];

      const userUpdateData: any = {};
      const gymProfileUpdateData: any = {};

      Object.keys(updateData).forEach((key) => {
        if (gymProfileFields.includes(key)) {
          gymProfileUpdateData[key] = updateData[key];
        } else {
          userUpdateData[key] = updateData[key];
        }
      });

      // Update user, and the gym member profile if profile fields are provided. All or nothing.
      const { updatedUser, profileChanged } = await this.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${id} FOR UPDATE`;
          const before = await tx.user.findUniqueOrThrow({ where: { id } });
          const lost = lostWith(before, data);
          if (Object.keys(workDetails).length > 0)
            Object.assign(
              gymProfileUpdateData,
              await workDetailsData(tx, id, workDetails),
            );
          const updatedUser = await tx.user.update({
            where: { id },
            data: {
              ...userUpdateData,
              ...lost,
              updatedAt: new Date(),
            },
            include: {
              tenant: {
                select: {
                  id: true,
                  name: true,
                  category: true,
                },
              },
              gymMemberProfile: true,
            },
          });
          const by = {
            tenantId: before.tenantId,
            byUserId: changedBy,
            loginId: id,
          };
          if (updatedUser.role !== before.role) {
            await recordLoginChange(tx, {
              ...by,
              type: 'LOGIN_ROLE',
              meta: { from: before.role, to: updatedUser.role },
            });
          }
          if (before.canManagePay && lost.canManagePay === false) {
            await recordLoginChange(tx, { ...by, type: 'PAY_ACCESS_TAKEN' });
          }
          const profileChanged = Object.keys(gymProfileUpdateData).length > 0;
          if (profileChanged) {
            await tx.gymMemberProfile.upsert({
              where: { userId: id },
              update: { ...gymProfileUpdateData, updatedAt: new Date() },
              create: {
                userId: id,
                tenantId: existingUser.tenantId || updatedUser.tenantId,
                ...gymProfileUpdateData,
              },
            });
          }
          return { updatedUser, profileChanged };
        },
      );

      if (profileChanged) {
        // Refetch user with updated profile to return fresh data
        const userWithUpdatedProfile = await this.prisma.user.findUnique({
          where: { id },
          include: {
            tenant: {
              select: {
                id: true,
                name: true,
                category: true,
              },
            },
            gymMemberProfile: {
              include: {
                primaryBranch: true,
              },
            },
          },
        });

        if (!userWithUpdatedProfile) {
          throw new NotFoundException(
            `User with ID '${id}' not found after update`,
          );
        }

        this.logger.log(
          `Updated user with gym profile: ${userWithUpdatedProfile.firstName} ${userWithUpdatedProfile.lastName} (${id})`,
        );
        return userWithUpdatedProfile;
      }

      this.logger.log(
        `Updated user: ${updatedUser.firstName} ${updatedUser.lastName} (${id})`,
      );
      return updatedUser;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException ||
        error instanceof ConflictException
      ) {
        throw error;
      }

      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') {
          const field = error.meta?.target as string[];
          if (field?.includes('email')) {
            throw new ConflictException(
              'A user with this email address already exists',
            );
          }
        }
      }

      this.logger.error(
        `Failed to update user ${id}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'Failed to update user. Please try again.',
      );
    }
  }

  /** Refuses an edit that turns someone into one more counted member (restored, or made a member). */
  private async assertRoomFor(
    user: {
      id: string;
      role: Role | null;
      tenantId: string | null;
      deletedAt: Date | null;
    },
    change: {
      role?: Role | null;
      tenantId?: string | null;
      deletedAt?: string | null;
    },
  ) {
    const tenantId = change.tenantId ?? user.tenantId;
    const counts =
      (change.role ?? user.role) === Role.CLIENT &&
      !(change.deletedAt !== undefined ? change.deletedAt : user.deletedAt);
    const countedHere =
      user.role === Role.CLIENT && !user.deletedAt && user.tenantId === tenantId;
    if (tenantId && counts && !countedHere) {
      const staff = await this.prisma.gymMemberProfile.findFirst({
        where: { userId: user.id, tenantId, isStaff: true },
        select: { id: true },
      });
      if (staff) return; // free
      await this.billingService.assertCanAddPerson(tenantId);
    }
  }

  async deleteUser(id: string) {
    try {
      // Validate user ID format
      if (!this.isValidUUID(id)) {
        throw new BadRequestException('Invalid user ID format');
      }

      // Check if user exists
      const existingUser = await this.prisma.user.findUnique({
        where: { id },
      });

      if (!existingUser) {
        throw new NotFoundException(`User with ID '${id}' not found`);
      }

      // Employers must keep work records for years. Removing someone from the list keeps them.
      const profile = await this.prisma.gymMemberProfile.findUnique({
        where: { userId: id },
        select: { isStaff: true, tenant: { select: { placeType: true } } },
      });
      if (
        profile &&
        worksShifts(profile.tenant.placeType, profile.isStaff) &&
        (await this.prisma.event.count({ where: { memberId: id } })) > 0
      ) {
        throw new BadRequestException(
          'They have work hours on record, so they can only be removed from the list',
        );
      }

      // Hard delete the user
      await this.prisma.user.delete({
        where: { id },
      });

      this.logger.log(
        `Deleted user: ${existingUser.firstName} ${existingUser.lastName} (${id})`,
      );
      return { success: true, message: 'User deleted successfully' };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      this.logger.error(
        `Failed to delete user ${id}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'Failed to delete user. Please try again.',
      );
    }
  }

  async softDeleteUser(
    id: string,
    deletedBy: string,
    actionData?: { reason: string; notes?: string },
  ) {
    try {
      // Validate user ID format
      if (!this.isValidUUID(id)) {
        throw new BadRequestException('Invalid user ID format');
      }

      // Check if user exists and is not already deleted
      const existingUser = await this.prisma.user.findUnique({
        where: { id },
      });

      if (!existingUser) {
        throw new NotFoundException(`User with ID '${id}' not found`);
      }

      if (existingUser.deletedAt) {
        throw new BadRequestException('User is already deleted');
      }

      // Soft delete the user
      const deletedUser = await this.prisma.user.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          deletedBy,
          updatedAt: new Date(),
        },
        include: {
          tenant: {
            select: {
              id: true,
              name: true,
              category: true,
            },
          },
        },
      });

      this.logger.log(
        `Soft deleted user: ${deletedUser.firstName} ${deletedUser.lastName} (${id})`,
      );

      // Note: Audit logging for member operations is handled by GymMembersService

      return deletedUser;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      this.logger.error(
        `Failed to soft delete user ${id}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'Failed to delete user. Please try again.',
      );
    }
  }

  async restoreUser(
    id: string,
    performedBy?: string,
    actionData?: { reason: string; notes?: string },
  ) {
    try {
      // Validate user ID format
      if (!this.isValidUUID(id)) {
        throw new BadRequestException('Invalid user ID format');
      }

      // Get user with subscription information to determine restore type
      const existingUser = await this.prisma.user.findUnique({
        where: { id },
        include: {
          gymMemberSubscriptions: {
            where: NOT_HIDDEN,
            include: {
              gymMembershipPlan: true,
            },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
          tenant: {
            select: {
              id: true,
              name: true,
              category: true,
            },
          },
        },
      });

      if (!existingUser) {
        throw new NotFoundException(`User with ID '${id}' not found`);
      }

      // Determine what type of restoration is needed
      const isDeleted = !!existingUser.deletedAt;
      const latestSubscription = existingUser.gymMemberSubscriptions?.[0];
      const isCancelled = latestSubscription?.status === 'CANCELLED';

      // Check if user needs restoration
      if (!isDeleted && !isCancelled) {
        throw new BadRequestException(
          'User does not require restoration - already active and not deleted or cancelled',
        );
      }

      // Handle soft-deleted users (priority: deletion trumps cancellation)
      if (isDeleted) {
        await this.assertRoomFor(existingUser, { deletedAt: null });
        const restoredUser = await this.prisma.user.update({
          where: { id },
          data: {
            deletedAt: null,
            deletedBy: null,
            updatedAt: new Date(),
          },
          include: {
            tenant: {
              select: {
                id: true,
                name: true,
                category: true,
              },
            },
          },
        });

        // Note: Audit logging for member operations is handled by GymMembersService

        this.logger.log(
          `Restored deleted user: ${restoredUser.firstName} ${restoredUser.lastName} (${id})`,
        );
        return restoredUser;
      }

      // Handle cancelled subscriptions: give back the days left, up to the original end date
      if (isCancelled && latestSubscription) {
        const { tenantId } = latestSubscription;
        await this.prisma.$transaction(async (tx) => {
          await lockMember(tx, id);
          if (!(await reopenCancelledPass(tx, tenantId, id))) {
            throw NOTHING_TO_REOPEN();
          }
          await tx.gymMemberProfile.updateMany({
            where: { userId: id, tenantId, status: 'CANCELLED' },
            data: { status: 'ACTIVE' },
          });
        });
        const restoredUser = await this.prisma.user.update({
          where: { id },
          data: { updatedAt: new Date() },
          include: {
            tenant: { select: { id: true, name: true, category: true } },
          },
        });

        // Note: Audit logging for member operations is handled by GymMembersService

        this.logger.log(
          `Restored cancelled user: ${restoredUser.firstName} ${restoredUser.lastName} (${id})`,
        );
        return restoredUser;
      }

      // Should never reach here, but just in case
      throw new BadRequestException('Unable to determine restoration type');
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException ||
        error instanceof ConflictException
      ) {
        throw error;
      }

      this.logger.error(
        `Failed to restore user ${id}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'Failed to restore user. Please try again.',
      );
    }
  }

  async getUsersByTenant(
    tenantId: string,
    filters?: {
      role?: Role;
      /** Only people who work here apart from the place's own (isStaff). */
      isStaff?: boolean;
      search?: string;
      page?: number;
      limit?: number;
      requestingUserId?: string;
      requestingUserRole?: Role;
    },
  ) {
    try {
      // Validate tenant ID format
      if (!this.isValidUUID(tenantId)) {
        throw new BadRequestException('Invalid tenant ID format');
      }

      // Verify tenant exists
      const tenant = await this.prisma.tenant.findUnique({
        where: { id: tenantId },
      });

      if (!tenant) {
        throw new NotFoundException(`Tenant with ID '${tenantId}' not found`);
      }

      // Build where clause
      const whereClause: any = { tenantId };

      // Add role filter if provided
      if (filters?.role) {
        // Handle CLIENT role filtering - CLIENT is a platform role, not business role
        if (filters.role === 'CLIENT') {
          whereClause.role = 'CLIENT';
          // Everyone who belongs here, with or without a pass: homes and offices have none, and a
          // tablet can add someone before selling them one. A bare CLIENT (a lead) has neither.
          whereClause.AND = [
            {
              OR: [
                { gymMemberProfile: { isNot: null } },
                { gymMemberSubscriptions: { some: {} } },
              ],
            },
          ];
        } else {
          whereClause.role = filters.role;
        }
      }

      if (filters?.isStaff)
        whereClause.gymMemberProfile = { is: { isStaff: true } };

      // Add search filter if provided
      if (filters?.search) {
        whereClause.OR = [
          { firstName: { contains: filters.search, mode: 'insensitive' } },
          { lastName: { contains: filters.search, mode: 'insensitive' } },
          { email: { contains: filters.search, mode: 'insensitive' } },
          ...phoneSearches(filters.search).map((number) => ({
            phoneNumber: { contains: number, mode: 'insensitive' },
          })),
          // Of people who work here. A member's own number comes from an import and isn't shown.
          {
            gymMemberProfile: {
              is: {
                externalMemberId: {
                  contains: filters.search,
                  mode: 'insensitive',
                },
                ...(!worksShifts(tenant.placeType, false) && { isStaff: true }),
              },
            },
          },
        ];
      }

      // Apply branch-based filtering for MANAGER and STAFF roles
      if (
        filters?.requestingUserId &&
        filters?.requestingUserRole &&
        ['MANAGER', 'STAFF'].includes(filters.requestingUserRole)
      ) {
        // Get the requesting user's branch access
        const requestingUser = await this.prisma.user.findUnique({
          where: { id: filters.requestingUserId },
          include: {
            gymUserBranches: { select: { branchId: true } },
          },
        });

        const accessibleBranchIds =
          requestingUser?.gymUserBranches.map((ub) => ub.branchId) || [];

        if (accessibleBranchIds.length > 0) {
          // For members (CLIENT): their home branch, or a pass sold there, is one of the caller's branches
          if (filters.role === 'CLIENT' || whereClause.role === 'CLIENT') {
            whereClause.AND.push({
              OR: [
                {
                  gymMemberProfile: {
                    is: { primaryBranchId: { in: accessibleBranchIds } },
                  },
                },
                {
                  gymMemberSubscriptions: {
                    some: {
                      branchId: { in: accessibleBranchIds },
                      status: { in: ['ACTIVE', 'CANCELLED'] },
                    },
                  },
                },
              ],
            });
          }
          // For staff/managers, show users who have branch assignments in accessible branches
          else if (['MANAGER', 'STAFF'].includes(filters.role || '')) {
            const usersInAccessibleBranches =
              await this.prisma.gymUserBranch.findMany({
                where: {
                  branchId: { in: accessibleBranchIds },
                },
                select: { userId: true },
                distinct: ['userId'],
              });

            const staffUserIds = usersInAccessibleBranches.map(
              (ub) => ub.userId,
            );
            if (staffUserIds.length > 0) {
              // Include requesting user's tenant colleagues who share branches
              const existingIdFilter = whereClause.id;
              if (existingIdFilter) {
                // Intersect with existing filter
                whereClause.id = {
                  in: staffUserIds.filter((id) =>
                    existingIdFilter.in?.includes(id),
                  ),
                };
              } else {
                whereClause.id = { in: staffUserIds };
              }
            } else {
              whereClause.id = { in: [] }; // No accessible staff
            }
          }
        } else {
          // User has no branch assignments, show no results
          whereClause.id = { in: [] };
        }
      }

      // Handle pagination
      const page = filters?.page || 1;
      const limit = filters?.limit || 50;
      const skip = (page - 1) * limit;

      const users = await this.prisma.user.findMany({
        where: whereClause,
        include: {
          tenant: {
            select: {
              id: true,
              name: true,
              category: true,
            },
          },
          gymUserBranches: {
            include: {
              branch: {
                select: {
                  id: true,
                  name: true,
                  address: true,
                },
              },
            },
          },
          gymMemberProfile: {
            include: {
              primaryBranch: {
                select: {
                  id: true,
                  name: true,
                  address: true,
                },
              },
            },
          },
          gymMemberSubscriptions: {
            where: NOT_HIDDEN,
            include: {
              gymMembershipPlan: {
                select: {
                  id: true,
                  name: true,
                  price: true,
                  duration: true,
                  type: true,
                },
              },
              branch: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
            orderBy: {
              createdAt: 'desc',
            },
          },
          // Our own test cards, only at our demo places
          testCards: { where: { tenantId }, select: { uid: true }, take: 1 },
        },
        // id breaks ties, so no one is skipped or repeated between pages
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: limit,
      });

      await this.fillMissingCodes(tenantId, tenant.placeType, users);

      // Transform gymMemberSubscriptions to gymSubscriptions for frontend compatibility
      const fresh = await Promise.all(
        users.map((user) => this.withFreshPhoto(user)),
      );
      const transformedUsers = fresh.map((user) => ({
        ...user,
        gymSubscriptions: user.gymMemberSubscriptions,
        gymMemberSubscriptions: undefined, // Remove the original field
        testCards: undefined,
        ...(user.testCards.length > 0 && { hasTestCard: true }),
      }));

      this.logger.log(
        `Retrieved ${users.length} users for tenant ${tenant.name}`,
      );
      return transformedUsers;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      this.logger.error(
        `Failed to get users for tenant ${tenantId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'Failed to retrieve users. Please try again.',
      );
    }
  }

  /** Gives a code to whoever works here and has none yet. Never a reason to fail the list. */
  private async fillMissingCodes(
    tenantId: string,
    placeType: string,
    users: {
      id: string;
      role: Role | null;
      gymMemberProfile: {
        isStaff: boolean;
        externalMemberId: string | null;
      } | null;
    }[],
  ) {
    const waiting = users.filter(
      (u) =>
        u.role === Role.CLIENT &&
        u.gymMemberProfile &&
        !u.gymMemberProfile.externalMemberId &&
        worksShifts(placeType, u.gymMemberProfile.isStaff),
    );
    if (waiting.length === 0) return;
    try {
      await giveMissingCodes(this.prisma, tenantId);
      const given = await this.prisma.gymMemberProfile.findMany({
        where: { userId: { in: waiting.map((u) => u.id) } },
        select: { userId: true, externalMemberId: true },
      });
      const codes = new Map(given.map((p) => [p.userId, p.externalMemberId]));
      for (const u of waiting)
        u.gymMemberProfile!.externalMemberId = codes.get(u.id) ?? null;
    } catch (error) {
      this.logger.error(
        `No employee codes given at tenant ${tenantId}: ${(error as Error).message}`,
      );
    }
  }

  async getUser(id: string) {
    try {
      // Validate user ID format
      if (!this.isValidUUID(id)) {
        throw new BadRequestException('Invalid user ID format');
      }

      const user = await this.prisma.user.findUnique({
        where: { id },
        include: {
          tenant: {
            select: {
              id: true,
              name: true,
              category: true,
              slug: true,
            },
          },
          gymMemberProfile: true,
        },
      });

      if (!user) {
        throw new NotFoundException(`User with ID '${id}' not found`);
      }

      return user;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      this.logger.error(
        `Failed to get user ${id}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'Failed to retrieve user. Please try again.',
      );
    }
  }

  //         },
  //         isActive: true,
  //         ...(tenantId && { tenantId }),
  //       },
  //       include: {
  //         tenant: {
  //           select: { id: true, name: true, category: true },
  //         },
  //       },
  //       orderBy: {
  //         createdAt: 'asc',
  //       },
  //     });

  //     // Send notifications
  //     for (const user of users) {
  //       try {
  //         await this.notificationsService.sendMembershipExpiryNotification(user.id);
  //       } catch (notificationError) {
  //         this.logger.error(`Failed to send notification to user ${user.id}: ${notificationError.message}`);
  //       }
  //     }

  //     this.logger.log(`Found ${users.length} expiring users and sent notifications`);
  //     return users;
  //   } catch (error) {
  //     if (error instanceof BadRequestException) {
  //       throw error;
  //     }

  //     this.logger.error(`Failed to get expiring users: ${error.message}`, error.stack);
  //     throw new InternalServerErrorException('Failed to retrieve expiring users. Please try again.');
  //   }
  // }

  // Photo Upload Methods (Business Agnostic - works for all user types)
  /** Tells tablets the photo changed. Staff without a member profile aren't on tablets. */
  private photoVersion(
    user: { gymMemberProfile: { id: string } | null },
    photoVersion: string | null,
  ) {
    return user.gymMemberProfile
      ? { gymMemberProfile: { update: { photoVersion } } }
      : {};
  }

  /** Photo addresses stop working after 7 days, so every read gets a new one. */
  private async withFreshPhoto<
    T extends { id: string; tenantId: string | null; photoUrl: string | null },
  >(user: T): Promise<T> {
    if (!user.photoUrl || !user.tenantId) return user;
    try {
      const photoUrl = await this.storageService.getSignedPhotoUrl?.(
        `${user.tenantId}/${user.id}/profile.jpg`,
      );
      return photoUrl ? { ...user, photoUrl } : user;
    } catch {
      this.logger.warn(`Failed to refresh photo URL for user ${user.id}`);
      return user;
    }
  }

  async uploadUserPhoto(userId: string, file: Express.Multer.File) {
    try {
      // Validate user ID format
      if (!this.isValidUUID(userId)) {
        throw new BadRequestException('Invalid user ID format');
      }

      // Verify user exists
      const user = await this.prisma.user.findUnique({
        where: { id: userId, deletedAt: null },
        include: { gymMemberProfile: { select: { id: true } } },
      });

      if (!user) {
        throw new NotFoundException('User not found');
      }

      if (!file) {
        throw new BadRequestException('No file provided');
      }

      this.logger.log(`Processing photo upload for user ${userId}`, {
        originalName: file.originalname,
        size: file.size,
        mimeType: file.mimetype,
      });

      // Upload to storage (R2)
      const uploadResult = await this.storageService.uploadMemberPhoto(
        userId,
        user.tenantId!, // Use user's tenantId for organizing files
        file,
      );

      // Update user record with new photo URL
      const updatedUser = await this.prisma.user.update({
        where: { id: userId },
        data: {
          photoUrl: uploadResult.url,
          updatedAt: new Date(),
          ...this.photoVersion(user, Date.now().toString(36)),
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          photoUrl: true,
          updatedAt: true,
        },
      });

      this.logger.log(
        `Successfully uploaded photo for user ${userId} to ${uploadResult.url}`,
      );

      return {
        success: true,
        message: 'Photo uploaded successfully',
        photoUrl: uploadResult.url,
        user: updatedUser,
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      this.logger.error(`Failed to upload photo for user ${userId}:`, error);
      throw new InternalServerErrorException(
        `Failed to upload user photo: ${error.message}`,
      );
    }
  }

  async deleteUserPhoto(userId: string) {
    try {
      // Validate user ID format
      if (!this.isValidUUID(userId)) {
        throw new BadRequestException('Invalid user ID format');
      }

      // Verify user exists
      const user = await this.prisma.user.findUnique({
        where: { id: userId, deletedAt: null },
        include: { gymMemberProfile: { select: { id: true } } },
      });

      if (!user) {
        throw new NotFoundException('User not found');
      }

      if (!user.photoUrl) {
        return {
          success: true,
          message: 'No photo to delete',
        };
      }

      // Delete from storage (R2)
      try {
        // Extract the path from the photoUrl or construct it
        const photoPath = this.storageService.extractPhotoPath?.(user.photoUrl);
        if (photoPath) {
          await this.storageService.deleteMemberPhoto(photoPath);
        } else {
          // If we can't extract the path, try the standard path format
          const standardPath = `${user.tenantId}/${userId}/profile.jpg`;
          await this.storageService.deleteMemberPhoto(standardPath);
        }
      } catch (storageError) {
        this.logger.warn(
          `Failed to delete photo from storage for user ${userId}:`,
          storageError,
        );
        // Continue with database update even if storage deletion fails
      }

      // Remove photo URL from user record
      const updatedUser = await this.prisma.user.update({
        where: { id: userId },
        data: {
          photoUrl: null,
          updatedAt: new Date(),
          ...this.photoVersion(user, null),
        },
      });

      this.logger.log(`Deleted photo for user ${userId}`);

      return {
        success: true,
        message: 'Photo deleted successfully',
        user: updatedUser,
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      this.logger.error(`Failed to delete photo for user ${userId}:`, error);
      throw new Error(`Failed to delete user photo: ${error.message}`);
    }
  }

  // Helper methods
  private isValidUUID(uuid: string): boolean {
    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    return uuidRegex.test(uuid);
  }

  private isValidEmail(email: string): boolean {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }
}
