import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { lookup } from 'dns/promises';
import * as https from 'https';
import { BlockList, isIP, type LookupFunction } from 'net';
import { createGunzip } from 'zlib';
import { isRobotCheck, linesOf } from './page-text';
import { PROGRAM, robotsAllow } from './robots';

/** Why a page could not be read, in words for the super admin. Refused: only a person can look. */
export class PageProblem extends Error {
  constructor(
    message: string,
    readonly refused = false,
  ) {
    super(message);
  }
}

/** There is no page at that address (404). */
export class PageGone extends PageProblem {
  constructor() {
    super('The page is gone (404)');
  }
}

const LIMITS = { ms: 20_000, bytes: 3 * 1024 * 1024, redirects: 3 };

/** Addresses that are not on the public internet: this server, its network, cloud metadata, reserved ranges. */
const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) NOT_PUBLIC.addSubnet(net, bits, 'ipv4');
// IPv6: only 2000::/3 is public at all. These parts of it are not, or carry an IPv4 address inside.
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  NOT_PUBLIC.addSubnet(net, bits, 'ipv6');
}
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return !NOT_PUBLIC.check(ip, 'ipv4');
  return kind === 6 && PUBLIC_V6.check(ip, 'ipv6') && !NOT_PUBLIC.check(ip, 'ipv6');
}

/** https, a normal host name, the normal port, no sign-in in it. What it leads to is checked when it is opened. */
export function pageAddress(text: string, year = new Date().getFullYear()): URL {
  let url: URL;
  try {
    url = new URL(text.trim().replaceAll('{year}', String(year)));
  } catch {
    throw new BadRequestException('That is not a web address');
  }
  if (url.protocol !== 'https:') throw new BadRequestException('The address must start with https://');
  if (url.username || url.password) throw new BadRequestException('The address must not have a sign-in in it');
  if (url.port) throw new BadRequestException('The address must not have a port number');
  const host = url.hostname.replace(/\.$/, '');
  if (isIP(host.replace(/^\[|\]$/g, '')) || !/\.[a-z][a-z0-9-]+$/i.test(host) || /\.(local|localhost|internal|lan|home|arpa)$/i.test(host)) {
    throw new BadRequestException('The address must be a public website');
  }
  return url;
}

/** For tests only: how to reach a stand-in on this computer. The app never passes any. */
export interface Reach {
  resolve?: (host: string) => Promise<{ address: string; family: number }[]>;
  isAllowed?: (ip: string) => boolean;
  port?: number;
  ca?: string | Buffer;
  limits?: Partial<typeof LIMITS>;
}

interface Answer {
  status: number;
  location?: string;
  type: string;
  body: Buffer;
}

/**
 * Opens an address a person typed, without letting it reach anything inside our own network: every
 * address the name leads to must be public, the connection goes to exactly the address that was checked
 * (a second lookup could answer something else), and every redirect is checked again from the start.
 */
async function fetchPage(text: string, reach: Reach): Promise<Answer> {
  const limits = { ...LIMITS, ...reach.limits };
  const until = Date.now() + limits.ms;
  let url: URL;
  try {
    url = pageAddress(text);
    for (let redirects = 0; ; redirects++) {
      const answer = await open(url, reach, limits.bytes, until);
      if ([301, 302, 303, 307, 308].includes(answer.status) && answer.location) {
        if (redirects >= limits.redirects) throw new PageProblem('It sends us from one address to another too often');
        url = pageAddress(new URL(answer.location, url).href);
        continue;
      }
      return answer;
    }
  } catch (error) {
    if (error instanceof PageProblem) throw error;
    if (error instanceof BadRequestException) throw new PageProblem(`${error.message}`);
    throw new PageProblem('It could not be opened');
  }
}

/** The text of a page as lines, to compare from week to week. */
export async function readPage(text: string, reach: Reach = {}): Promise<string[]> {
  return understand(await fetchPage(text, reach));
}

/** The page as it is, for a reader that needs its table. Asks the site's robots.txt first. */
export async function readHtml(text: string, reach: Reach = {}): Promise<string> {
  const url = pageAddress(text);
  const robots = await fetchPage(new URL('/robots.txt', url).href, reach);
  // No such file: nothing is forbidden
  if (![404, 410].includes(robots.status)) {
    assertAnswered(robots.status);
    if (!robotsAllow(robots.body.toString('utf8'), url.pathname)) throw new PageProblem('It asks programs to stay away', true);
  }
  const { status, type, body } = await fetchPage(text, reach);
  assertAnswered(status);
  if (!/text\/html|xhtml/i.test(type)) throw new PageProblem('It is not a page');
  const html = textFrom(body);
  if (isRobotCheck(html, linesOf(html))) throw new PageProblem('It only shows a robot check', true);
  return html;
}

/** Of Windows-1252, the marks a text is likely to have. Node's own decoder leaves them as control codes. */
const MARKS: Record<string, string> = { '\x85': '...', '\x91': "'", '\x92': "'", '\x93': '"', '\x94': '"', '\x96': '-', '\x97': '-' };

/** Older sites still write in Windows-1252, which is almost never right UTF-8 once it has an accent. */
export function textFrom(body: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return body.toString('latin1').replace(/[\x85\x91-\x94\x96\x97]/g, (c) => MARKS[c]);
  }
}

function assertAnswered(status: number) {
  if (status === 200) return;
  if ([401, 403, 405, 406, 429, 451, 503].includes(status)) {
    throw new PageProblem(`It turns programs away (${status})`, true);
  }
  throw status === 404 ? new PageGone() : new PageProblem(`The site has a problem (${status})`);
}

function understand({ status, type, body }: Answer): string[] {
  assertAnswered(status);
  if (/application\/pdf/i.test(type)) return [`File: ${createHash('sha256').update(body).digest('hex')}`];
  if (!/text\/(html|plain)|xhtml/i.test(type)) throw new PageProblem('It is not a page or a PDF');
  const html = body.toString('utf8');
  const lines = linesOf(html);
  if (isRobotCheck(html, lines)) throw new PageProblem('It only shows a robot check', true);
  if (lines.join('').length < 40) throw new PageProblem('It has no text to compare', true);
  return lines;
}

async function open(url: URL, reach: Reach, maxBytes: number, until: number): Promise<Answer> {
  const left = () => Math.max(1, until - Date.now());
  const resolve = reach.resolve ?? ((host: string) => lookup(host, { all: true }));
  const found = await withTimeout(resolve(url.hostname), left()).catch((e) => {
    throw e instanceof PageProblem ? e : new PageProblem('The website was not found');
  });
  const isAllowed = reach.isAllowed ?? isPublicAddress;
  if (found.length === 0) throw new PageProblem('The website was not found');
  if (!found.every((a) => isAllowed(a.address))) throw new PageProblem('It leads to an address that is not public');
  const [to] = found;
  // Answers both ways Node asks: for one address or for all
  const pinned = ((_host: string, options: { all?: boolean }, done: (...args: unknown[]) => void) =>
    options.all ? done(null, [to]) : done(null, to.address, to.family)) as unknown as LookupFunction;

  return new Promise<Answer>((ok, fail) => {
    const request = https.request(
      {
        host: url.hostname, port: reach.port ?? 443, path: url.pathname + url.search, method: 'GET',
        lookup: pinned, agent: false, ca: reach.ca, rejectUnauthorized: true,
        headers: { 'user-agent': `${PROGRAM}/1.0 (automated weekly check)`, accept: 'text/html,application/pdf', 'accept-encoding': 'gzip, identity' },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const base = { status, location: response.headers.location, type: response.headers['content-type'] ?? '' };
        if (status !== 200) {
          request.destroy();
          return finish(() => ok({ ...base, body: Buffer.alloc(0) }));
        }
        const encoding = response.headers['content-encoding'] ?? 'identity';
        if (!['identity', 'gzip', ''].includes(encoding)) return stop(new PageProblem('It is packed in a way we cannot read'));
        const chunks: Buffer[] = [];
        let size = 0;
        // Counted after unpacking, so a small file can't grow without end
        const stream = encoding === 'gzip' ? response.pipe(createGunzip()) : response;
        response.on('error', stop);
        stream.on('error', stop);
        stream.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) return stop(new PageProblem('It is too big'));
          chunks.push(chunk);
        });
        stream.on('end', () => finish(() => ok({ ...base, body: Buffer.concat(chunks) })));
        response.on('aborted', () => stop(new Error('aborted')));
      },
    );
    let over = false;
    const timer = setTimeout(() => stop(new PageProblem('It took too long')), left());
    const finish = (then: () => void) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      then();
    };
    const stop = (error: unknown) => {
      finish(() => fail(error instanceof PageProblem ? error : new PageProblem(inWords(error))));
      request.destroy();
    };
    request.on('error', stop);
    request.end();
  });
}

function inWords(error: unknown): string {
  const code = String((error as { code?: string })?.code ?? '');
  if (/CERT|SELF_SIGNED|UNABLE_TO|ALTNAME/.test(code)) return 'Its security certificate is not right';
  return 'It could not be opened';
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new PageProblem('It took too long')), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** A class, so tests can put a stand-in in its place. */
@Injectable()
export class PageReader {
  read(url: string): Promise<string[]> {
    return readPage(url);
  }

  html(url: string): Promise<string> {
    return readHtml(url);
  }
}
