/**
 * Demo gym for showing Tap1k to prospects. Re-runnable: deletes and rebuilds ONLY the demo gym
 * (slug "gymbosslab-demo"); real gyms are never touched.
 *
 *   npm run demo:reset                 local database (default)
 *   gymboss demo --live                the live (Neon) database; needs the explicit --production flag
 *
 * Contents: one branch, 32 members (active / expiring this week / expired), renewals and walk-ins over
 * the last 30 days, door taps today, owner/manager/front-desk staff with tablet PINs, a terminal with a
 * pairing code, and spare cards in stock. All names are fake.
 *
 * Then run `node prisma/seed-samples.js gym-staff`, or press "Reset demo data" on the website: that adds the
 * second branch, staff, schedules, payroll and months of payments (src/modules/demo).
 *
 * The owner login is kept in .secrets/demo-login.json (git-ignored) and reused on every reset, so the
 * password doesn't change between demos. Set DEMO_OWNER_PASSWORD to choose your own.
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');

const SLUG = 'gymbosslab-demo';
const DAY = 24 * 60 * 60 * 1000;
const PRODUCTION = process.argv.includes('--production');
const API_URL = PRODUCTION
  ? 'https://gymbosslab-api.onrender.com/api/v1'
  : process.env.SCENARIO_API_URL || 'http://localhost:5000/api/v1';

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
  console.error(`Refusing: DIRECT_URL points at "${host}". Use --production to reset the demo gym on a live database.`);
  process.exit(1);
}
if (isLocal && PRODUCTION) {
  console.error('--production given but DIRECT_URL is local. Nothing done.');
  process.exit(1);
}

const prisma = new PrismaClient();
const secretsDir = path.resolve(__dirname, '../../.secrets');
const loginFile = path.join(secretsDir, `demo-login${PRODUCTION ? '-live' : ''}.json`);

function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  return `pbkdf2-sha256$100000$${salt.toString('base64')}$${crypto.pbkdf2Sync(pin, salt, 100000, 32, 'sha256').toString('base64')}`;
}
const PAIR_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const atDay = (offsetDays, hour = 0, minute = 0) => {
  const d = new Date(Date.now() + offsetDays * DAY);
  // Philippine time (UTC+8) wall-clock hour.
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour - 8, minute));
};
const dateOnly = (offsetDays) => {
  const d = new Date(Date.now() + offsetDays * DAY);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};

const FIRST = ['Andrea', 'Paolo', 'Kristine', 'Miguel', 'Jasmine', 'Rafael', 'Bea', 'Carlo', 'Nicole', 'Jerome', 'Patricia', 'Mark', 'Angelica', 'Joshua', 'Camille', 'Renz', 'Trisha', 'Kevin', 'Danica', 'Adrian', 'Erika', 'Joaquin', 'Hannah', 'Luis', 'Shaira', 'Vince', 'Mae', 'Gabriel', 'Ella', 'Neil', 'Ria', 'Jun'];
const LAST = ['Dela Cruz', 'Reyes', 'Santos', 'Garcia', 'Mendoza', 'Bautista', 'Villanueva', 'Aquino', 'Ramos', 'Castillo', 'Navarro', 'Torres', 'Flores', 'Gonzales', 'Domingo', 'Lim'];

async function wipeDemoGym() {
  const tenant = await prisma.tenant.findUnique({ where: { slug: SLUG } });
  if (!tenant) return;
  const tenantId = tenant.id;
  const branchIds = (await prisma.branch.findMany({ where: { tenantId }, select: { id: true } })).map((b) => b.id);
  const terminalIds = (await prisma.terminal.findMany({ where: { gymId: { in: branchIds } }, select: { id: true } })).map((t) => t.id);
  const userIds = (
    await prisma.user.findMany({
      where: { OR: [{ tenantId }, { gymMemberProfile: { tenantId } }] },
      select: { id: true },
    })
  ).map((u) => u.id);

  await prisma.terminalPairingCode.deleteMany({ where: { terminalId: { in: terminalIds } } });
  await prisma.payRecordLine.deleteMany({ where: { record: { tenantId } } });
  await prisma.payRecord.deleteMany({ where: { tenantId } });
  await prisma.payThirteenthLine.deleteMany({ where: { payment: { tenantId } } });
  await prisma.payThirteenthPayment.deleteMany({ where: { tenantId } });
  await prisma.memberPayment.deleteMany({ where: { tenantId } });
  await prisma.syncEvent.deleteMany({ where: { tenantId } });
  await prisma.customerTransaction.deleteMany({ where: { tenantId } });
  await prisma.memberAuditLog.deleteMany({ where: { memberId: { in: userIds } } });
  await prisma.event.deleteMany({ where: { gymId: { in: branchIds } } });
  await prisma.dailyEntry.deleteMany({ where: { gymId: { in: branchIds } } });
  await prisma.card.deleteMany({ where: { gymId: { in: branchIds } } });
  await prisma.inventoryCard.deleteMany({ where: { allocatedGymId: { in: branchIds } } });
  await prisma.gymMemberSubscription.deleteMany({ where: { tenantId } });
  await prisma.gymMembershipPlan.deleteMany({ where: { tenantId } });
  await prisma.gymMemberProfile.deleteMany({ where: { tenantId } });
  await prisma.gymUserBranch.deleteMany({ where: { tenantId } });
  await prisma.subscription.deleteMany({ where: { branchId: { in: branchIds } } }).catch(() => undefined);
  await prisma.tenant.delete({ where: { id: tenantId } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

async function main() {
  fs.mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  const saved = fs.existsSync(loginFile) ? JSON.parse(fs.readFileSync(loginFile, 'utf8')) : {};
  const ownerEmail = 'demo.owner@gymbosslab.app';
  const ownerPassword = process.env.DEMO_OWNER_PASSWORD || saved.password || `Demo-${crypto.randomBytes(5).toString('hex')}`;
  const passwordHash = await bcrypt.hash(ownerPassword, 12);

  await wipeDemoGym();

  const tenant = await prisma.tenant.create({
    data: {
      name: 'Muscle Mania',
      slug: SLUG,
      category: 'GYM',
      placeType: 'gym',
      // A super admin can reset its history from the web (Reset demo data).
      isDemo: true,
      email: ownerEmail,
      adminEmailRecipients: [],
      // Demo data never emails anyone.
        // Seeded gyms are already set up: skip the owner's first-time setup (password/business/branch steps).
        onboardingCompletedAt: new Date(),
        ownerPasswordChanged: true,
      emailNotificationsEnabled: false,
      welcomeEmailEnabled: false,
      adminAlertEmailEnabled: false,
    },
  });
  const branch = await prisma.branch.create({
    data: { tenantId: tenant.id, name: 'Demo Gym Makati', isMainBranch: true, dailyWalkInAmount: 100, address: 'Makati City (demo)' },
  });

  const mkStaff = (firstName, lastName, email, role, pin) =>
    prisma.user.create({
      data: {
        firstName, lastName, email, role, tenantId: tenant.id, password: passwordHash,
        emailVerified: true, initialPasswordSet: true, onboardingCompletedAt: new Date(), kioskPinHash: hashPin(pin),
      },
    });
  const owner = await mkStaff('Dana', 'Demo', ownerEmail, 'OWNER', '1111');
  const manager = await mkStaff('Marco', 'Manalo', 'demo.manager@gymbosslab.app', 'MANAGER', '2222');
  const desk = await mkStaff('Fe', 'Frontdesk', 'demo.frontdesk@gymbosslab.app', 'STAFF', '3331');
  for (const [u, level] of [[owner, 'FULL_ACCESS'], [manager, 'MANAGER_ACCESS'], [desk, 'STAFF_ACCESS']]) {
    await prisma.gymUserBranch.create({ data: { userId: u.id, branchId: branch.id, tenantId: tenant.id, accessLevel: level, isPrimary: true } });
  }

  const monthly = await prisma.gymMembershipPlan.create({ data: { tenantId: tenant.id, name: 'Monthly', price: 1200, duration: 30, type: 'MONTHLY', accessLevel: 'SINGLE_BRANCH' } });
  const quarterly = await prisma.gymMembershipPlan.create({ data: { tenantId: tenant.id, name: 'Quarterly', price: 3300, duration: 90, type: 'QUARTERLY', accessLevel: 'SINGLE_BRANCH' } });
  const student = await prisma.gymMembershipPlan.create({ data: { tenantId: tenant.id, name: 'Student Monthly', price: 900, duration: 30, type: 'STUDENT', accessLevel: 'SINGLE_BRANCH' } });

  // 32 members: 20 active, 5 expiring within the week, 7 expired. Card numbers start with 8 (made up).
  let cardSeq = 0;
  const nextUid = () => `80${String(++cardSeq).padStart(8, '0')}`;
  const members = [];
  for (let i = 0; i < 32; i += 1) {
    const kind = i < 20 ? 'active' : i < 25 ? 'expiring' : 'expired';
    const plan = i % 7 === 0 ? quarterly : i % 5 === 0 ? student : monthly;
    // Ends: active 8-80 days out, expiring 1-6 days out, expired 3-40 days ago.
    const endOffset = kind === 'active' ? 8 + ((i * 7) % 73) : kind === 'expiring' ? 1 + (i % 6) : -(3 + ((i * 5) % 38));
    const startOffset = endOffset - plan.duration;
    const user = await prisma.user.create({
      data: {
        firstName: FIRST[i % FIRST.length],
        lastName: LAST[(i * 3) % LAST.length],
        phoneNumber: `0917${String(5550000 + i * 37).slice(-7)}`,
        role: 'CLIENT',
        tenantId: tenant.id,
      },
    });
    const uid = nextUid();
    await prisma.gymMemberProfile.create({
      data: {
        userId: user.id, tenantId: tenant.id, role: 'GYM_MEMBER', status: kind === 'expired' ? 'EXPIRED' : 'ACTIVE',
        primaryBranchId: branch.id, accessLevel: 'SINGLE_BRANCH', joinedDate: dateOnly(startOffset - 30),
        cardStatus: 'ACTIVE', cardUid: uid, cardAssignedAt: dateOnly(startOffset - 30), profileMetadata: { demo: true },
      },
    });
    const sub = await prisma.gymMemberSubscription.create({
      data: {
        tenantId: tenant.id, branchId: branch.id, memberId: user.id, gymMembershipPlanId: plan.id,
        status: kind === 'expired' ? 'EXPIRED' : 'ACTIVE', startDate: dateOnly(startOffset), endDate: dateOnly(endOffset),
        price: plan.price, currency: 'PHP', autoRenew: false, createdAt: atDay(startOffset, 10),
      },
    });
    // The payment, dated when it was paid (revenue counts payments).
    await prisma.customerTransaction.create({
      data: {
        tenantId: tenant.id, customerId: user.id, gymMemberSubscriptionId: sub.id, amount: plan.price, netAmount: plan.price,
        currency: 'PHP', paymentMethod: 'cash', transactionType: 'PAYMENT', status: 'COMPLETED',
        description: `${plan.name} membership`, processedBy: desk.id, createdAt: atDay(startOffset, 10),
      },
    });
    await prisma.inventoryCard.create({ data: { uid, allocatedGymId: branch.id, status: 'ASSIGNED' } });
    await prisma.card.create({ data: { uid, gymId: branch.id, memberId: user.id, type: 'MONTHLY', active: true } });
    members.push({ user, kind, uid });
  }

  // Spare stock, a walk-in card and an admin card.
  for (let i = 0; i < 10; i += 1) await prisma.inventoryCard.create({ data: { uid: nextUid(), allocatedGymId: branch.id, status: 'AVAILABLE' } });
  const dailyUid = nextUid();
  await prisma.inventoryCard.create({ data: { uid: dailyUid, allocatedGymId: branch.id, status: 'ASSIGNED' } });
  await prisma.card.create({ data: { uid: dailyUid, gymId: branch.id, type: 'DAILY', active: true } });
  const adminUid = nextUid();
  await prisma.inventoryCard.create({ data: { uid: adminUid, allocatedGymId: branch.id, status: 'ASSIGNED' } });
  await prisma.card.create({ data: { uid: adminUid, gymId: branch.id, type: 'SUPER_ADMIN', active: true } });

  // Terminal with a 7-day pairing code.
  const terminal = await prisma.terminal.create({
    data: { gymId: branch.id, tenantId: tenant.id, name: 'Front desk', secretHash: await bcrypt.hash(crypto.randomBytes(24).toString('base64url'), 10) },
  });
  let code = '';
  for (let i = 0; i < 8; i += 1) code += PAIR_ALPHABET[crypto.randomInt(PAIR_ALPHABET.length)];
  await prisma.terminalPairingCode.create({
    data: { codeHash: crypto.createHash('sha256').update(code).digest('hex'), terminalId: terminal.id, expiresAt: new Date(Date.now() + 7 * DAY) },
  });

  // Walk-ins over the last 30 days (a few today).
  let walkIns = 0;
  for (let d = -29; d <= 0; d += 1) {
    const count = d === 0 ? 3 : (Math.abs(d) * 7) % 3; // 0-2 per day, 3 today
    for (let k = 0; k < count; k += 1) {
      await prisma.dailyEntry.create({
        data: { gymId: branch.id, terminalId: terminal.id, cardUid: dailyUid, occurredAt: atDay(d, 7 + k * 4, (k * 17) % 60), amount: 100 },
      });
      walkIns += 1;
    }
  }

  // Door taps today: most active members came in; a couple of expired ones were turned away.
  let taps = 0;
  const today = members.filter((m) => m.kind !== 'expired').slice(0, 16);
  for (const [k, m] of today.entries()) {
    await prisma.event.create({
      data: { gymId: branch.id, terminalId: terminal.id, type: 'ACCESS_ALLOW', cardUid: m.uid, memberId: m.user.id, createdAt: atDay(0, 6 + Math.floor(k / 2), (k * 13) % 60), meta: { demo: true } },
    });
    taps += 1;
  }
  for (const [k, m] of members.filter((x) => x.kind === 'expired').slice(0, 2).entries()) {
    await prisma.event.create({
      data: { gymId: branch.id, terminalId: terminal.id, type: 'ACCESS_DENY_EXPIRED', cardUid: m.uid, memberId: m.user.id, createdAt: atDay(0, 9 + k * 3, 5), meta: { demo: true } },
    });
    taps += 1;
  }

  fs.writeFileSync(loginFile, JSON.stringify({ email: ownerEmail, password: ownerPassword }, null, 2), { mode: 0o600 });
  const counts = members.reduce((a, m) => ((a[m.kind] = (a[m.kind] || 0) + 1), a), {});
  console.log(`\n🏋️  Muscle Mania (demo) ${PRODUCTION ? '(LIVE)' : '(local)'} rebuilt`);
  console.log(`   Members: ${counts.active} active, ${counts.expiring} expiring this week, ${counts.expired} expired`);
  console.log(`   Walk-ins (30 days): ${walkIns}   Door taps today: ${taps}   Spare cards: 10`);
  console.log(`\n🔑 Web login: ${ownerEmail}  (password in ${loginFile})`);
  console.log(`   Device PINs: owner 1111, manager 2222, front desk 3331`);
  console.log(`📟 Device pairing code (7 days, one use): ${code.slice(0, 4)}-${code.slice(4)}  server: ${API_URL}`);
  console.log(`   Walk-in card ${dailyUid}, admin card ${adminUid} (made-up numbers; assign real cards on the device)`);
}

main()
  .catch((e) => {
    console.error('❌ Demo reset failed:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
