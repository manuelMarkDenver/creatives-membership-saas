import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  CreateHoursCorrectionsDto,
  HoursCorrectionItemDto,
} from './dto/hours.dto';
import {
  addedRef,
  CorrectionAction,
  CorrectionKind,
  EVENT_TYPE_KIND,
  eventRef,
  parseRef,
} from './hours-corrections';
import { HOURS_TIMEZONE, localDateOf, localDayStart } from './hours-report';
import { Caller, HoursService, visibleBranches } from './hours.service';
import { Role } from '@prisma/client';
import { addDays } from './presence-dashboard';
import { worksShifts } from './shift-days';
import { assertHoursOpen } from '../pay/pay-lock';

export interface CreatedCorrection {
  id: string;
  action: CorrectionAction;
  kind: CorrectionKind;
  /** The event it targets; for an ADD, the ref of the event it adds ("c:<id>"). */
  ref: string;
  oldAt: string | null;
  newAt: string | null;
  reason: string;
  createdAt: string;
}

/** A target as it stands now (original time with every earlier correction applied). */
interface TargetState {
  ref: string;
  kind: CorrectionKind;
  branchId: string;
  activityId: string | null;
  targetEventId: string | null;
  targetCorrectionId: string | null;
  at: Date;
  cancelled: boolean;
}

/** The row being corrected. `nextMorning`: the day after, for people whose shift can end then. */
type ShiftDay = { date: string; nextMorning: string | null };
const NOON_MS = 12 * 60 * 60 * 1000;

/**
 * Hours corrections (web only, OWNER / MANAGER of the caller's tenant; managers only in their branches).
 * Never changes an Event: every correction is a new EventCorrection row. See hours-corrections.ts.
 */
@Injectable()
export class HoursCorrectionsService {
  constructor(private prisma: PrismaService) {}

  async create(
    caller: Caller,
    dto: CreateHoursCorrectionsDto,
  ): Promise<CreatedCorrection[]> {
    const tenantId = caller.tenantId;
    if (!tenantId)
      throw new ForbiddenException('User must be associated with a tenant');
    try {
      localDayStart(dto.date);
    } catch {
      throw new BadRequestException(`Invalid date: ${dto.date}`);
    }
    const reason = (dto.reason ?? '').trim();
    if (!reason) throw new BadRequestException('A reason is required');

    const branchIds = new Set(
      (await visibleBranches(this.prisma, caller, tenantId)).map((b) => b.id),
    );
    const profile = await this.prisma.gymMemberProfile.findFirst({
      where: { userId: dto.memberId, tenantId },
      select: { userId: true, isStaff: true, tenant: { select: { placeType: true } } },
    });
    if (!profile) throw new NotFoundException('Person not found in this place');
    const days: ShiftDay = {
      date: dto.date,
      nextMorning: worksShifts(profile.tenant?.placeType, profile.isStaff) ? addDays(dto.date, 1) : null,
    };

    const targets = dto.items
      .filter((i) => i.target)
      .map((i) => i.target as string);
    if (new Set(targets).size !== targets.length) {
      throw new BadRequestException(
        'Each event can only be corrected once per save',
      );
    }

    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const assertStillOpen = await assertHoursOpen(tx, tenantId, dto.memberId, dto.date);
      if (dto.newDay) await this.assertNoTaps(tx, tenantId, dto);
      const created: CreatedCorrection[] = [];
      for (const [i, item] of dto.items.entries()) {
        // Explicit, increasing times: corrections apply in this order (one transaction has one now()).
        const createdAt = new Date(now.getTime() + i);
        const base = {
          tenantId,
          memberId: dto.memberId,
          date: dto.date,
          reason,
          createdById: caller.id,
          createdAt,
        };
        if (item.action === 'ADD') {
          const data = await this.addData(
            tx,
            tenantId,
            days,
            item,
            branchIds,
            now,
          );
          const row = await tx.eventCorrection.create({
            data: { ...base, ...data },
          });
          created.push(view(row, addedRef(row.id)));
          continue;
        }
        const target = await this.targetState(
          tx,
          tenantId,
          dto,
          item,
          branchIds,
          days,
        );
        let newAt: Date | null = null;
        if (item.action === 'CANCEL') {
          if (target.cancelled)
            throw new BadRequestException('That event is already cancelled');
        } else {
          newAt = this.checkTime(item.at, days, now);
          if (!target.cancelled && newAt.getTime() === target.at.getTime()) {
            throw new BadRequestException(
              'The new time is the same as the current one',
            );
          }
        }
        const row = await tx.eventCorrection.create({
          data: {
            ...base,
            action: item.action,
            kind: target.kind,
            branchId: target.branchId,
            targetEventId: target.targetEventId,
            targetCorrectionId: target.targetCorrectionId,
            activityId: target.activityId,
            oldAt: target.cancelled ? null : target.at,
            newAt,
          },
        });
        created.push(view(row, target.ref));
      }
      if (dto.newDay) await this.assertDayStandsAlone(tx, tenantId, dto);
      await assertStillOpen();
      return created;
    });
  }

  /** The day as it is now, in every branch: also those the caller doesn't see. */
  private async dayNow(tx: Tx, tenantId: string, dto: CreateHoursCorrectionsDto) {
    // It only reads, so a transaction does as well.
    const report = await new HoursService(tx as PrismaService).getHours(
      { id: '', role: Role.OWNER, tenantId },
      { from: dto.date, to: dto.date, memberId: dto.memberId },
    );
    return report.rows[0]?.taps ?? [];
  }

  private async assertNoTaps(tx: Tx, tenantId: string, dto: CreateHoursCorrectionsDto) {
    // Two people adding the same day at once: the second waits here and then sees the first one's.
    await tx.$queryRaw`SELECT 1 FROM "GymMemberProfile" WHERE "userId" = ${dto.memberId} FOR UPDATE`;
    if ((await this.dayNow(tx, tenantId, dto)).length > 0)
      throw new ConflictException(
        'They already have hours on that day. Open the day to change them.',
      );
  }

  /** The added taps are the whole day, in order. Else they closed or continued another shift. */
  private async assertDayStandsAlone(tx: Tx, tenantId: string, dto: CreateHoursCorrectionsDto) {
    const added = dto.items
      .filter((i) => i.action === 'ADD' && i.kind === 'TAP' && i.at)
      .map((i) => new Date(i.at as string).toISOString());
    const now = (await this.dayNow(tx, tenantId, dto)).map((t) => t.at);
    if (added.length === 0 || added.join() !== now.join())
      throw new BadRequestException(
        'These times run into the shift of the day before or after. Look at that day first: a tap out may be missing there.',
      );
  }

  /** A new time: valid, on the row's day (a shift may end the next morning), and not in the future. */
  private checkTime(at: string | undefined, days: ShiftDay, now: Date): Date {
    if (!at) throw new BadRequestException('A time is required');
    const when = new Date(at);
    if (Number.isNaN(when.getTime()))
      throw new BadRequestException('Invalid time');
    if (when.getTime() > now.getTime())
      throw new BadRequestException('The time can’t be in the future');
    const nextMorning =
      localDateOf(when) === days.nextMorning &&
      when.getTime() < localDayStart(days.nextMorning).getTime() + NOON_MS;
    if (localDateOf(when) !== days.date && !nextMorning) {
      throw new BadRequestException(
        `The time must be on ${days.date} (${HOURS_TIMEZONE}); a correction can't move an event to another day`,
      );
    }
    return when;
  }

  private async addData(
    tx: Tx,
    tenantId: string,
    days: ShiftDay,
    item: HoursCorrectionItemDto,
    branchIds: Set<string>,
    now: Date,
  ) {
    if (!item.kind)
      throw new BadRequestException('What to add is required (kind)');
    if (item.target) throw new BadRequestException('An ADD has no target');
    if (!item.branchId) throw new BadRequestException('A branch is required');
    if (!branchIds.has(item.branchId))
      throw new ForbiddenException('Access denied to requested branch');
    let activityId: string | null = null;
    if (item.kind !== 'TAP') {
      if (!item.activityId)
        throw new BadRequestException('An activity is required');
      const activity = await tx.activity.findFirst({
        where: { id: item.activityId, tenantId, kind: 'CUSTOM' },
        select: { id: true },
      });
      if (!activity)
        throw new BadRequestException('Activity is not in this place');
      activityId = activity.id;
    }
    return {
      action: 'ADD' as const,
      kind: item.kind,
      branchId: item.branchId,
      activityId,
      oldAt: null,
      newAt: this.checkTime(item.at, days, now),
    };
  }

  /** Finds the target in the caller's tenant and branches, for this person and day, as it stands now. */
  private async targetState(
    tx: Tx,
    tenantId: string,
    dto: CreateHoursCorrectionsDto,
    item: HoursCorrectionItemDto,
    branchIds: Set<string>,
    days: ShiftDay,
  ): Promise<TargetState> {
    const parsed = item.target ? parseRef(item.target) : null;
    if (!parsed)
      throw new BadRequestException(
        'A target ("e:<eventId>" or "c:<correctionId>") is required',
      );

    let state: TargetState;
    if ('eventId' in parsed) {
      const event = await tx.event.findFirst({
        where: { id: parsed.eventId, gym: { tenantId } },
        select: {
          id: true,
          type: true,
          gymId: true,
          memberId: true,
          createdAt: true,
          meta: true,
        },
      });
      if (!event) throw new NotFoundException('Event not found');
      const kind = EVENT_TYPE_KIND[event.type];
      if (!kind)
        throw new BadRequestException(
          'Only taps and activity starts / ends can be corrected',
        );
      const meta = (event.meta ?? {}) as Record<string, unknown>;
      state = {
        ref: eventRef(event.id),
        kind,
        branchId: event.gymId,
        activityId:
          kind !== 'TAP' && typeof meta.activityId === 'string'
            ? meta.activityId
            : null,
        targetEventId: event.id,
        targetCorrectionId: null,
        at: event.createdAt,
        cancelled: false,
      };
      this.checkTargetOwner(
        event.memberId,
        event.gymId,
        localDateOf(event.createdAt),
        dto,
        branchIds,
        days,
      );
    } else {
      const added = await tx.eventCorrection.findFirst({
        where: { id: parsed.correctionId, tenantId },
      });
      if (!added) throw new NotFoundException('Correction not found');
      if (added.action !== 'ADD' || !added.newAt) {
        throw new BadRequestException(
          'Only an added event can be corrected; a change or cancel can’t',
        );
      }
      state = {
        ref: addedRef(added.id),
        kind: added.kind,
        branchId: added.branchId,
        activityId: added.activityId,
        targetEventId: null,
        targetCorrectionId: added.id,
        at: added.newAt,
        cancelled: false,
      };
      this.checkTargetOwner(
        added.memberId,
        added.branchId,
        added.date,
        dto,
        branchIds,
        days,
      );
    }

    // Earlier corrections on it, oldest first: the latest one wins.
    const earlier = await tx.eventCorrection.findMany({
      where: state.targetEventId
        ? { tenantId, targetEventId: state.targetEventId }
        : { tenantId, targetCorrectionId: state.targetCorrectionId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { action: true, newAt: true },
    });
    for (const c of earlier) {
      if (c.action === 'CANCEL') state.cancelled = true;
      else if (c.action === 'CHANGE' && c.newAt) {
        state.cancelled = false;
        state.at = c.newAt;
      }
    }
    return state;
  }

  private checkTargetOwner(
    memberId: string | null,
    branchId: string,
    eventDate: string,
    dto: CreateHoursCorrectionsDto,
    branchIds: Set<string>,
    days: ShiftDay,
  ) {
    if (!branchIds.has(branchId))
      throw new ForbiddenException('Access denied to requested branch');
    if (memberId !== dto.memberId)
      throw new BadRequestException('That event belongs to someone else');
    if (eventDate !== days.date && eventDate !== days.nextMorning)
      throw new BadRequestException(`That event is not on ${dto.date}`);
  }
}

type Tx = Parameters<Parameters<PrismaService['$transaction']>[0]>[0];

function view(
  row: {
    id: string;
    action: CorrectionAction;
    kind: CorrectionKind;
    oldAt: Date | null;
    newAt: Date | null;
    reason: string;
    createdAt: Date;
  },
  ref: string,
): CreatedCorrection {
  return {
    id: row.id,
    action: row.action,
    kind: row.kind,
    ref,
    oldAt: row.oldAt ? row.oldAt.toISOString() : null,
    newAt: row.newAt ? row.newAt.toISOString() : null,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  };
}
