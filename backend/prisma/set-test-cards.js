/**
 * Our own test cards at each of our demo places (model TestCard). Never for customers.
 *
 *   node prisma/set-test-cards.js [--check]        local database (DIRECT_URL in backend/.env)
 *   node prisma/set-test-cards.js --live [--check] the DIRECT_URL given in the environment
 *
 * Who gets which card is in .secrets/test-cards.json (not in git: real names and card numbers):
 *   [{ "place": "Name", "cards": [{ "uid": "...", "person": "First Last" }, { "uid": "...", "type": "SUPER_ADMIN" }, { "uid": "..." }] }]
 * A card without a person is a spare. Run it again after the demo gym was rebuilt.
 * It stops when a place or person is not found exactly once, or when the place already owns the card itself.
 */
const fs = require('fs');
const path = require('path');
const live = process.argv.includes('--live');
const check = process.argv.includes('--check');
if (!live) require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { PrismaClient } = require('@prisma/client');

const url = process.env.DIRECT_URL || '';
const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
if (!url || isLocal === live) throw new Error('DIRECT_URL is not the database you asked for (--live or not)');

const file = process.env.TEST_CARDS || path.join(__dirname, '../../.secrets/test-cards.json');
const TYPES = ['MONTHLY', 'DAILY', 'SUPER_ADMIN'];
const nameOf = (u) => `${u.firstName} ${u.lastName}`.replace(/\s+/g, ' ').trim();
const stop = (m) => {
  throw new Error(`STOPPED, nothing changed: ${m}`);
};

async function main(prisma) {
  const places = JSON.parse(fs.readFileSync(file, 'utf8'));
  await prisma.$transaction(
    async (tx) => {
      for (const { place, cards } of places) {
        const tenants = await tx.tenant.findMany({ where: { name: place }, include: { branches: { select: { id: true } } } });
        if (tenants.length !== 1) stop(`${place}: found ${tenants.length} places`);
        const [tenant] = tenants;
        const branchIds = tenant.branches.map((b) => b.id);
        const people = await tx.user.findMany({
          where: { role: 'CLIENT', deletedAt: null, gymMemberProfile: { tenantId: tenant.id, deletedAt: null } },
          select: { id: true, firstName: true, lastName: true },
        });
        if (new Set(cards.map((c) => c.uid)).size !== cards.length) stop(`${place}: a card is listed twice`);
        const rows = [];
        for (const c of cards) {
          const type = c.type ?? 'MONTHLY';
          if (!/^\d{10}$/.test(c.uid) || !TYPES.includes(type) || (type !== 'MONTHLY' && c.person)) stop(`${place}: bad card ${c.uid}`);
          const found = c.person ? people.filter((p) => nameOf(p) === c.person) : [];
          if (c.person && found.length !== 1) stop(`${place}: found ${found.length} people named ${c.person}`);
          const own =
            (await tx.card.findFirst({ where: { uid: c.uid, gymId: { in: branchIds } } })) ??
            (await tx.inventoryCard.findFirst({ where: { uid: c.uid, allocatedGymId: { in: branchIds } } }));
          if (own) stop(`${place} already has card ${c.uid} of its own`);
          rows.push({ tenantId: tenant.id, uid: c.uid, type, memberId: found[0]?.id ?? null });
        }
        if (!check) {
          await tx.testCard.deleteMany({ where: { tenantId: tenant.id, uid: { notIn: rows.map((r) => r.uid) } } });
          for (const r of rows) {
            await tx.testCard.upsert({ where: { tenantId_uid: { tenantId: r.tenantId, uid: r.uid } }, create: r, update: { type: r.type, memberId: r.memberId } });
          }
        }
        console.log(`${check ? 'Would set' : 'Set'} ${rows.length} test cards at ${place} (${rows.filter((r) => r.memberId).length} with a person)`);
      }
    },
    { timeout: 60_000 },
  );
}

const prisma = new PrismaClient({ datasourceUrl: url });
main(prisma)
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
