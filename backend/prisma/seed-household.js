/**
 * A household trial: one place set up the way a real customer would be, but with
 * household members instead of paying members. Creates it ONCE; if it already exists it only adds
 * any new card numbers given on the command line (to the place's card stock), and never deletes.
 *
 *   node prisma/seed-household.js                         local database
 *   node prisma/seed-household.js --production            the live (Neon) database
 *   node prisma/seed-household.js --cards 0004392878,...  also add these cards to the stock
 *
 * Contents: the place and branch named in household.json, the owner login, a free
 * one-year "Family pass" for each person, a terminal with a pairing code for
 * the home tablet, and (optionally) the real cards as AVAILABLE stock.
 *
 * Every run also brings the place in line with household.json, matching people by nickname:
 *   - names are updated if they changed
 *   - people[].cardUid is assigned to that person (the same writes as Assign card on the tablet)
 *   - adminCardUid becomes the place's admin card (opens the staff screens, never lets anyone in)
 *   - spareCards are added to the stock as AVAILABLE
 *
 * The owner password and tablet PIN are kept in .secrets/household-login[-live].json (git-ignored).
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');

const DAY = 24 * 60 * 60 * 1000;
const PRODUCTION = process.argv.includes('--production');
const API_URL = PRODUCTION
  ? 'https://gymbosslab-api.onrender.com/api/v1'
  : process.env.SCENARIO_API_URL || 'http://localhost:5000/api/v1';
const cardsArg = (() => {
  const i = process.argv.indexOf('--cards');
  return i === -1 ? [] : String(process.argv[i + 1] || '').split(',').map((s) => s.trim()).filter(Boolean);
})();
for (const uid of cardsArg) {
  if (!/^\d{6,20}$/.test(uid)) {
    console.error(`"${uid}" doesn't look like a card number (digits only). Nothing done.`);
    process.exit(1);
  }
}

const host = (() => {
  try {
    return new URL(process.env.DIRECT_URL || '').hostname;
  } catch {
    return '';
  }
})();
const isLocal = ['localhost', '127.0.0.1', '::1', 'postgres'].includes(host);
if (!isLocal && !PRODUCTION) {
  console.error(`Refusing: DIRECT_URL points at "${host}". Use --production for the live database.`);
  process.exit(1);
}
if (isLocal && PRODUCTION) {
  console.error('--production given but DIRECT_URL is local. Nothing done.');
  process.exit(1);
}


const secretsDir = path.resolve(__dirname, '../../.secrets');
// The people are private, so they live in .secrets/household.json (git-ignored), never in this public repo:
// { placeName, slug, branchName, owner: { firstName, lastName, email }, people: [{ firstName, lastName, nickname }] }
const dataFile = path.join(secretsDir, 'household.json');
if (!fs.existsSync(dataFile)) {
  console.error(`Missing ${dataFile}. Nothing done.`);
  process.exit(1);
}
const HOUSEHOLD = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
const { slug: SLUG, owner: OWNER, people: FAMILY } = HOUSEHOLD;
const prisma = new PrismaClient();
const loginFile = path.join(secretsDir, `household-login${PRODUCTION ? '-live' : ''}.json`);
const PAIR_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const dateOnly = (offsetDays) => {
  const d = new Date(Date.now() + offsetDays * DAY);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};
function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  return `pbkdf2-sha256$100000$${salt.toString('base64')}$${crypto.pbkdf2Sync(pin, salt, 100000, 32, 'sha256').toString('base64')}`;
}

async function addCards(branchId) {
  let added = 0;
  for (const uid of cardsArg) {
    const existing = await prisma.inventoryCard.findUnique({ where: { uid } });
    if (existing) {
      console.log(`   card ${uid}: already in stock${existing.allocatedGymId === branchId ? ' here' : ' at ANOTHER place, skipped'}`);
      continue;
    }
    await prisma.inventoryCard.create({ data: { uid, allocatedGymId: branchId, status: 'AVAILABLE' } });
    added += 1;
  }
  if (cardsArg.length) console.log(`   ${added} card(s) added to the stock`);
}

// Puts a card in this branch's stock (if it isn't there yet) and returns false if it belongs elsewhere.
async function stock(tx, uid, branchId) {
  const inv = await tx.inventoryCard.findUnique({ where: { uid } });
  if (inv && inv.allocatedGymId !== branchId) {
    console.log(`   card ${uid}: in ANOTHER place's stock, skipped`);
    return null;
  }
  return inv || tx.inventoryCard.create({ data: { uid, allocatedGymId: branchId, status: 'AVAILABLE' } });
}

async function syncWithFile(tenantId, branchId) {
  const profiles = await prisma.gymMemberProfile.findMany({ where: { tenantId }, include: { user: true } });
  const byNickname = new Map(profiles.map((p) => [p.profileMetadata?.nickname, p]));
  for (const person of FAMILY) {
    const profile = byNickname.get(person.nickname);
    if (!profile) {
      console.log(`   ${person.nickname}: not found here, skipped (this script doesn't add people later; use the web)`);
      continue;
    }
    if (profile.user.firstName !== person.firstName || profile.user.lastName !== person.lastName) {
      await prisma.user.update({ where: { id: profile.userId }, data: { firstName: person.firstName, lastName: person.lastName } });
      console.log(`   ${person.nickname}: name updated`);
    }
    const uid = person.cardUid;
    if (!uid || profile.cardUid === uid) continue;
    await prisma.$transaction(async (tx) => {
      const inv = await stock(tx, uid, branchId);
      if (!inv) return;
      const card = await tx.card.findUnique({ where: { uid } });
      if (inv.status !== 'AVAILABLE' && card?.memberId !== profile.userId) {
        console.log(`   card ${uid}: already ${inv.status.toLowerCase()} to someone else, skipped`);
        return;
      }
      // Same writes as assigning a card on the tablet (sync-push cardAssigned). The person's old card, if any, is left alone.
      await tx.card.upsert({
        where: { uid },
        create: { uid, gymId: branchId, memberId: profile.userId, type: 'MONTHLY', active: true },
        update: { gymId: branchId, memberId: profile.userId, type: 'MONTHLY', active: true, isReclaimPending: false },
      });
      await tx.inventoryCard.update({ where: { uid }, data: { status: 'ASSIGNED' } });
      await tx.gymMemberProfile.update({
        where: { id: profile.id },
        data: { cardStatus: 'ACTIVE', cardUid: uid, cardAssignedAt: new Date() },
      });
      console.log(`   ${person.nickname}: card ${uid} assigned`);
    });
  }
  if (HOUSEHOLD.adminCardUid) {
    const uid = HOUSEHOLD.adminCardUid;
    await prisma.$transaction(async (tx) => {
      const inv = await stock(tx, uid, branchId);
      if (!inv) return;
      const card = await tx.card.findUnique({ where: { uid } });
      if (card?.type === 'SUPER_ADMIN' && card.gymId === branchId) return;
      if (inv.status !== 'AVAILABLE') {
        console.log(`   admin card ${uid}: already ${inv.status.toLowerCase()}, skipped`);
        return;
      }
      await tx.card.upsert({
        where: { uid },
        create: { uid, gymId: branchId, type: 'SUPER_ADMIN', active: true },
        update: { gymId: branchId, memberId: null, type: 'SUPER_ADMIN', active: true },
      });
      await tx.inventoryCard.update({ where: { uid }, data: { status: 'ASSIGNED' } });
      console.log(`   admin card ${uid} set`);
    });
  }
  for (const uid of HOUSEHOLD.spareCards || []) {
    if (!cardsArg.includes(uid)) cardsArg.push(uid);
  }
  await addCards(branchId);
}

async function main() {
  for (const uid of [...FAMILY.map((p) => p.cardUid), HOUSEHOLD.adminCardUid, ...(HOUSEHOLD.spareCards || [])].filter(Boolean)) {
    if (!/^\d{6,20}$/.test(uid)) throw new Error(`"${uid}" in household.json doesn't look like a card number. Nothing done.`);
  }
  const existing = await prisma.tenant.findUnique({ where: { slug: SLUG }, include: { branches: true } });
  if (existing) {
    console.log(`"${existing.name}" already exists ${PRODUCTION ? '(LIVE)' : '(local)'}; nothing recreated, bringing it in line with household.json.`);
    // A home: no passes, nobody expires, home dashboard.
    if (existing.placeType !== 'home') await prisma.tenant.update({ where: { id: existing.id }, data: { placeType: 'home' } });
    await syncWithFile(existing.id, existing.branches.find((b) => b.isMainBranch)?.id || existing.branches[0].id);
    return;
  }
  if (await prisma.user.findUnique({ where: { email: OWNER.email } })) {
    console.error(`A user with ${OWNER.email} already exists. Nothing done.`);
    process.exit(1);
  }

  fs.mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  const password = `Tap1k-${crypto.randomBytes(9).toString('base64url')}`;
  const pin = String(crypto.randomInt(1000, 10000));

  const tenant = await prisma.tenant.create({
    data: {
      name: HOUSEHOLD.placeName,
      slug: SLUG,
      category: 'GYM',
      placeType: 'home',
      email: OWNER.email,
      adminEmailRecipients: [],
      onboardingCompletedAt: new Date(),
      ownerPasswordChanged: true,
      // A home trial never emails anyone.
      emailNotificationsEnabled: false,
      welcomeEmailEnabled: false,
      adminAlertEmailEnabled: false,
    },
  });
  const branch = await prisma.branch.create({
    data: { tenantId: tenant.id, name: HOUSEHOLD.branchName || 'Home', isMainBranch: true, dailyWalkInAmount: 0 },
  });
  const owner = await prisma.user.create({
    data: {
      ...OWNER, role: 'OWNER', tenantId: tenant.id, password: await bcrypt.hash(password, 12),
      emailVerified: true, initialPasswordSet: true, onboardingCompletedAt: new Date(), kioskPinHash: hashPin(pin),
    },
  });
  await prisma.gymUserBranch.create({
    data: { userId: owner.id, branchId: branch.id, tenantId: tenant.id, accessLevel: 'FULL_ACCESS', isPrimary: true },
  });

  const plan = await prisma.gymMembershipPlan.create({
    data: { tenantId: tenant.id, name: 'Family pass', price: 0, duration: 365, type: 'ANNUAL', accessLevel: 'SINGLE_BRANCH' },
  });
  for (const person of FAMILY) {
    const user = await prisma.user.create({
      data: { firstName: person.firstName, lastName: person.lastName, role: 'CLIENT', tenantId: tenant.id },
    });
    await prisma.gymMemberProfile.create({
      data: {
        userId: user.id, tenantId: tenant.id, role: 'GYM_MEMBER', status: 'ACTIVE', primaryBranchId: branch.id,
        accessLevel: 'SINGLE_BRANCH', joinedDate: dateOnly(0), profileMetadata: { nickname: person.nickname },
      },
    });
    await prisma.gymMemberSubscription.create({
      data: {
        tenantId: tenant.id, branchId: branch.id, memberId: user.id, gymMembershipPlanId: plan.id, status: 'ACTIVE',
        startDate: dateOnly(0), endDate: dateOnly(365), price: 0, currency: 'PHP', autoRenew: false,
      },
    });
  }

  const terminal = await prisma.terminal.create({
    data: { gymId: branch.id, tenantId: tenant.id, name: 'Household tablet', secretHash: await bcrypt.hash(crypto.randomBytes(24).toString('base64url'), 10) },
  });
  let code = '';
  for (let i = 0; i < 8; i += 1) code += PAIR_ALPHABET[crypto.randomInt(PAIR_ALPHABET.length)];
  await prisma.terminalPairingCode.create({
    data: { codeHash: crypto.createHash('sha256').update(code).digest('hex'), terminalId: terminal.id, expiresAt: new Date(Date.now() + 7 * DAY) },
  });
  await syncWithFile(tenant.id, branch.id);

  const pairing = `${code.slice(0, 4)}-${code.slice(4)}`;
  fs.writeFileSync(loginFile, JSON.stringify({ email: OWNER.email, password, tabletPin: pin, pairingCode: pairing, server: API_URL }, null, 2), { mode: 0o600 });
  console.log(`\n🏠 ${HOUSEHOLD.placeName} ${PRODUCTION ? '(LIVE)' : '(local)'} created: branch Home, ${FAMILY.length} people on a free 1-year Family pass`);
  console.log(`🔑 Web login ${OWNER.email}; password, tablet PIN and pairing code in ${loginFile}`);
  console.log(`📟 Pairing code (7 days, one use) for server ${API_URL}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
