/** Stands in for the official websites: a real https server on this computer with its own certificate. */
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import type { IncomingMessage, ServerResponse } from 'http';
import { createServer } from 'https';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Reach } from '../src/modules/official-rates/page-reader';

export const HOST = 'www.official.test';
type Answer = (req: IncomingMessage, res: ServerResponse) => void;

export async function fakeOfficialSite() {
  const dir = mkdtempSync(join(tmpdir(), 'official-'));
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-keyout', key, '-out', cert,
    '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST},DNS:other.official.test`,
  ], { stdio: 'ignore' });
  const files = { key: readFileSync(key), cert: readFileSync(cert) };
  rmSync(dir, { recursive: true });

  const pages = new Map<string, Answer>();
  const asked: { url: string; headers: IncomingMessage['headers'] }[] = [];
  const server = createServer(files, (req, res) => {
    asked.push({ url: req.url ?? '', headers: req.headers });
    const page = pages.get(req.url ?? '');
    if (page) return page(req, res);
    res.writeHead(404).end();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  /** Every name leads to the stand-in, and only for it 127.0.0.1 is fine. */
  const reach: Reach = {
    resolve: async () => [{ address: '127.0.0.1', family: 4 }],
    isAllowed: (ip) => ip === '127.0.0.1',
    port: (server.address() as AddressInfo).port,
    ca: files.cert,
  };
  return {
    reach,
    asked,
    on: (path: string, answer: Answer) => pages.set(path, answer),
    html: (path: string, body: string | (() => string), status = 200) =>
      pages.set(path, (_req, res) => {
        res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }).end(typeof body === 'string' ? body : body());
      }),
    close: () => new Promise((ok) => (server.closeAllConnections(), server.close(ok))),
  };
}
export type FakeOfficialSite = Awaited<ReturnType<typeof fakeOfficialSite>>;
