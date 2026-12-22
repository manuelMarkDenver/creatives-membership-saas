import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Caller } from '../access/hours.service';
import { nameOf } from '../official-rates/official-rates.service';
import { todayInManila } from '../pay/pay-hours';
import { hashKioskPinAsync } from '../sync/kiosk-pin';
import { assertWholePlace, isStillHere, personFor, personName, reachOf } from '../work-days/reach';
import { CODE_HOURS, codeKey, makeLink, makeOneTimeCode, plainOneTimeCode } from './leave-page-security';
import type { LeavePageSettingsDto } from './leave-requests.dto';
import { LeaveRequestsService } from './leave-requests.service';

/** A place's leave page, and who may use it. */
@Injectable()
export class LeaveAccessService {
  constructor(
    private prisma: PrismaService,
    private requests: LeaveRequestsService,
  ) {}

  async settings(caller: Caller, tenantId: string) {
    const [reach, page, tenant, waiting] = await Promise.all([
      reachOf(this.prisma, caller, tenantId),
      this.prisma.leavePage.findUnique({ where: { tenantId } }),
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
      this.requests.waiting(caller, tenantId),
    ]);
    return {
      canChange: reach.all,
      placeName: tenant?.name ?? '',
      isOn: !!page?.isOn,
      link: page?.isOn ? page.token : null,
      sendEmail: page?.sendEmail ?? true,
      waiting,
    };
  }

  async change(caller: Caller, tenantId: string, { isOn, sendEmail }: LeavePageSettingsDto) {
    assertWholePlace(await reachOf(this.prisma, caller, tenantId));
    await this.prisma.leavePage.upsert({
      where: { tenantId },
      create: { tenantId, token: makeLink(), isOn, sendEmail },
      update: { isOn, sendEmail, ...(isOn === false && { round: { increment: 1 } }) },
    });
    return this.settings(caller, tenantId);
  }

  /** The old link and every printed copy of it stop working, and whoever is signed in has to start again. */
  async renewLink(caller: Caller, tenantId: string) {
    assertWholePlace(await reachOf(this.prisma, caller, tenantId));
    const { count } = await this.prisma.leavePage.updateMany({ where: { tenantId }, data: { token: makeLink(), round: { increment: 1 } } });
    if (!count) throw new BadRequestException('Switch on the leave page first');
    await this.record(caller, tenantId, 'LEAVE_LINK_RENEWED');
    return this.settings(caller, tenantId);
  }

  async person(caller: Caller, tenantId: string, memberId: string) {
    const person = await personFor(this.prisma, tenantId, await reachOf(this.prisma, caller, tenantId), memberId);
    const [page, profile, access] = await Promise.all([
      this.prisma.leavePage.findUnique({ where: { tenantId }, select: { isOn: true } }),
      this.prisma.gymMemberProfile.findUnique({ where: { userId: memberId }, select: { externalMemberId: true } }),
      this.prisma.leaveAccess.findFirst({
        where: { memberId, tenantId },
        select: { pinHash: true, codeExpiresAt: true, givenAt: true, givenByName: true },
      }),
    ]);
    const isWaiting = !!access?.codeExpiresAt && access.codeExpiresAt > new Date();
    return {
      isOn: !!page?.isOn,
      isHere: isStillHere(person, todayInManila()),
      flexible: person.flexibleHours,
      employeeCode: profile?.externalMemberId || null,
      state: !access ? 'NONE' : access.pinHash ? 'PIN' : isWaiting ? 'CODE' : 'CODE_OVER',
      codeExpiresAt: isWaiting ? access.codeExpiresAt!.toISOString() : null,
      given: access && { by: access.givenByName, at: access.givenAt.toISOString() },
    } as const;
  }

  /** Shown once: only its hash is kept. A PIN they had stops working, and so does whatever page is signed in with it. */
  async giveCode(caller: Caller, tenantId: string, memberId: string) {
    const { isOn, isHere, flexible, employeeCode } = await this.person(caller, tenantId, memberId);
    if (!isOn) throw new BadRequestException('Switch on the leave page first, in Schedules and leave');
    if (!isHere) throw new BadRequestException('They do not work here any more');
    if (flexible) throw new BadRequestException('They have flexible hours, so no day counts as leave');
    if (!employeeCode) throw new BadRequestException('Give them an employee code first');
    const oneTimeCode = makeOneTimeCode();
    const codeExpiresAt = new Date(Date.now() + CODE_HOURS * 60 * 60 * 1000);
    const data = {
      tenantId, codeExpiresAt, pinHash: null, session: randomUUID(), givenAt: new Date(), givenById: caller.id,
      codeHash: await hashKioskPinAsync(plainOneTimeCode(oneTimeCode)), givenByName: await nameOf(this.prisma, caller.id),
    };
    await this.prisma.$transaction([
      this.prisma.leaveAccess.upsert({ where: { memberId }, create: { memberId, ...data }, update: data }),
      this.prisma.leaveSignInTry.deleteMany({ where: { tenantId, codeKey: codeKey(tenantId, employeeCode) } }),
    ]);
    await this.record(caller, tenantId, 'LEAVE_ACCESS_GIVEN', { memberId });
    return { oneTimeCode, employeeCode, expiresAt: codeExpiresAt.toISOString(), hours: CODE_HOURS };
  }

  async removeAccess(caller: Caller, tenantId: string, memberId: string) {
    const person = await personFor(this.prisma, tenantId, await reachOf(this.prisma, caller, tenantId), memberId);
    const { count } = await this.prisma.leaveAccess.deleteMany({ where: { memberId, tenantId } });
    if (!count) throw new BadRequestException(`${personName(person)} has no access`);
    await this.record(caller, tenantId, 'LEAVE_ACCESS_REMOVED', { memberId });
    return { removed: true };
  }

  /** Who did it, never a code, PIN or link. */
  private record(caller: Caller, tenantId: string, type: string, meta?: Prisma.InputJsonObject) {
    return this.prisma.authEvent.create({ data: { type, tenantId, userId: caller.id, meta } });
  }
}
