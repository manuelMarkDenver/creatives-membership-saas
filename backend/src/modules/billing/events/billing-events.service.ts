import { Injectable, Logger } from '@nestjs/common';
import { BillingEvent, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { daysBetween, fromDbDate, isTrial, manilaDay } from '../billing-rules';
import { termsOf } from '../billing-records';
import {
  BillingEventType,
  EventInvoice,
  EventPayload,
  eventPayload,
  noticeFor,
} from './event-payload';

type Tx = Prisma.TransactionClient;

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
/** Waits before each new try. After the last one the event is given up (DEAD). */
const RETRY_AFTER_MIN = [1, 5, 15, 60, 180, 360, 720, 1440];
/** While an event is being sent, nobody else picks it up. */
const LEASE_MS = 2 * MINUTE;
const TIMEOUT_MS = 10 * 1000;
const KEEP_DAYS = 90;
/** Manila time. Nobody wants "your plan is ending" at midnight. */
const FIRST_HOUR = 8;

const eventsUrl = () => process.env.BILLING_EVENTS_URL?.trim() || null;

/**
 * Billing events for the email tool: written in the same transaction as the change, sent afterwards
 * and tried again until they arrive. Off, and nothing is written, while BILLING_EVENTS_URL is unset.
 * Nothing here can stop or slow down a billing change.
 */
@Injectable()
export class BillingEventsService {
  private readonly logger = new Logger(BillingEventsService.name);
  private sending: Promise<void> | null = null;

  constructor(private prisma: PrismaService) {}

  get enabled() {
    return eventsUrl() !== null;
  }

  /** An invoice was made, paid or cancelled. Call it inside the transaction that did it. */
  async invoiceChanged(
    tx: Tx,
    what: 'created' | 'paid' | 'cancelled',
    invoice: EventInvoice & { tenantId: string },
    now: Date,
  ): Promise<void> {
    if (!this.enabled) return;
    // A failed statement would spoil the caller's transaction. The savepoint keeps that in here.
    await tx.$executeRaw`SAVEPOINT billing_event`;
    try {
      await this.write(tx, {
        tenantId: invoice.tenantId,
        type: `tap1k.invoice.${what}`,
        dedupeKey: `invoice.${what}:${invoice.id}`,
        invoice,
        now,
      });
      await tx.$executeRaw`RELEASE SAVEPOINT billing_event`;
    } catch (error) {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT billing_event`;
      this.logger.error(
        `No ${what} event for invoice ${invoice.id}: ${String(error)}`,
      );
    }
  }

  /** Sends what is waiting, without making the caller wait. For right after a change. */
  kick(): void {
    if (!this.enabled) return;
    setImmediate(() => {
      // A run that is about to end may have missed the newest event: wait for it, then look again.
      void (this.sending ?? Promise.resolve()).then(() => this.deliver());
    });
  }

  /**
   * Writes the notices about periods that end. Safe to run any number of times a day: each notice
   * is made once per period.
   */
  async writeNotices(now = new Date()): Promise<number> {
    if (!this.enabled) return 0;
    const manilaHour = (now.getUTCHours() + 8) % 24;
    if (manilaHour < FIRST_HOUR) return 0;
    const today = manilaDay(now);
    const billings = await this.prisma.tenantBilling.findMany({
      where: {
        complimentary: false,
        tenant: { isDemo: false },
        periodEnd: {
          gte: new Date(now.getTime() - 9 * DAY),
          lte: new Date(now.getTime() + 9 * DAY),
        },
      },
      include: { invoices: { where: { status: 'PENDING' }, take: 1 } },
    });
    let written = 0;
    for (const { tenantId, periodEnd, invoices } of billings) {
      const end = fromDbDate(periodEnd);
      const notice = noticeFor(daysBetween(today, end));
      if (!notice) continue;
      try {
        written += await this.write(this.prisma, {
          tenantId,
          type: notice.type,
          dedupeKey: `period.${notice.stage}:${tenantId}:${end}`,
          invoice: invoices[0] ?? null,
          now,
        });
      } catch (error) {
        this.logger.error(
          `No ${notice.type} event for tenant ${tenantId}: ${String(error)}`,
        );
      }
    }
    return written;
  }

  /** Sends every event that is due. Only one run at a time in this process. */
  deliver(now?: Date): Promise<void> {
    this.sending ??= this.deliverDue(now)
      .catch((error) =>
        this.logger.error(`Sending events failed: ${String(error)}`),
      )
      .finally(() => (this.sending = null));
    return this.sending;
  }

  private async write(
    db: Tx,
    event: {
      tenantId: string;
      type: BillingEventType;
      dedupeKey: string;
      invoice: EventInvoice | null;
      now: Date;
    },
  ): Promise<number> {
    const { tenantId, type, dedupeKey, invoice, now } = event;
    const billing = await db.tenantBilling.findUnique({
      where: { tenantId },
      include: {
        tenant: {
          select: {
            id: true,
            name: true,
            isDemo: true,
            users: {
              where: { role: 'OWNER', deletedAt: null, email: { not: null } },
              orderBy: { createdAt: 'asc' },
              take: 1,
              select: { email: true, firstName: true, lastName: true },
            },
          },
        },
      },
    });
    if (!billing || billing.complimentary || billing.tenant.isDemo) return 0;
    const owner = billing.tenant.users[0];
    if (!owner?.email) {
      this.logger.warn(`Tenant ${tenantId} has no owner to email (${type})`);
      return 0;
    }
    const settings = await db.systemSettings.findUnique({
      where: { id: 'system' },
      select: { billingHowToPay: true },
    });
    const terms = termsOf(billing);
    const id = randomUUID();
    const payload = eventPayload({
      id,
      type,
      occurredAt: now,
      place: billing.tenant,
      owner: { ...owner, email: owner.email },
      facts: {
        periodEnd: terms.periodEnd,
        daysLeft: daysBetween(manilaDay(now), terms.periodEnd),
        onTrial: isTrial(terms),
        howToPay: settings?.billingHowToPay ?? '',
        invoice,
      },
    });
    const { count } = await db.billingEvent.createMany({
      data: [{ id, type, tenantId, dedupeKey, payload, nextAttemptAt: now }],
      skipDuplicates: true,
    });
    return count;
  }

  private async deliverDue(fixedNow?: Date): Promise<void> {
    const url = eventsUrl();
    if (!url) return;
    const clock = () => fixedNow ?? new Date();
    for (;;) {
      const due = await this.prisma.billingEvent.findMany({
        where: { status: 'PENDING', nextAttemptAt: { lte: clock() } },
        orderBy: { createdAt: 'asc' },
        take: 20,
      });
      if (!due.length) break;
      for (const event of due) await this.send(url, event, clock());
    }
    // They hold names and emails: not kept for longer than they are of use.
    await this.prisma.billingEvent.deleteMany({
      where: {
        status: { not: 'PENDING' },
        createdAt: { lt: new Date(clock().getTime() - KEEP_DAYS * DAY) },
      },
    });
  }

  private async send(url: string, event: BillingEvent, now: Date) {
    // Another server may be sending it too: only one gets the claim.
    const claim = await this.prisma.billingEvent.updateMany({
      where: {
        id: event.id,
        status: 'PENDING',
        nextAttemptAt: event.nextAttemptAt,
      },
      data: {
        nextAttemptAt: new Date(now.getTime() + LEASE_MS),
        attempts: { increment: 1 },
      },
    });
    if (!claim.count) return;

    const save = (data: Prisma.BillingEventUpdateInput) =>
      this.prisma.billingEvent.update({ where: { id: event.id }, data });
    if (!(await this.stillTrue(event, now))) {
      await save({ status: 'SKIPPED' });
      return;
    }

    let problem: string;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Tap1k-Event-Id': event.id,
        },
        body: JSON.stringify(event.payload),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'manual',
      });
      await response.body?.cancel();
      if (response.ok) {
        await save({ status: 'SENT', sentAt: now, lastError: null });
        return;
      }
      problem = `Answered ${response.status}`;
    } catch (error) {
      // Not the whole error: it may name the address, which is a secret.
      problem = error instanceof Error ? error.name : 'Failed';
    }
    const wait = RETRY_AFTER_MIN[event.attempts];
    if (wait === undefined) {
      this.logger.error(`Gave up on ${event.type} ${event.id}: ${problem}`);
      await save({ status: 'DEAD', lastError: problem });
    } else {
      await save({
        lastError: problem,
        nextAttemptAt: new Date(now.getTime() + wait * MINUTE),
      });
    }
  }

  /** An event can wait hours for another try. Don't ask for money that was paid in the meantime. */
  private async stillTrue(event: BillingEvent, now: Date): Promise<boolean> {
    const { raw } = event.payload as unknown as EventPayload;
    if (event.type === 'tap1k.invoice.created') {
      const invoice = await this.prisma.tenantInvoice.findUnique({
        where: { id: raw.invoiceId },
        select: { status: true },
      });
      return invoice?.status === 'PENDING';
    }
    if (event.type.startsWith('tap1k.invoice.')) return true;
    const billing = await this.prisma.tenantBilling.findUnique({
      where: { tenantId: event.tenantId },
    });
    if (!billing || billing.complimentary) return false;
    const daysLeft = daysBetween(manilaDay(now), fromDbDate(billing.periodEnd));
    return noticeFor(daysLeft)?.type === event.type;
  }
}
