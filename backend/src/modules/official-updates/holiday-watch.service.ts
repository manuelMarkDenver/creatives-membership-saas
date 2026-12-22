import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { HolidayWatch } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { today } from '../official-rates/months';
import { nameOf, record, type Admin } from '../official-rates/official-rates.service';
import { WeeklyLook } from '../official-rates/official-rates.upkeep';
import { PageGone, PageProblem, PageReader } from '../official-rates/page-reader';
import { BY_HAND, EVERY, RETRY } from '../official-rates/rate-pages.service';
import { PHILIPPINE_HOLIDAYS } from '../work-days/philippine-holidays';
import { listAddress, readProclamations, type Proclamation } from './proclamations';

const ID = 'lawphil';
/** More than this in one week is a broken page, not news. */
const MAX_NEW = 30;

/** Nationwide ones that were on the list on 2026-12-22 and are used, or are about 2025. Not news. */
const KNOWN = new Set([
  '2025-839', '2025-878', '2025-911',
  ...PHILIPPINE_HOLIDAYS.map((h) => /proc_(\d+)_(\d{4})\.html$/.exec(h.source)).flatMap((m) => (m ? [`${m[2]}-${m[1]}`] : [])),
]);

/**
 * Looks every week at the public list of proclamations for new ones about holidays. It only tells: it has no
 * way to a list of holidays, a date or a rate.
 */
@Injectable()
export class HolidayWatchService {
  private readonly logger = new Logger(HolidayWatchService.name);
  /** Between the pages of one site. */
  pauseMs = 3_000;

  constructor(
    private prisma: PrismaService,
    private reader: PageReader,
  ) {}

  /** Never throws. Harmless to run often, or on two servers at once. */
  async checkDue(now = new Date()): Promise<void> {
    try {
      const watch = await this.watch();
      const wait = watch.problem === 'FAILED' ? RETRY : EVERY;
      if (watch.triedAt && now.getTime() - watch.triedAt.getTime() < wait) return;
      // Taken by whoever changes the time first
      const { count } = await this.prisma.holidayWatch.updateMany({ where: { id: ID, triedAt: watch.triedAt }, data: { triedAt: now } });
      if (count) await this.check(now);
    } catch (error) {
      this.logger.error(`Checking the proclamations failed: ${String(error)}`);
    }
  }

  async view(now = new Date()) {
    const [watch, news] = await Promise.all([
      this.watch(),
      this.prisma.holidayProclamation.findMany({ where: { lookedAt: null }, orderBy: [{ signedOn: 'desc' }, { id: 'desc' }] }),
    ]);
    const isLooked = !!watch.lookedAt && now.getTime() - watch.lookedAt.getTime() <= BY_HAND;
    return {
      link: listAddress(Number(today(now).slice(0, 4))),
      triedAt: watch.triedAt,
      readAt: watch.readAt,
      newestOn: watch.newestOn,
      localCount: watch.localCount,
      problem: watch.problem && !isLooked ? watch.problemText : null,
      news: news.map(({ id, title, signedOn, link }) => ({ id, title, signedOn, link })),
    };
  }

  /** A person looked at this one. If it changes a day, they change the list themselves. */
  async looked(admin: Admin, id: string, now = new Date()) {
    const lookedByName = await nameOf(this.prisma, admin.id);
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.holidayProclamation.updateMany({ where: { id, lookedAt: null }, data: { lookedAt: now, lookedByName } });
      if (!count) throw new NotFoundException('Someone looked at this already');
      await record(tx, admin.id, 'HOLIDAY_PROCLAMATION_LOOKED', { proclamation: id });
      return { saved: true };
    });
  }

  /** We can't read the list, and a person looked at it instead. */
  async lookedByHand(admin: Admin, now = new Date()) {
    const lookedByName = await nameOf(this.prisma, admin.id);
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.holidayWatch.updateMany({ where: { id: ID, problem: { not: null } }, data: { lookedAt: now, lookedByName } });
      if (!count) throw new BadRequestException('The list was read by itself. Load the page again.');
      await record(tx, admin.id, 'HOLIDAY_LIST_LOOKED', {});
      return { saved: true };
    });
  }

  private async watch(): Promise<HolidayWatch> {
    const there = await this.prisma.holidayWatch.findUnique({ where: { id: ID } });
    if (there) return there;
    await this.prisma.holidayWatch.createMany({ data: { id: ID }, skipDuplicates: true });
    return this.prisma.holidayWatch.findUniqueOrThrow({ where: { id: ID } });
  }

  private async check(now: Date) {
    let all: Proclamation[];
    try {
      all = await this.read(now);
    } catch (error) {
      const known = error instanceof PageProblem ? error : null;
      if (!known) this.logger.error(`Reading the proclamations failed: ${String(error)}`);
      await this.prisma.holidayWatch.update({
        where: { id: ID },
        data: { problem: known?.refused ? 'REFUSED' : 'FAILED', problemText: known?.message ?? 'It could not be read' },
      });
      return;
    }
    const news = all.filter((p) => p.about === 'COUNTRY' && !KNOWN.has(p.id));
    await this.prisma.$transaction([
      this.prisma.holidayProclamation.createMany({
        // Those from earlier weeks stay as they are, looked at or not
        skipDuplicates: true,
        data: news.map(({ id, title, signedOn, link }) => ({ id, title, signedOn, link, foundAt: now })),
      }),
      this.prisma.holidayWatch.update({
        where: { id: ID },
        data: {
          readAt: now, problem: null, problemText: null, localCount: all.filter((p) => p.about === 'LOCAL').length,
          newestOn: all.map((p) => p.signedOn).sort().at(-1),
        },
      }),
    ]);
  }

  /** This year's list and last year's. An answer that isn't the list is a problem, never "nothing new". */
  private async read(now: Date): Promise<Proclamation[]> {
    const [year, month] = today(now).split('-').map(Number);
    const before = this.rows(await this.reader.html(listAddress(year - 1)), year - 1);
    await new Promise((r) => setTimeout(r, this.pauseMs));
    let current: Proclamation[] = [];
    try {
      current = this.rows(await this.reader.html(listAddress(year)), year);
    } catch (error) {
      // A new year's list starts with its first proclamation
      if (!(error instanceof PageGone && month <= 2)) throw error;
    }
    const all = [...current, ...before];
    if (all.filter((p) => p.about === 'COUNTRY' && !KNOWN.has(p.id)).length > MAX_NEW) throw new PageProblem(CHANGED);
    return all;
  }

  private rows(html: string, year: number) {
    const { found, unread } = readProclamations(html, year);
    if (!found.length || unread > found.length / 10) throw new PageProblem(CHANGED);
    return found;
  }
}

const CHANGED = 'The list looks different than before';

@Injectable()
export class HolidayWatchUpkeep extends WeeklyLook {
  constructor(private watch: HolidayWatchService) {
    super();
  }

  protected look() {
    return this.watch.checkDue();
  }
}
