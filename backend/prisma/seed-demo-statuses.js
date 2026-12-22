/**
 * One member per door status in the demo gym, to show gym owners with our real test cards. Made-up people,
 * the same ones as in the Muscle Mania sample. Only ever touches the demo gym (isDemo, slug below).
 *
 *   node prisma/seed-demo-statuses.js [--check]         local database
 *   node prisma/seed-demo-statuses.js --live [--check]  the DIRECT_URL given in the environment
 *
 * Run it again to make the dates fresh: these six people are deleted and made again, so run
 * set-test-cards.js after it (they get their cards there) and pair the device again.
 */
const path = require('path');
const live = process.argv.includes('--live');
const check = process.argv.includes('--check');
if (!live) require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { PrismaClient } = require('@prisma/client');

const url = process.env.DIRECT_URL || '';
const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
if (!url || isLocal === live) throw new Error('DIRECT_URL is not the database you asked for (--live or not)');

const SLUG = 'gymbosslab-demo';
const MARK = 'door-status';
const DAY = 24 * 60 * 60 * 1000;
/** `ends`: days from today (Manila). null = never bought a pass. */
const PEOPLE = [
  { firstName: 'Ana', status: 'ACTIVE', ends: 25 },
  { firstName: 'Ben', status: 'ACTIVE', ends: 2 },
  { firstName: 'Carlo', status: 'EXPIRED', ends: -5 },
  { firstName: 'Dina', status: 'SUSPENDED', ends: 25 },
  { firstName: 'Eric', status: 'ACTIVE', ends: null },
  { firstName: 'Gino', status: 'ACTIVE', ends: 20, frozen: true },
];
const LAST = 'Santos';

async function main(prisma) {
  const gym = await prisma.tenant.findUnique({ where: { slug: SLUG }, include: { branches: { where: { deletedAt: null } } } });
  if (!gym || !gym.isDemo) throw new Error('STOPPED: the demo gym is not there, or not marked as a demo');
  const branch = gym.branches.find((b) => b.isMainBranch) ?? gym.branches[0];
  const plan = await prisma.gymMembershipPlan.findFirst({ where: { tenantId: gym.id, name: 'Monthly', isActive: true } });
  if (!branch || !plan) throw new Error('STOPPED: the demo gym has no branch or no Monthly plan');
  const old = await prisma.gymMemberProfile.findMany({
    where: { tenantId: gym.id, profileMetadata: { path: ['demo'], equals: MARK } },
    select: { userId: true },
  });
  const ids = old.map((p) => p.userId);
  const taken = await prisma.user.count({
    where: { lastName: LAST, firstName: { in: PEOPLE.map((p) => p.firstName) }, gymMemberProfile: { tenantId: gym.id }, id: { notIn: ids } },
  });
  if (taken) throw new Error('STOPPED: someone else in the demo gym already has one of these names');
  console.log(`${check ? 'Would make' : 'Making'} ${PEOPLE.length} members at ${gym.name} (${ids.length} from last time go first)`);
  if (check) return;

  const today = new Date(`${new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)}T00:00:00.000Z`);
  const day = (n) => new Date(today.getTime() + n * DAY);
  await prisma.$transaction(
    async (tx) => {
      if (ids.length) {
        const memberId = { in: ids };
        await tx.eventCorrection.deleteMany({ where: { memberId } });
        await tx.event.deleteMany({ where: { memberId } });
        await tx.memberPayment.deleteMany({ where: { memberId } });
        await tx.memberAuditLog.deleteMany({ where: { memberId } });
        await tx.customerTransaction.deleteMany({ where: { customerId: memberId } });
        await tx.gymMemberSubscription.deleteMany({ where: { memberId } });
        await tx.gymMemberProfile.deleteMany({ where: { userId: memberId } });
        await tx.user.deleteMany({ where: { id: memberId } });
      }
      for (const [i, p] of PEOPLE.entries()) {
        const start = p.ends === null ? 0 : p.ends - plan.duration;
        const user = await tx.user.create({
          data: { firstName: p.firstName, lastName: LAST, phoneNumber: `091755600${10 + i}`, role: 'CLIENT', tenantId: gym.id },
        });
        await tx.gymMemberProfile.create({
          data: {
            userId: user.id, tenantId: gym.id, role: 'GYM_MEMBER', status: p.status, primaryBranchId: branch.id,
            accessLevel: 'SINGLE_BRANCH', joinedDate: day(start), profileMetadata: { demo: MARK },
          },
        });
        if (p.ends === null) continue;
        const sold = new Date(day(start).getTime() + 2 * 60 * 60 * 1000); // 10 in the morning in Manila
        const sub = await tx.gymMemberSubscription.create({
          data: {
            tenantId: gym.id, branchId: branch.id, memberId: user.id, gymMembershipPlanId: plan.id,
            startDate: day(start), endDate: day(p.ends), price: plan.price, currency: 'PHP', autoRenew: false, createdAt: sold,
            // Frozen is stored as cancelled with this reason (src/modules/gym/passes/pass-changes.ts).
            ...(p.frozen
              ? { status: 'CANCELLED', cancelledAt: new Date(), cancellationReason: 'Pass frozen' }
              : { status: p.ends < 0 ? 'EXPIRED' : 'ACTIVE' }),
          },
        });
        await tx.customerTransaction.create({
          data: {
            tenantId: gym.id, customerId: user.id, gymMemberSubscriptionId: sub.id, amount: plan.price, netAmount: plan.price,
            currency: 'PHP', paymentMethod: 'cash', transactionType: 'PAYMENT', status: 'COMPLETED',
            description: `${plan.name} membership`, createdAt: sold,
          },
        });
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
