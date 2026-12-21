/**
 * Family sample place: the household's people with two weeks of made-up history, for showing Tap1k
 * with familiar names. Data only: NO logins at all (no owner, no passwords, no PINs, no terminal or
 * pairing code). Re-runnable: deletes and rebuilds ONLY the sample place; the real household place
 * (and every other place) is never touched.
 *
 *   npm run family:sample                 local database (default)
 *   node prisma/seed-family-sample.js --production   the live (Neon) database; explicit flag only
 *   node prisma/seed-family-sample.js --remove       delete the sample place, build nothing
 *
 * People come from .secrets/household.json (git-ignored; this repo is public), the same file
 * seed-household.js uses. Only placeName, slug, branchName and people[] are read:
 *   { placeName, slug, branchName, people: [{ firstName, lastName, nickname }] }
 * FAMILY_SAMPLE_FILE=/path/to/people.json reads another file of that shape instead.
 *
 * Contents: place "<placeName> (sample)" (slug "<slug>-sample", isDemo, so a super admin can
 * reset its history from the web), one branch, each person as a member on a free Family pass with a
 * made-up card (77xxxxxxxx), IN / OUT plus a few custom activities, and 14 days of taps and
 * activity time in Manila time (lighter weekends, a couple of forgotten tap outs).
 */
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const { PrismaClient } = require('@prisma/client');
// The history generator is shared with the web's Reset demo data (TypeScript in src/).
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node', resolvePackageJsonExports: false } });
const { rebuildDemoHistory } = require('../src/modules/demo/demo-history');

const DAY = 24 * 60 * 60 * 1000;
const PRODUCTION = process.argv.includes('--production');

// Local by default; a non-local database only with the explicit --production flag.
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

const dataFile = process.env.FAMILY_SAMPLE_FILE
  ? path.resolve(process.env.FAMILY_SAMPLE_FILE)
  : path.resolve(__dirname, '../../.secrets/household.json');
if (!fs.existsSync(dataFile)) {
  console.error(`Missing ${dataFile}. Nothing done.`);
  process.exit(1);
}
const HOUSEHOLD = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
const PEOPLE = Array.isArray(HOUSEHOLD.people) ? HOUSEHOLD.people : [];
if (!HOUSEHOLD.slug || !HOUSEHOLD.placeName || PEOPLE.length === 0) {
  console.error(`${dataFile} needs placeName, slug and at least one person in people[]. Nothing done.`);
  process.exit(1);
}
// Never the real household place: always its own slug and name.
const SLUG = `${HOUSEHOLD.slug}-sample`;
const NAME = `${HOUSEHOLD.placeName} (sample)`;
// Made-up card numbers: 77 then a counter. Not real cards.
const cardUid = (i) => `77${String(i + 1).padStart(8, '0')}`;
const CUSTOM_ACTIVITIES = ['Chores', 'Study', 'Break'];

const prisma = new PrismaClient();
const dateOnly = (offsetDays) => {
  const d = new Date(Date.now() + offsetDays * DAY);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};

async function wipeSample() {
  const tenant = await prisma.tenant.findUnique({ where: { slug: SLUG } });
  if (!tenant) return;
  if (!tenant.isDemo) {
    throw new Error(`"${SLUG}" exists but is not flagged as a demo place; refusing to delete it.`);
  }
  const tenantId = tenant.id;
  const branchIds = (await prisma.branch.findMany({ where: { tenantId }, select: { id: true } })).map((b) => b.id);
  const terminalIds = (await prisma.terminal.findMany({ where: { gymId: { in: branchIds } }, select: { id: true } })).map((t) => t.id);
  const userIds = (
    await prisma.user.findMany({ where: { OR: [{ tenantId }, { gymMemberProfile: { tenantId } }] }, select: { id: true } })
  ).map((u) => u.id);

  await prisma.$transaction([
    prisma.terminalPairingCode.deleteMany({ where: { terminalId: { in: terminalIds } } }),
    prisma.eventCorrection.deleteMany({ where: { tenantId } }),
    prisma.memberPayment.deleteMany({ where: { tenantId } }),
    prisma.syncEvent.deleteMany({ where: { tenantId } }),
    prisma.customerTransaction.deleteMany({ where: { tenantId } }),
    prisma.memberAuditLog.deleteMany({ where: { memberId: { in: userIds } } }),
    prisma.event.deleteMany({ where: { gymId: { in: branchIds } } }),
    prisma.dailyEntry.deleteMany({ where: { gymId: { in: branchIds } } }),
    prisma.card.deleteMany({ where: { gymId: { in: branchIds } } }),
    prisma.inventoryCard.deleteMany({ where: { allocatedGymId: { in: branchIds } } }),
    prisma.gymMemberSubscription.deleteMany({ where: { tenantId } }),
    prisma.gymMembershipPlan.deleteMany({ where: { tenantId } }),
    prisma.gymMemberProfile.deleteMany({ where: { tenantId } }),
    prisma.gymUserBranch.deleteMany({ where: { tenantId } }),
    prisma.activity.deleteMany({ where: { tenantId } }),
    prisma.tenant.delete({ where: { id: tenantId } }),
    prisma.user.deleteMany({ where: { id: { in: userIds } } }),
  ]);
}

async function main() {
  await wipeSample();
  if (process.argv.includes('--remove')) {
    console.log(`Removed "${NAME}" (slug ${SLUG}) if it was there.`);
    return;
  }

  const taken = await prisma.inventoryCard.findMany({ where: { uid: { in: PEOPLE.map((_, i) => cardUid(i)) } }, select: { uid: true } });
  if (taken.length) {
    throw new Error(`Made-up card numbers already used by another place: ${taken.map((c) => c.uid).join(', ')}. Nothing created.`);
  }

  const tenant = await prisma.tenant.create({
    data: {
      name: NAME,
      slug: SLUG,
      category: 'GYM',
      placeType: 'home',
      isDemo: true,
      adminEmailRecipients: [],
      onboardingCompletedAt: new Date(),
      ownerPasswordChanged: true,
      // Sample data never emails anyone.
      emailNotificationsEnabled: false,
      welcomeEmailEnabled: false,
      adminAlertEmailEnabled: false,
    },
  });
  const branch = await prisma.branch.create({
    data: { tenantId: tenant.id, name: HOUSEHOLD.branchName || 'Home', isMainBranch: true, dailyWalkInAmount: 0 },
  });
  const plan = await prisma.gymMembershipPlan.create({
    data: { tenantId: tenant.id, name: 'Family pass', price: 0, duration: 365, type: 'ANNUAL', accessLevel: 'SINGLE_BRANCH' },
  });

  for (const [i, person] of PEOPLE.entries()) {
    const uid = cardUid(i);
    // A member only: no email, no password, no PIN.
    const user = await prisma.user.create({
      data: { firstName: person.firstName, lastName: person.lastName, role: 'CLIENT', tenantId: tenant.id },
    });
    await prisma.gymMemberProfile.create({
      data: {
        userId: user.id, tenantId: tenant.id, role: 'GYM_MEMBER', status: 'ACTIVE', primaryBranchId: branch.id,
        accessLevel: 'SINGLE_BRANCH', joinedDate: dateOnly(-30), cardStatus: 'ACTIVE', cardUid: uid,
        cardAssignedAt: dateOnly(-30), profileMetadata: { nickname: person.nickname, sample: true },
      },
    });
    await prisma.gymMemberSubscription.create({
      data: {
        tenantId: tenant.id, branchId: branch.id, memberId: user.id, gymMembershipPlanId: plan.id, status: 'ACTIVE',
        startDate: dateOnly(-30), endDate: dateOnly(335), price: 0, currency: 'PHP', autoRenew: false,
      },
    });
    await prisma.inventoryCard.create({ data: { uid, allocatedGymId: branch.id, status: 'ASSIGNED' } });
    await prisma.card.create({ data: { uid, gymId: branch.id, memberId: user.id, type: 'MONTHLY', active: true } });
  }

  // IN / OUT come from rebuildDemoHistory (ensureDefaultActivities); these are the extra ones.
  await prisma.activity.createMany({
    data: CUSTOM_ACTIVITIES.map((name, i) => ({ tenantId: tenant.id, code: name.toLowerCase(), kind: 'CUSTOM', name, sortOrder: 10 + i })),
  });

  const result = await prisma.$transaction((tx) => rebuildDemoHistory(tx, tenant.id), { timeout: 60000, maxWait: 10000 });

  console.log(`\n🏠 ${NAME} ${PRODUCTION ? '(LIVE)' : '(local)'} rebuilt (slug ${SLUG}, demo place, no logins)`);
  console.log(`   People: ${PEOPLE.length} with made-up cards ${cardUid(0)}..${cardUid(PEOPLE.length - 1)}`);
  console.log(`   Activities: IN, OUT, ${CUSTOM_ACTIVITIES.join(', ')}`);
  console.log(`   History ${result.from} .. ${result.to}: ${result.created.taps} taps, ${result.created.activityEvents} activity events`);
}

main()
  .catch((e) => {
    console.error('❌ Family sample failed:', e.message || e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
