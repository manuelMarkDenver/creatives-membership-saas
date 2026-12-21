/**
 * Scenario seeder for local testing of the access-control system and the Android app.
 *
 *   npm run db:scenarios      wipe the LOCAL database, apply migrations, then seed these scenarios
 *
 * Gyms (tenants):
 *   Muscle Mania  3 branches, NO cross-branch add-on: members can only enter their home branch
 *   FitHub        2 branches, cross-branch add-on ON: all-access / selected-branch / home-only members
 *   Iron Box      1 branch, the simplest gym
 *
 * Every branch gets a front-desk staff user with a PIN, a terminal (pairing code), available inventory
 * cards, a walk-in (DAILY) card, a super-admin card and a disabled card. Members cover every access
 * outcome: active, expiring soon, expired, suspended, never subscribed, cancelled.
 *
 * Real RFID cards: copy prisma/scenario-cards.example.json to prisma/scenario-cards.local.json
 * (git-ignored) and map your card numbers to slot names. The seeder prints every slot name.
 *
 * Local only: seed.js's guard refuses non-local databases (ALLOW_DEMO_SEED=true overrides).
 * All accounts use SEED_DEMO_PASSWORD (default below). Front-desk PINs are unique within each gym, because the
 * tablet identifies the person and their role by PIN alone: owner 1111, manager 2222, front desk 333<n>
 * (n = branch number). All are public demo values.
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env.local') });
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');
const { seedEmailTemplates } = require('./seed'); // also runs seed.js's local-database guard

const prisma = new PrismaClient();
const DAY = 24 * 60 * 60 * 1000;
const PASSWORD = process.env.SEED_DEMO_PASSWORD || 'Demo1234!';
const PINS = { OWNER: '1111', MANAGER: '2222' };
const staffPin = (branchIndex) => `333${branchIndex + 1}`; // unique per branch: 3331, 3332, 3333…
const API_URL = process.env.SCENARIO_API_URL || 'http://localhost:5000/api/v1';

// Same format as backend/src/modules/sync/kiosk-pin.ts.
function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.pbkdf2Sync(pin, salt, 100000, 32, 'sha256');
  return `pbkdf2-sha256$100000$${salt.toString('base64')}$${hash.toString('base64')}`;
}

// Same scheme as src/modules/access/terminal-pairing.service.ts (stored as a SHA-256 hash).
const PAIR_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
async function createPairingCode(terminalId) {
  let code = '';
  for (let i = 0; i < 8; i += 1) code += PAIR_ALPHABET[crypto.randomInt(PAIR_ALPHABET.length)];
  await prisma.terminalPairingCode.create({
    data: {
      codeHash: crypto.createHash('sha256').update(code).digest('hex'),
      terminalId,
      expiresAt: new Date(Date.now() + 7 * DAY), // long-lived for local testing; the admin web makes 15-minute codes
    },
  });
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

const day = (offsetDays) => {
  const d = new Date(Date.now() + offsetDays * DAY);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};

// ── Scenario definition ──────────────────────────────────────────────────────
// Member kinds: what the door should do with their card.
//   active    paid, 25 days left            -> ALLOW at home branch
//   expiring  paid, 2 days left             -> ALLOW (shows soon-to-expire)
//   expired   ended 5 days ago              -> DENY_EXPIRED
//   suspended paid but suspended by owner   -> DENY_DISABLED
//   nosub     member, never paid            -> DENY_EXPIRED
//   cancelled paid then cancelled (voided)  -> DENY_EXPIRED
const STANDARD_KINDS = ['active', 'expiring', 'expired', 'suspended', 'nosub', 'cancelled'];

const TENANTS = [
  {
    key: 'mm',
    name: 'Muscle Mania',
    slug: 'muscle-mania',
    crossBranch: false,
    owner: { firstName: 'Juan', lastName: 'Cruz', email: 'owner@musclemania.test' },
    branches: [
      { key: 'mm-cebu', name: 'Muscle Mania Cebu', main: true, walkIn: 100, staff: 'Liza Ramos' },
      { key: 'mm-mandaue', name: 'Muscle Mania Mandaue', walkIn: 120, staff: 'Ben Torres' },
      { key: 'mm-lapulapu', name: 'Muscle Mania Lapu-Lapu', walkIn: 100, staff: 'Carla Uy' },
    ],
    members: {
      'mm-cebu': STANDARD_KINDS,
      'mm-mandaue': STANDARD_KINDS,
      'mm-lapulapu': STANDARD_KINDS,
    },
  },
  {
    key: 'fh',
    name: 'FitHub',
    slug: 'fithub',
    crossBranch: true,
    owner: { firstName: 'Grace', lastName: 'Lim', email: 'owner@fithub.test' },
    branches: [
      { key: 'fh-north', name: 'FitHub North', main: true, walkIn: 150, staff: 'Dan Reyes' },
      { key: 'fh-south', name: 'FitHub South', walkIn: 150, staff: 'Ella Cruz' },
    ],
    members: {
      // scope:<HOME|ALL|SELECTED> members are active; they test cross-branch rules.
      'fh-north': ['scope:ALL', 'scope:SELECTED', 'scope:HOME', 'expired'],
      'fh-south': ['scope:HOME', 'active'],
    },
  },
  {
    key: 'ib',
    name: 'Iron Box',
    slug: 'iron-box',
    crossBranch: false,
    owner: { firstName: 'Rico', lastName: 'Santos', email: 'owner@ironbox.test' },
    branches: [{ key: 'ib-main', name: 'Iron Box Main', main: true, walkIn: 80, staff: 'Mia Garcia' }],
    members: { 'ib-main': ['active', 'expired'] },
  },
];

const FIRST = ['Ana', 'Ben', 'Carlo', 'Dina', 'Eric', 'Faye', 'Gino', 'Hana', 'Ivan', 'Joy', 'Kiko', 'Lea', 'Marco', 'Nina', 'Oscar', 'Pia', 'Quin', 'Rosa', 'Sam', 'Tess', 'Ugo', 'Vina', 'Wes', 'Yna', 'Zed'];
const LAST = ['Santos', 'Reyes', 'Cruz', 'Bautista', 'Garcia', 'Mendoza', 'Torres', 'Flores', 'Villanueva', 'Ramos'];

// ── Real card overrides ──────────────────────────────────────────────────────
function loadCardOverrides() {
  const file = path.resolve(__dirname, 'scenario-cards.local.json');
  if (!fs.existsSync(file)) return {};
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const bySlot = {};
  for (const [uid, slot] of Object.entries(raw)) {
    if (uid.startsWith('_')) continue; // comments
    if (bySlot[slot]) throw new Error(`Slot ${slot} is mapped to two cards in scenario-cards.local.json`);
    bySlot[slot] = String(uid).trim();
  }
  return bySlot;
}

async function main() {
  const overrides = loadCardOverrides();
  const usedOverrides = new Set();
  let synthetic = 0;
  const uidFor = (slot, tenantIndex) => {
    if (overrides[slot]) {
      usedOverrides.add(slot);
      return overrides[slot];
    }
    synthetic += 1;
    // 10 digits like the USB reader's output; 9<tenant> prefix keeps them apart from real cards.
    return `9${tenantIndex}${String(synthetic).padStart(8, '0')}`;
  };

  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  const report = { logins: [], cards: [], terminals: [] };
  let nameIdx = 0;
  const nextName = () => {
    const n = { firstName: FIRST[nameIdx % FIRST.length], lastName: LAST[Math.floor(nameIdx / FIRST.length) % LAST.length] };
    nameIdx += 1;
    return n;
  };

  // Platform-level pieces the app expects.
  const superAdmin = await prisma.user.create({
    data: {
      email: process.env.SEED_SUPER_ADMIN_EMAIL || 'superadmin@gymbosslab.test',
      password: passwordHash,
      firstName: 'Super',
      lastName: 'Admin',
      role: 'SUPER_ADMIN',
      emailVerified: true,
      initialPasswordSet: true,
    },
  });
  report.logins.push(['SUPER_ADMIN', superAdmin.email]);
  await prisma.systemSettings.upsert({
    where: { id: 'system' },
    update: {},
    create: { id: 'system', passwordSecurityLevel: 'MEDIUM', globalAdminEmails: [superAdmin.email] },
  });
  const platformPlan =
    (await prisma.plan.findUnique({ where: { name: 'Monthly Pro' } })) ??
    (await prisma.plan.create({
      data: { name: 'Monthly Pro', price: 399, billingCycle: 'MONTHLY', description: 'Per branch', isActive: true },
    }));
  await seedEmailTemplates();

  for (const [tIndex, t] of TENANTS.entries()) {
    const tenantIndex = tIndex + 1;
    const tenant = await prisma.tenant.create({
      data: {
        name: t.name,
        slug: t.slug,
        category: 'GYM',
        placeType: 'gym',
        email: t.owner.email,
        crossBranchAccessEnabled: t.crossBranch,
        // Seeded gyms are already set up: skip the owner's first-time setup (password/business/branch steps).
        onboardingCompletedAt: new Date(),
        ownerPasswordChanged: true,
        adminEmailRecipients: [t.owner.email],
      },
    });
    const owner = await prisma.user.create({
      data: {
        ...t.owner,
        displayName: `${t.owner.firstName} ${t.owner.lastName}`,
        password: passwordHash,
        role: 'OWNER',
        tenantId: tenant.id,
        emailVerified: true,
        initialPasswordSet: true,
        onboardingCompletedAt: new Date(),
        kioskPinHash: hashPin(PINS.OWNER),
      },
    });
    report.logins.push(['OWNER', owner.email, t.name, PINS.OWNER]);

    // A manager per gym, so the tablet's role rules (owner vs manager vs front desk) can be tested.
    const managerEmail = `manager@${t.slug.replace(/-/g, '')}.test`;
    const manager = await prisma.user.create({
      data: {
        firstName: 'Mara',
        lastName: 'Manager',
        email: managerEmail,
        password: passwordHash,
        role: 'MANAGER',
        tenantId: tenant.id,
        emailVerified: true,
        initialPasswordSet: true,
        kioskPinHash: hashPin(PINS.MANAGER),
      },
    });
    report.logins.push(['MANAGER', managerEmail, t.name, PINS.MANAGER]);

    const plan = await prisma.gymMembershipPlan.create({
      data: { tenantId: tenant.id, name: 'Monthly', price: 1200, duration: 30, type: 'MONTHLY', accessLevel: 'SINGLE_BRANCH' },
    });

    const branchIds = {};
    for (const [bIndex, b] of t.branches.entries()) {
      const branch = await prisma.branch.create({
        data: { tenantId: tenant.id, name: b.name, isMainBranch: !!b.main, dailyWalkInAmount: b.walkIn },
      });
      branchIds[b.key] = branch.id;

      await prisma.subscription.create({
        data: { branchId: branch.id, planId: platformPlan.id, startDate: day(0), endDate: day(30), status: 'ACTIVE' },
      });
      await prisma.gymUserBranch.create({
        data: { userId: owner.id, branchId: branch.id, tenantId: tenant.id, accessLevel: 'FULL_ACCESS', isPrimary: !!b.main },
      });

      // Front-desk staff for this branch.
      const [sf, sl] = b.staff.split(' ');
      const staffEmail = `${b.key}.staff@${t.slug.replace(/-/g, '')}.test`;
      const staff = await prisma.user.create({
        data: {
          firstName: sf,
          lastName: sl,
          email: staffEmail,
          password: passwordHash,
          role: 'STAFF',
          tenantId: tenant.id,
          emailVerified: true,
          initialPasswordSet: true,
          kioskPinHash: hashPin(staffPin(bIndex)),
        },
      });
      await prisma.gymUserBranch.create({
        data: { userId: staff.id, branchId: branch.id, tenantId: tenant.id, accessLevel: 'STAFF_ACCESS', isPrimary: true },
      });
      await prisma.gymUserBranch.create({
        data: { userId: manager.id, branchId: branch.id, tenantId: tenant.id, accessLevel: 'MANAGER_ACCESS', isPrimary: !!b.main },
      });
      report.logins.push(['STAFF', staffEmail, b.name, staffPin(bIndex)]);

      // Terminal (tablet) for this branch, with a pairing code for the Android app.
      const secret = crypto.randomBytes(24).toString('base64url');
      const terminal = await prisma.terminal.create({
        data: { gymId: branch.id, tenantId: tenant.id, name: `${b.name} front desk`, secretHash: await bcrypt.hash(secret, 10) },
      });
      const code = await createPairingCode(terminal.id);
      report.terminals.push({
        branch: b.name,
        pairingCode: code,
        link: `gymbosslab://pair?code=${code.replace('-', '')}&api=${encodeURIComponent(API_URL)}`,
      });

      // Branch-owned cards: 3 available, a walk-in card, a super-admin card, a disabled card.
      for (let i = 1; i <= 3; i += 1) {
        const slot = `${b.key}/available-${i}`;
        const uid = uidFor(slot, tenantIndex);
        await prisma.inventoryCard.create({ data: { uid, allocatedGymId: branch.id, status: 'AVAILABLE' } });
        report.cards.push([slot, uid, 'AVAILABLE (assign it to a member on the tablet)']);
      }
      for (const [kind, type, expect] of [
        ['daily', 'DAILY', `walk-in: ALLOW + ₱${b.walkIn} charge, own branch only`],
        ['admin', 'SUPER_ADMIN', 'opens admin mode (then a staff PIN), never entry'],
      ]) {
        const slot = `${b.key}/${kind}`;
        const uid = uidFor(slot, tenantIndex);
        await prisma.inventoryCard.create({ data: { uid, allocatedGymId: branch.id, status: 'ASSIGNED' } });
        await prisma.card.create({ data: { uid, gymId: branch.id, type, active: true } });
        report.cards.push([slot, uid, expect]);
      }
      {
        const slot = `${b.key}/disabled`;
        const uid = uidFor(slot, tenantIndex);
        await prisma.inventoryCard.create({ data: { uid, allocatedGymId: branch.id, status: 'DISABLED' } });
        report.cards.push([slot, uid, 'DENY_DISABLED (lost card)']);
      }
    }

    // Owner keeps a member profile like the web app creates (not synced to tablets as a member).
    await prisma.gymMemberProfile.create({
      data: {
        userId: owner.id,
        tenantId: tenant.id,
        role: 'GYM_MEMBER',
        status: 'ACTIVE',
        primaryBranchId: branchIds[t.branches[0].key],
        accessLevel: 'SINGLE_BRANCH',
      },
    });

    // Members.
    for (const [branchKey, kinds] of Object.entries(t.members)) {
      const homeId = branchIds[branchKey];
      const otherIds = Object.values(branchIds).filter((id) => id !== homeId);
      for (const kind of kinds) {
        const { firstName, lastName } = nextName();
        const scope = kind.startsWith('scope:') ? kind.slice(6) : 'HOME';
        const status = kind === 'suspended' ? 'SUSPENDED' : kind === 'expired' || kind === 'cancelled' ? 'EXPIRED' : 'ACTIVE';
        const allowedBranchIds = scope === 'SELECTED' ? otherIds.slice(0, 1) : [];
        const user = await prisma.user.create({
          data: {
            firstName,
            lastName,
            phoneNumber: `0917${String(1000000 + nameIdx).slice(-7)}`,
            role: 'CLIENT',
            tenantId: tenant.id,
          },
        });
        const profile = await prisma.gymMemberProfile.create({
          data: {
            userId: user.id,
            tenantId: tenant.id,
            role: 'GYM_MEMBER',
            status,
            primaryBranchId: homeId,
            accessLevel: scope === 'ALL' ? 'ALL_BRANCHES' : scope === 'SELECTED' ? 'MULTI_BRANCH' : 'SINGLE_BRANCH',
            joinedDate: day(-60),
            profileMetadata: { allowedBranchIds, scenario: kind },
          },
        });

        const sub = async (startOffset, endOffset, subStatus) => {
          const created = await prisma.gymMemberSubscription.create({
            data: {
              tenantId: tenant.id,
              branchId: homeId,
              memberId: user.id,
              gymMembershipPlanId: plan.id,
              status: subStatus,
              startDate: day(startOffset),
              endDate: day(endOffset),
              price: 1200,
              createdAt: day(startOffset),
              ...(subStatus === 'CANCELLED' ? { cancelledAt: day(-1), cancellationReason: 'Scenario: cancelled' } : {}),
            },
          });
          // The payment (revenue counts payments); a cancelled one doesn't count.
          await prisma.customerTransaction.create({
            data: {
              tenantId: tenant.id, customerId: user.id, gymMemberSubscriptionId: created.id, amount: 1200, netAmount: 1200,
              currency: 'PHP', paymentMethod: 'cash', transactionType: 'PAYMENT',
              status: subStatus === 'CANCELLED' ? 'CANCELLED' : 'COMPLETED',
              description: 'Monthly membership', createdAt: day(startOffset),
            },
          });
          return created;
        };
        const base = kind.startsWith('scope:') ? 'active' : kind;
        if (base === 'active' || base === 'suspended') await sub(-5, 25, 'ACTIVE');
        if (base === 'expiring') await sub(-28, 2, 'ACTIVE');
        if (base === 'expired') await sub(-35, -5, 'EXPIRED');
        if (base === 'cancelled') await sub(-3, 27, 'CANCELLED');

        // Every member gets a card from their home branch.
        const slot = `${branchKey}/${kind.replace(':', '-').toLowerCase()}`;
        const uid = uidFor(slot, tenantIndex);
        await prisma.inventoryCard.create({ data: { uid, allocatedGymId: homeId, status: 'ASSIGNED' } });
        await prisma.card.create({ data: { uid, gymId: homeId, memberId: user.id, type: 'MONTHLY', active: true } });
        await prisma.gymMemberProfile.update({
          where: { id: profile.id },
          data: { cardStatus: 'ACTIVE', cardUid: uid, cardAssignedAt: day(-5) },
        });
        report.cards.push([slot, uid, `${firstName} ${lastName}: ${describe(kind, t.crossBranch)}`]);
      }
    }
  }

  const unused = Object.keys(overrides).filter((s) => !usedOverrides.has(s));
  if (unused.length) console.warn(`\n⚠️  Unknown slots in scenario-cards.local.json (ignored): ${unused.join(', ')}`);

  // Pairing codes go to the git-ignored .secrets folder (they contain terminal secrets).
  const secretsDir = path.resolve(__dirname, '../../.secrets');
  fs.mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  const pairingFile = path.join(secretsDir, 'scenario-pairing-codes.json');
  fs.writeFileSync(pairingFile, JSON.stringify(report.terminals, null, 2), { mode: 0o600 });

  console.log(`\n🔑 Logins (web password for all: ${PASSWORD}; tablet PIN per person)`);
  for (const [role, email, where, pin] of report.logins) {
    console.log(`   ${role.padEnd(11)} ${email.padEnd(40)} ${pin ? `PIN ${pin}` : '        '}${where ? `  (${where})` : ''}`);
  }
  console.log('\n💳 Cards (slot → uid → what the door should do at the card\'s own branch)');
  for (const [slot, uid, what] of report.cards) console.log(`   ${slot.padEnd(28)} ${uid.padEnd(12)} ${what}`);
  console.log('\n📟 Tablet pairing codes (valid 7 days, one use each; or Admin → Terminals → Pair a tablet for a QR)');
  for (const t of report.terminals) console.log(`   ${t.branch.padEnd(26)} ${t.pairingCode}`);
  console.log(`   (also in ${pairingFile})`);
  console.log(`   (api = ${API_URL}; set SCENARIO_API_URL=http://<this PC's LAN IP>:5000/api/v1 for a real tablet)`);
}

function describe(kind, crossBranch) {
  const other = crossBranch ? 'cross-branch per scope' : 'DENY_WRONG_GYM at other branches';
  switch (kind) {
    case 'active': return `ALLOW at home; ${other}`;
    case 'expiring': return 'ALLOW, expires in 2 days';
    case 'expired': return 'DENY_EXPIRED (ended 5 days ago)';
    case 'suspended': return 'DENY_DISABLED (suspended, though paid)';
    case 'nosub': return 'DENY_EXPIRED (never paid)';
    case 'cancelled': return 'DENY_EXPIRED (subscription cancelled)';
    case 'scope:ALL': return 'ALLOW at every branch (add-on on)';
    case 'scope:SELECTED': return 'ALLOW at home + one selected branch';
    case 'scope:HOME': return 'ALLOW at home only';
    default: return kind;
  }
}

main()
  .catch((e) => {
    console.error('❌ Scenario seeding failed:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
