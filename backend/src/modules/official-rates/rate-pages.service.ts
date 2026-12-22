import { ConflictException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Prisma, type OfficialRatePage } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../../core/prisma/prisma.service';
import { OFFICIAL_BENEFITS } from '../pay/contribution-tables';
import { today } from './months';
import { BENEFIT, KEYS, nameOf, record, type Admin, type OfficialKey } from './official-rates.service';
import { pageAddress, PageProblem, PageReader } from './page-reader';
import { differences, inBoth } from './page-text';

/** The lists of circulars: a new rate shows there first. */
const FIRST_PAGES: Record<OfficialKey, string> = {
  sss: 'https://www.sss.gov.ph/sss-circulars/',
  philhealth: 'https://www.philhealth.gov.ph/circulars/{year}/archives.php',
  pagibig: 'https://www.pagibigfund.gov.ph/about_publication_circulars_memberservices.html',
};

const DAY = 24 * 60 * 60 * 1000;
export const EVERY = 7 * DAY;
/** After a failure that may pass by itself. A site that turns us away is not asked more often. */
export const RETRY = DAY;
/** Someone looked by hand: that is good for this long when we can't read the page. */
export const BY_HAND = 30 * DAY;
const SHOWN = 12;

const lines = (value: Prisma.JsonValue | null) => value as string[] | null;
const codeOf = (reading: string[]) => createHash('sha256').update(JSON.stringify(reading)).digest('hex');

/** Looks at the official pages and says when something changed. It never touches a rate. */
@Injectable()
export class RatePagesService {
  private readonly logger = new Logger(RatePagesService.name);
  /** Between the two readings of a page. */
  pauseMs = 3_000;

  constructor(
    private prisma: PrismaService,
    private reader: PageReader,
  ) {}

  /** Every page that is due. Never throws. Harmless to run often, or on two servers at once. */
  async checkDue(now = new Date()): Promise<void> {
    for (const key of KEYS) {
      try {
        const page = await this.page(key);
        const wait = page.problem === 'FAILED' ? RETRY : EVERY;
        if (page.triedAt && now.getTime() - page.triedAt.getTime() < wait) continue;
        await this.check(page, now);
      } catch (error) {
        this.logger.error(`Checking the ${key} page failed: ${String(error)}`);
      }
    }
  }

  /** "Check now". */
  async checkNow(key: OfficialKey, now = new Date()) {
    const page = await this.page(key);
    if (page.triedAt && now.getTime() - page.triedAt.getTime() < 60_000) {
      throw new HttpException('It was just checked. Wait a minute.', HttpStatus.TOO_MANY_REQUESTS);
    }
    await this.check(page, now);
    return this.view(key, now);
  }

  async setUrl(admin: Admin, key: OfficialKey, url: string) {
    pageAddress(url);
    const page = await this.page(key);
    if (page.url === url) return this.view(key);
    await this.prisma.$transaction([
      this.prisma.officialRatePage.update({
        where: { benefit: BENEFIT[key] },
        // Another page: nothing is known about it yet
        data: {
          url, triedAt: null, readAt: null, problem: null, problemText: null, changedAt: null,
          seenLines: Prisma.DbNull, lastLines: Prisma.DbNull, lookedAt: null, lookedByName: null,
        },
      }),
      record(this.prisma, admin.id, 'OFFICIAL_RATE_PAGE', { benefit: BENEFIT[key], before: page.url, after: url }),
    ]);
    return this.view(key);
  }

  /** A person looked: what is there now is no longer news. */
  async seen(admin: Admin, key: OfficialKey, reading: string | undefined, now = new Date()) {
    const page = await this.page(key);
    const last = lines(page.lastLines);
    if (this.isChanged(page) && reading !== codeOf(last!)) {
      throw new ConflictException('The page changed again. Look at it once more.');
    }
    const { count } = await this.prisma.officialRatePage.updateMany({
      where: { benefit: page.benefit, updatedAt: page.updatedAt },
      data: {
        ...(last && { seenLines: last }),
        changedAt: null,
        lookedAt: now,
        lookedByName: await nameOf(this.prisma, admin.id),
      },
    });
    if (!count) throw new ConflictException('The page was just checked. Look at it once more.');
    return this.view(key, now);
  }

  async view(key: OfficialKey, now = new Date()) {
    const page = await this.page(key);
    const changed = this.isChanged(page);
    const { added, removed } = changed
      ? differences(lines(page.seenLines)!, lines(page.lastLines)!)
      : { added: [], removed: [] };
    return {
      key,
      name: OFFICIAL_BENEFITS[key].name,
      url: page.url,
      /** With the year filled in, for the link. */
      link: pageAddress(page.url, Number(today(now).slice(0, 4))).href,
      triedAt: page.triedAt,
      readAt: page.readAt,
      problem: page.problem && { refused: page.problem === 'REFUSED', text: page.problemText },
      lookedAt: page.lookedAt,
      lookedBy: page.lookedByName,
      changedAt: changed ? page.changedAt : null,
      reading: page.lastLines ? codeOf(lines(page.lastLines)!) : null,
      added: added.slice(0, SHOWN),
      removed: removed.slice(0, SHOWN),
      more: Math.max(0, added.length - SHOWN) + Math.max(0, removed.length - SHOWN),
      /** Something a person has to do about it. */
      needsLook: changed ? ('CHANGED' as const) : this.needsHand(page, now) ? ('BY_HAND' as const) : null,
    };
  }

  private isChanged(page: OfficialRatePage) {
    const [seen, last] = [lines(page.seenLines), lines(page.lastLines)];
    return !!seen && !!last && JSON.stringify(seen) !== JSON.stringify(last);
  }

  private needsHand(page: OfficialRatePage, now: Date) {
    return !!page.problem && (!page.lookedAt || now.getTime() - page.lookedAt.getTime() > BY_HAND);
  }

  private async page(key: OfficialKey) {
    const benefit = BENEFIT[key];
    const there = await this.prisma.officialRatePage.findUnique({ where: { benefit } });
    if (there) return there;
    // Two at once make it once; an upsert would let the second one fail
    await this.prisma.officialRatePage.createMany({ data: { benefit, url: FIRST_PAGES[key] }, skipDuplicates: true });
    return this.prisma.officialRatePage.findUniqueOrThrow({ where: { benefit } });
  }

  private async check(page: OfficialRatePage, now: Date) {
    const mine = { benefit: page.benefit, url: page.url };
    // Taken by whoever changes the time first
    const { count } = await this.prisma.officialRatePage.updateMany({
      where: { ...mine, triedAt: page.triedAt },
      data: { triedAt: now },
    });
    if (!count) return;

    let last: string[];
    try {
      const link = pageAddress(page.url, Number(today(now).slice(0, 4))).href;
      const first = await this.reader.read(link);
      await new Promise((r) => setTimeout(r, this.pauseMs));
      // Read twice: what differs now changes on every load and says nothing
      last = inBoth(first, await this.reader.read(link));
    } catch (error) {
      if (!(error instanceof PageProblem)) this.logger.error(`Reading a page failed: ${String(error)}`);
      await this.prisma.officialRatePage.updateMany({
        where: mine,
        data: {
          problem: error instanceof PageProblem && error.refused ? 'REFUSED' : 'FAILED',
          problemText: error instanceof PageProblem ? error.message : 'It could not be opened',
        },
      });
      return;
    }
    // The first good reading is what later ones are compared with. If the address was changed meanwhile,
    // `mine` finds nothing and this reading is dropped.
    const changed = this.isChanged({ ...page, lastLines: last });
    await this.prisma.officialRatePage.updateMany({
      where: mine,
      data: {
        lastLines: last,
        readAt: now,
        problem: null,
        problemText: null,
        ...(page.seenLines === null && { seenLines: last }),
        changedAt: changed ? (page.changedAt ?? now) : null,
      },
    });
  }
}
