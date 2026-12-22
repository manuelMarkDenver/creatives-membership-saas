/**
 * The people, branches and logins a sample place needs so that no page is empty. Everything here is made up.
 *
 * - A gym with sample members (profileMetadata.demo, from prisma/seed-demo.js) also gets a second branch with
 *   members of its own, someone frozen, someone cancelled, someone without a plan, and staff for the late shifts.
 * - A place with sample pay (profileMetadata.demoPay) gets start dates and job titles for who works there.
 *
 * Running it again changes nothing twice: what it makes is found again by profileMetadata.demoKey. Cards given
 * to people by hand stay theirs. Only ever called for demo places, inside the transaction of the reset.
 */
import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { localDateOf } from '../access/hours-report';
import { addDays } from '../pay/pay-periods';
import { hashKioskPin } from '../sync/kiosk-pin';
import type { DemoPay } from './demo-pay';

type Tx = Prisma.TransactionClient;

export interface DemoMeta {
  /** true: a sample member of a gym. DOOR_STATUS: see there. */
  demo?: boolean | string;
  sample?: boolean;
  /** Made by the reset: which one. */
  demoKey?: string;
  jobTitle?: string | null;
  demoPay?: DemoPay;
}
/**
 * Members made by prisma/seed-demo-statuses.js, one per door status, for our test cards: expired, frozen, never
 * bought... A reset leaves them and their passes alone and makes no visits for them, or the door would say
 * something else than they are there to show.
 */
export const DOOR_STATUS = 'door-status';
export const metaOf = (value: Prisma.JsonValue | undefined): DemoMeta =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as DemoMeta) : {};

/** Midnight UTC of a Manila day, as joinedDate is kept. */
export const dayAt = (date: string) => new Date(`${date}T00:00:00.000Z`);

export type MemberKind = 'active' | 'ending' | 'expired' | 'frozen' | 'cancelled' | 'no-plan';

/** Made-up members of the reset. `home`: 1 = the second branch. The rest are from prisma/seed-demo.js. */
const EXTRA_MEMBERS: { key: string; name: [string, string]; home: 0 | 1; kind: MemberKind; card: boolean }[] = [
  { key: 'm1', name: ['Bianca', 'Soriano'], home: 0, kind: 'frozen', card: true },
  { key: 'm2', name: ['Oscar', 'Valdez'], home: 0, kind: 'cancelled', card: false },
  { key: 'm3', name: ['Tina', 'Robles'], home: 0, kind: 'no-plan', card: false },
  { key: 'm4', name: ['Alvin', 'Cordero'], home: 1, kind: 'active', card: true },
  { key: 'm5', name: ['Carla', 'Esteban'], home: 1, kind: 'active', card: true },
  { key: 'm6', name: ['Dennis', 'Padilla-Uy'], home: 1, kind: 'active', card: true },
  { key: 'm7', name: ['Elaine', 'Magno'], home: 1, kind: 'active', card: true },
  { key: 'm8', name: ['Francis', 'Tolentino-Sy'], home: 1, kind: 'active', card: true },
  { key: 'm9', name: ['Gina', 'Alcantara'], home: 1, kind: 'active', card: true },
  { key: 'm10', name: ['Harold', 'Buenaventura'], home: 1, kind: 'ending', card: true },
  { key: 'm11', name: ['Ivy', 'Salonga-Cruz'], home: 1, kind: 'expired', card: true },
  { key: 'm12', name: ['Jonas', 'Evangelista'], home: 1, kind: 'frozen', card: true },
];

const month = (pesos: number): DemoPay => ({ unit: 'MONTH', centavos: pesos * 100 });
const GYM_STAFF: { key: string; name: [string, string]; jobTitle: string; gender: string; pay: DemoPay; flexible?: boolean }[] = [
  { key: 's1', name: ['Paolo', 'Dizon'], jobTitle: 'Coach', gender: 'MALE', pay: month(24_000) },
  { key: 's2', name: ['Liza', 'Ocampo'], jobTitle: 'Front desk', gender: 'FEMALE', pay: { ...month(18_000), cashAdvanceCentavos: 500_00 } },
  { key: 's3', name: ['Ramon', 'Perez'], jobTitle: 'Maintenance', gender: 'MALE', pay: { unit: 'DAY', centavos: 650_00, philhealthCentavos: 178_75 } },
  { key: 's4', name: ['Grace', 'Molina'], jobTitle: 'Front desk, evenings', gender: 'FEMALE', pay: { unit: 'HOUR', centavos: 95_00, philhealthCentavos: 206_25 } },
  { key: 's5', name: ['Dante', 'Abad'], jobTitle: 'Night guard', gender: 'MALE', pay: { unit: 'DAY', centavos: 720_00, philhealthCentavos: 198_00 } },
  { key: 's6', name: ['Celine', 'Vergara'], jobTitle: 'Dance class teacher', gender: 'FEMALE', pay: month(15_000), flexible: true },
];
/** The ones prisma/seed-samples.js gym-staff makes, which have no key. */
const SEEDED_STAFF = ['s1', 's2', 's3'];

/** No phone company has 0900 numbers, so a message can never reach anyone. */
const phone = (n: number) => `0900${String(n).padStart(7, '0')}`;
const SECOND_BRANCH = { name: 'Demo Gym Quezon City', address: 'Quezon City (demo)', dailyWalkInAmount: 80 };
const pick = <T>(list: readonly T[], i: number): T => list[i % list.length];

export interface SampleMember {
  id: string;
  branchId: string;
  kind: MemberKind;
}

export interface SamplePlace {
  tenantId: string;
  /** Has sample members with passes. */
  isGym: boolean;
  members: SampleMember[];
  /** Branches of a gym, the main one first. */
  branches: { id: string; dailyWalkInAmount: number }[];
  owner: { id: string; name: string } | null;
  /** Who takes the payments. */
  desk: string | null;
}

/** Null for a demo place without sample members or sample pay, such as a home: it stays as it is. */
export async function ensureDemoPeople(tx: Tx, tenantId: string, now: Date): Promise<SamplePlace | null> {
  const profiles = await profilesOf(tx, tenantId);
  const hasMembers = profiles.some((p) => p.meta.demo === true);
  const hasPay = profiles.some((p) => p.meta.demoPay);
  if (!hasMembers && !hasPay) return null;

  if (hasMembers) await ensureGym(tx, tenantId, profiles, now);
  if (!hasMembers) await ensureOfficeLogins(tx, tenantId, profiles);
  await workerDetails(tx, await profilesOf(tx, tenantId), now, hasMembers);
  await tx.branch.updateMany({ where: { tenantId, deletedAt: null, address: null }, data: { address: 'Makati City (sample)' } });

  const branches = await liveBranches(tx, tenantId);
  const logins = await tx.user.findMany({
    where: { tenantId, deletedAt: null, role: { in: ['OWNER', 'MANAGER', 'STAFF'] } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, role: true, firstName: true, lastName: true },
  });
  const owner = logins.find((u) => u.role === 'OWNER');
  return {
    tenantId,
    isGym: hasMembers,
    members: hasMembers ? sampleMembers(await profilesOf(tx, tenantId), branches[0]?.id) : [],
    branches,
    owner: owner ? { id: owner.id, name: `${owner.firstName} ${owner.lastName}`.trim() } : null,
    desk: (logins.find((u) => u.role === 'STAFF') ?? owner)?.id ?? null,
  };
}

async function profilesOf(tx: Tx, tenantId: string) {
  const rows = await tx.gymMemberProfile.findMany({
    where: { tenantId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      userId: true, profileMetadata: true, deletedAt: true, primaryBranchId: true, cardStatus: true,
      externalMemberId: true, isStaff: true, flexibleHours: true, gender: true,
      user: { select: { firstName: true, lastName: true, phoneNumber: true, notes: true } },
    },
  });
  return rows.map((r) => ({ ...r, meta: metaOf(r.profileMetadata) }));
}
type Profile = Awaited<ReturnType<typeof profilesOf>>[number];

const liveBranches = (tx: Tx, tenantId: string) =>
  tx.branch.findMany({
    where: { tenantId, deletedAt: null },
    orderBy: [{ isMainBranch: 'desc' }, { createdAt: 'asc' }],
    select: { id: true, dailyWalkInAmount: true },
  });

/** Who has which kind of pass. The seeded ones keep the kind prisma/seed-demo.js gave them, by their place in the list. */
function sampleMembers(profiles: Profile[], mainBranchId: string | undefined): SampleMember[] {
  const seeded = profiles.filter((p) => p.meta.demo === true && !p.meta.demoKey);
  const kindOf = (p: Profile): MemberKind => {
    if (p.meta.demoKey) return EXTRA_MEMBERS.find((m) => m.key === p.meta.demoKey)?.kind ?? 'active';
    const i = seeded.indexOf(p);
    return i < 20 ? 'active' : i < 25 ? 'ending' : 'expired';
  };
  return profiles
    .filter((p) => p.meta.demo === true && !p.isStaff && !p.deletedAt)
    .flatMap((p) => {
      const branchId = p.primaryBranchId ?? mainBranchId;
      return branchId ? [{ id: p.userId, branchId, kind: kindOf(p) }] : [];
    });
}

async function ensureGym(tx: Tx, tenantId: string, profiles: Profile[], now: Date) {
  const [main] = await liveBranches(tx, tenantId);
  if (!main) return;
  const second = await tx.branch.upsert({
    where: { tenantId_name: { tenantId, name: SECOND_BRANCH.name } },
    create: { tenantId, ...SECOND_BRANCH },
    update: { address: SECOND_BRANCH.address, dailyWalkInAmount: SECOND_BRANCH.dailyWalkInAmount, isActive: true, deletedAt: null, deletedBy: null },
    select: { id: true },
  });

  // Sample members deleted while showing the app come back. Never someone who was added by hand.
  const gone = profiles.filter((p) => p.meta.demo === true && !p.isStaff && p.deletedAt).map((p) => p.userId);
  if (gone.length) {
    await tx.gymMemberProfile.updateMany({
      where: { tenantId, userId: { in: gone } },
      data: { deletedAt: null, deletedBy: null, deletionReason: null, deletionNotes: null },
    });
    await tx.user.updateMany({ where: { tenantId, id: { in: gone } }, data: { deletedAt: null, deletedBy: null } });
  }

  const keys = new Set(profiles.flatMap((p) => p.meta.demoKey ?? []));
  const missing = EXTRA_MEMBERS.filter((m) => !keys.has(m.key));
  const oldStaff = profiles.some((p) => p.meta.demoPay && !p.meta.demoKey);
  const staff = GYM_STAFF.filter((s) => !keys.has(s.key) && !(oldStaff && SEEDED_STAFF.includes(s.key)));
  const cards = await freeCards(tx, [
    ...missing.filter((m) => m.card).map((m) => `81${m.key.slice(1).padStart(8, '0')}`),
    ...staff.map((s) => `79${s.key.slice(1).padStart(8, '0')}`),
  ]);
  const codes = new Set(profiles.flatMap((p) => p.externalMemberId ?? []));
  const nextCode = () => {
    let n = 1;
    while (codes.has(String(n).padStart(3, '0'))) n++;
    const code = String(n).padStart(3, '0');
    codes.add(code);
    return code;
  };
  const people = [
    ...missing.map((m) => ({
      key: m.key, name: m.name, branchId: m.home ? second.id : main.id, isStaff: false, flexible: false, gender: null as string | null,
      uid: `81${m.key.slice(1).padStart(8, '0')}`, code: null as string | null, phone: phone(100 + Number(m.key.slice(1))),
      meta: { demo: true, demoKey: m.key } as DemoMeta,
    })),
    ...staff.map((s) => ({
      key: s.key, name: s.name, branchId: main.id, isStaff: true, flexible: !!s.flexible, gender: s.gender as string | null,
      uid: `79${s.key.slice(1).padStart(8, '0')}`, code: nextCode() as string | null, phone: phone(200 + Number(s.key.slice(1))),
      meta: { sample: true, demoKey: s.key, jobTitle: s.jobTitle, demoPay: s.pay } as DemoMeta,
    })),
  ].map((p, i) => ({ ...p, id: randomUUID(), uid: cards.has(p.uid) ? p.uid : null, at: new Date(now.getTime() + i) }));
  if (people.length) {
    await tx.user.createMany({
      data: people.map((p) => ({
        id: p.id, tenantId, role: 'CLIENT' as const, firstName: p.name[0], lastName: p.name[1], phoneNumber: p.phone, createdAt: p.at,
      })),
    });
    await tx.gymMemberProfile.createMany({
      data: people.map((p) => ({
        userId: p.id, tenantId, role: 'GYM_MEMBER' as const, status: 'ACTIVE' as const, primaryBranchId: p.branchId,
        accessLevel: 'SINGLE_BRANCH' as const, isStaff: p.isStaff, flexibleHours: p.flexible, gender: p.gender, externalMemberId: p.code, joinedDate: now,
        cardStatus: p.uid ? ('ACTIVE' as const) : ('NO_CARD' as const), cardUid: p.uid, cardAssignedAt: p.uid ? now : null,
        profileMetadata: p.meta as Prisma.InputJsonObject, createdAt: p.at,
      })),
    });
    const withCard = people.filter((p) => p.uid);
    await tx.inventoryCard.createMany({ data: withCard.map((p) => ({ uid: p.uid!, allocatedGymId: p.branchId, status: 'ASSIGNED' as const })) });
    await tx.card.createMany({ data: withCard.map((p) => ({ uid: p.uid!, gymId: p.branchId, memberId: p.id, type: 'MONTHLY' as const, active: true })) });
  }
  await giveCardsBack(tx, tenantId);

  // The second branch has cards left to give out, and one for walk-ins.
  const spare = Array.from({ length: 5 }, (_, i) => `82${String(i + 1).padStart(8, '0')}`);
  const walkIn = '8300000001';
  const free = await freeCards(tx, [...spare, walkIn]);
  await tx.inventoryCard.createMany({
    data: [...spare, walkIn]
      .filter((uid) => free.has(uid))
      .map((uid) => ({ uid, allocatedGymId: second.id, status: uid === walkIn ? ('ASSIGNED' as const) : ('AVAILABLE' as const) })),
  });
  if (free.has(walkIn)) await tx.card.create({ data: { uid: walkIn, gymId: second.id, type: 'DAILY', active: true } });
}

/** Of these made-up numbers, the ones no place has. */
async function freeCards(tx: Tx, uids: string[]): Promise<Set<string>> {
  const [stock, cards] = await Promise.all([
    tx.inventoryCard.findMany({ where: { uid: { in: uids } }, select: { uid: true } }),
    tx.card.findMany({ where: { uid: { in: uids } }, select: { uid: true } }),
  ]);
  const taken = new Set([...stock, ...cards].map((c) => c.uid));
  return new Set(uids.filter((uid) => !taken.has(uid)));
}

/** Cancelling a pass or turning a card off while showing the app: their own card works again, if it is still theirs. */
async function giveCardsBack(tx: Tx, tenantId: string) {
  const without = (await profilesOf(tx, tenantId)).filter(
    (p) => p.meta.demo === true && !p.isStaff && !p.deletedAt && p.cardStatus !== 'ACTIVE' && EXTRA_MEMBERS.find((m) => m.key === p.meta.demoKey)?.card !== false,
  );
  if (!without.length) return;
  const cards = await tx.card.findMany({
    where: { memberId: { in: without.map((p) => p.userId) }, type: 'MONTHLY', gym: { tenantId } },
    orderBy: { updatedAt: 'desc' },
    select: { uid: true, memberId: true, createdAt: true },
  });
  for (const p of without) {
    const card = cards.find((c) => c.memberId === p.userId);
    if (!card) continue;
    await tx.card.update({ where: { uid: card.uid }, data: { active: true, isReclaimPending: false } });
    await tx.inventoryCard.updateMany({ where: { uid: card.uid }, data: { status: 'ASSIGNED' } });
    await tx.gymMemberProfile.update({
      where: { userId: p.userId },
      data: { cardStatus: 'ACTIVE', cardUid: card.uid, cardAssignedAt: card.createdAt },
    });
  }
}

/**
 * An office made by prisma/seed-samples.js has no logins, so Staff logins would be empty. These two have no
 * password and an address that can't exist (.test), so nobody can sign in with them.
 */
async function ensureOfficeLogins(tx: Tx, tenantId: string, profiles: Profile[]) {
  if (await tx.user.count({ where: { tenantId, role: { in: ['OWNER', 'MANAGER', 'STAFF', 'ACCOUNTANT'] } } })) return;
  const boss = profiles.find((p) => p.meta.demoPay?.locks) ?? profiles[0];
  const login = { tenantId, emailVerified: true, initialPasswordSet: true, emailNotificationsEnabled: false, onboardingCompletedAt: new Date() };
  await tx.user.create({
    data: {
      ...login, role: 'OWNER', firstName: boss.user.firstName, lastName: boss.user.lastName, email: `owner.${tenantId}@example.test`,
      // The PIN of every demo place
      kioskPinHash: hashKioskPin('1111'),
    },
  });
  await tx.user.create({
    data: { ...login, role: 'ACCOUNTANT', firstName: 'Sample', lastName: 'Accountant', email: `accountant.${tenantId}@example.test` },
  });
}

const PAID_BY_THE_HOUR: DemoPay = { unit: 'HOUR', centavos: 115_00, philhealthCentavos: 253_00 };

/** Days ago each one started, by their place in the list. All long before the first sample payday. */
const STARTED = [2190, 1840, 1460, 1130, 760, 430, 210];

/** Start dates always go back; what someone typed in the other fields stays. */
async function workerDetails(tx: Tx, profiles: Profile[], now: Date, isGym: boolean) {
  const today = localDateOf(now);
  const workers = profiles.filter((p) => p.meta.demoPay && !p.deletedAt);
  // Places seeded before there was anyone paid by the hour
  const fourth = workers.filter((p) => !p.flexibleHours)[3];
  if (fourth && !workers.some((p) => p.meta.demoPay?.unit === 'HOUR'))
    await tx.gymMemberProfile.update({
      where: { userId: fourth.userId },
      data: { profileMetadata: { ...fourth.meta, demoPay: { ...PAID_BY_THE_HOUR } } as Prisma.InputJsonObject },
    });
  for (const [i, p] of workers.entries()) {
    const started = dayAt(addDays(today, -pick(STARTED, i) - i * 3));
    const known = isGym ? GYM_STAFF.find((s) => s.name[0] === p.user.firstName && s.name[1] === p.user.lastName) : undefined;
    const jobTitle = p.meta.jobTitle ?? known?.jobTitle;
    await tx.gymMemberProfile.update({
      where: { userId: p.userId },
      data: {
        joinedDate: started,
        ...(p.cardStatus === 'ACTIVE' && { cardAssignedAt: started }),
        ...(!p.gender && known && { gender: known.gender }),
        ...(known && { emergencyContactName: `Sample ${known.name[1]}`, emergencyContactRelation: 'Family', emergencyContactPhone: phone(300 + i) }),
      },
    });
    const details = {
      ...(!p.user.phoneNumber && { phoneNumber: phone(200 + i) }),
      ...(!p.user.notes && jobTitle && { notes: jobTitle }),
    };
    if (Object.keys(details).length) await tx.user.update({ where: { id: p.userId }, data: details });
  }
}
