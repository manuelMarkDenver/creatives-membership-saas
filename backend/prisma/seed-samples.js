/**
 * Sample places for showing Staff pay, with taps and payroll that "Reset demo data" can always rebuild.
 *
 *   node prisma/seed-samples.js office [--production]           "<office> (sample)": the people of .secrets/office.json
 *                                                               with made-up cards (78xxxxxxxx) and made-up pay. No logins.
 *   node prisma/seed-samples.js office --remove [--production]  takes it away again
 *   node prisma/seed-samples.js gym-staff [--production]        fills the demo gym: staff, second branch, payments, payroll
 *
 * Only ever touches places flagged isDemo. The real office is another place and is never read or written.
 * Names come from the private file, never from this public repo.
 */
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
require('ts-node').register({
  transpileOnly: true,
  compilerOptions: { module: 'commonjs', moduleResolution: 'node', resolvePackageJsonExports: false },
});
const { PrismaService } = require('../src/core/prisma/prisma.service');
const { OfficialRatesService } = require('../src/modules/official-rates/official-rates.service');
const { PayBenefitsService } = require('../src/modules/pay/pay-benefits.service');
const { PayPremiumsService } = require('../src/modules/pay/pay-premiums.service');
const { PayTaxService } = require('../src/modules/pay/pay-tax.service');
const { PayService } = require('../src/modules/pay/pay.service');
const { PayThirteenthService } = require('../src/modules/pay/pay-thirteenth.service');
const { WorkDaysService } = require('../src/modules/work-days/work-days.service');
const { DemoService } = require('../src/modules/demo/demo.service');
const { ensureDefaultActivities, DEFAULT_STAFF_BREAKS } = require('../src/modules/activities/activity-defaults');
const { ensureBilling } = require('../src/modules/billing/billing-records');

const args = process.argv.slice(2);
const PRODUCTION = args.includes('--production');
const REMOVE = args.includes('--remove');
const what = args.find((a) => !a.startsWith('--'));
const stop = (message) => {
  console.error(`${message} Nothing done.`);
  process.exit(1);
};
const host = (() => {
  try {
    return new URL(process.env.DIRECT_URL || '').hostname; // the one Prisma uses (schema.prisma)
  } catch {
    return '';
  }
})();
const isLocal = ['localhost', '127.0.0.1', '::1', '[::1]', 'postgres'].includes(host);
if (!host) stop('DIRECT_URL is missing.');
if (!isLocal && !PRODUCTION) stop(`DIRECT_URL points at "${host}". Use --production for the live database.`);
if (isLocal && PRODUCTION) stop('--production given but DIRECT_URL is local.');
if (!['office', 'gym-staff'].includes(what) || (REMOVE && what !== 'office')) stop('Say "office" or "gym-staff".');

const prisma = new PrismaService();
const premiums = new PayPremiumsService(prisma, new WorkDaysService(prisma));
const pay = new PayService(prisma, new PayBenefitsService(prisma, new OfficialRatesService(prisma)), premiums, new PayTaxService(prisma));
const demo = new DemoService(prisma, pay, premiums, new PayThirteenthService(prisma, pay));

const started = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);
const month = (pesos, more = {}) => ({ unit: 'MONTH', centavos: pesos * 100, ...more });
const day = (pesos, more = {}) => ({ unit: 'DAY', centavos: pesos * 100, ...more });
const hour = (pesos, more = {}) => ({ unit: 'HOUR', centavos: pesos * 100, ...more });
// Made-up pay, by place in the file: the first two are the bosses.
const OFFICE_PAY = [
  month(60_000, { locks: true }), month(80_000), month(28_000), month(24_000, { cashAdvanceCentavos: 500_00 }),
  month(21_000), hour(115, { philhealthCentavos: 253_00 }), day(750, { philhealthCentavos: 206_25 }),
];

// Shown to customers with made-up pay, so the first person doesn't keep the name in the file.
const FIRST = { firstName: 'Helen', lastName: 'Reyes' };

async function addWorker(tx, tenantId, branchId, i, p) {
  const uid = p.uid;
  const user = await tx.user.create({ data: { firstName: p.firstName, lastName: p.lastName, role: 'CLIENT', tenantId } });
  await tx.gymMemberProfile.create({
    data: {
      userId: user.id, tenantId, role: 'GYM_MEMBER', status: 'ACTIVE', primaryBranchId: branchId, accessLevel: 'SINGLE_BRANCH',
      isStaff: p.isStaff ?? false, flexibleHours: p.flexible ?? false, joinedDate: started, gender: p.gender ?? null,
      externalMemberId: String(i + 1).padStart(3, '0'), cardStatus: 'ACTIVE', cardUid: uid, cardAssignedAt: started,
      profileMetadata: { sample: true, jobTitle: p.jobTitle ?? null, demoPay: p.pay },
    },
  });
  await tx.gymUserBranch.create({ data: { userId: user.id, branchId, tenantId, accessLevel: 'READ_ONLY' } });
  await tx.inventoryCard.create({ data: { uid, allocatedGymId: branchId, status: 'ASSIGNED' } });
  await tx.card.create({ data: { uid, gymId: branchId, memberId: user.id, type: 'MONTHLY', active: true } });
}

const report = async (name, tenantId) => {
  const r = await demo.reset(tenantId);
  console.log(`${name} ${PRODUCTION ? '(LIVE)' : '(local)'}: ${r.people} people, ${r.created.taps} taps and ${r.created.activityEvents} break times from ${r.from} to ${r.to}, ${r.lockedPeriods} pay periods locked.`);
  if (r.holidaysToConfirm.length) console.log(`The holidays of ${r.holidaysToConfirm.join(' and ')} are not confirmed (super admin, Holidays), so they pay nothing here. Confirm them and reset again.`);
};

async function office() {
  const file = process.env.OFFICE_FILE || path.resolve(__dirname, '../../.secrets/office.json');
  if (!fs.existsSync(file)) stop(`Missing ${file}.`);
  const OFFICE = JSON.parse(fs.readFileSync(file, 'utf8'));
  const slug = `${OFFICE.slug}-sample`;
  const name = `${OFFICE.placeName} (sample)`;
  const cards = OFFICE.people.map((_, i) => `78${String(i + 1).padStart(8, '0')}`);

  const old = await prisma.tenant.findUnique({ where: { slug }, select: { id: true, isDemo: true } });
  if (old && !old.isDemo) throw new Error(`"${slug}" is not a demo place. Nothing done.`);
  if (!old && REMOVE) return console.log(`"${name}" isn't there. Nothing done.`);
  if (!old && (await prisma.inventoryCard.count({ where: { uid: { in: cards } } })))
    throw new Error('The made-up card numbers are in use at another place. Nothing done.');

  const tenantId = await prisma.$transaction(
    async (tx) => {
      if (old) {
        const where = { tenantId: old.id };
        const users = (await tx.user.findMany({ where, select: { id: true } })).map((u) => u.id);
        const branches = { in: (await tx.branch.findMany({ where, select: { id: true } })).map((b) => b.id) };
        await tx.payRecordLine.deleteMany({ where: { record: where } });
        await tx.payRecord.deleteMany({ where });
        await tx.payThirteenthLine.deleteMany({ where: { payment: where } });
        await tx.payThirteenthPayment.deleteMany({ where });
        await tx.eventCorrection.deleteMany({ where });
        await tx.syncEvent.deleteMany({ where });
        await tx.memberAuditLog.deleteMany({ where: { memberId: { in: users } } });
        await tx.event.deleteMany({ where: { gymId: branches } });
        await tx.card.deleteMany({ where: { gymId: branches } });
        await tx.inventoryCard.deleteMany({ where: { allocatedGymId: branches } });
        await tx.gymMemberProfile.deleteMany({ where });
        await tx.gymUserBranch.deleteMany({ where });
        await tx.activity.deleteMany({ where });
        await tx.tenant.delete({ where: { id: old.id } });
        await tx.user.deleteMany({ where: { id: { in: users } } });
      }
      if (REMOVE) return null;
      const { id } = await tx.tenant.create({
        data: {
          name, slug, category: 'GYM', placeType: 'office', status: 'ACTIVE', isDemo: true,
          featureOverrides: { hours: true, staffPay: true },
          adminEmailRecipients: [], onboardingCompletedAt: new Date(), ownerPasswordChanged: true,
          emailNotificationsEnabled: false, welcomeEmailEnabled: false, adminAlertEmailEnabled: false,
        },
      });
      const branch = await tx.branch.create({
        data: { tenantId: id, name: OFFICE.branchName || 'Main office', isMainBranch: true, dailyWalkInAmount: 0 },
      });
      await ensureDefaultActivities(tx, id);
      await tx.activity.createMany({
        data: DEFAULT_STAFF_BREAKS.map((b, i) => ({ ...b, tenantId: id, kind: 'CUSTOM', forStaff: true, sortOrder: i })),
      });
      for (const [i, p] of OFFICE.people.entries())
        await addWorker(tx, id, branch.id, i, { ...p, ...(i === 0 && FIRST), uid: cards[i], flexible: i < 2, pay: OFFICE_PAY[i] ?? month(18_000) });
      await ensureBilling(tx, id, new Date()); // demo places are free
      return id;
    },
    { timeout: 120_000, maxWait: 20_000 },
  );
  if (!tenantId) return console.log(`Removed "${name}".`);
  await report(name, tenantId);
}

async function gymStaff() {
  const gym = await prisma.tenant.findUnique({ where: { slug: 'gymbosslab-demo' }, include: { branches: true } });
  if (!gym?.isDemo) throw new Error('The demo gym is not there. Nothing done.');
  if (!(await prisma.gymMemberProfile.count({ where: { tenantId: gym.id, isStaff: true, deletedAt: null } }))) {
    const branch = gym.branches.find((b) => b.isMainBranch) ?? gym.branches[0];
    const people = [
      { firstName: 'Paolo', lastName: 'Dizon', jobTitle: 'Coach', pay: month(24_000) },
      { firstName: 'Liza', lastName: 'Ocampo', jobTitle: 'Front desk', pay: month(18_000, { cashAdvanceCentavos: 500_00 }) },
      { firstName: 'Ramon', lastName: 'Perez', jobTitle: 'Maintenance', pay: day(650, { philhealthCentavos: 178_75 }) },
    ];
    await prisma.$transaction(
      async (tx) => {
        for (const [i, p] of people.entries())
          await addWorker(tx, gym.id, branch.id, i, { ...p, isStaff: true, uid: `79${String(i + 1).padStart(8, '0')}` });
        if (!(await tx.activity.count({ where: { tenantId: gym.id, forStaff: true } })))
          await tx.activity.createMany({
            data: DEFAULT_STAFF_BREAKS.map((b, i) => ({ ...b, tenantId: gym.id, kind: 'CUSTOM', forStaff: true, sortOrder: i })),
          });
      },
      { timeout: 60_000, maxWait: 20_000 },
    );
  }
  await report(gym.name, gym.id);
}

(what === 'office' ? office() : gymStaff())
  .catch((e) => {
    console.error(e.message || e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
