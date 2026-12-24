import type { LeaveReason } from '../access/hours-report';
import type { PlaceBilling } from '../billing/place-stop';
import type { PlaceConfig } from '../place-types/place-types';
/**
 * Wire contract with the Android app (mirrors mobile/src/sync/types.ts and mobile/src/domain/types.ts).
 * All timestamps are epoch milliseconds. Change both sides together.
 */

export type AccessScope = 'HOME' | 'ALL' | 'SELECTED';
export type CardStatus = 'AVAILABLE' | 'ASSIGNED' | 'DISABLED';
export type CardType = 'MONTHLY' | 'DAILY' | 'SUPER_ADMIN';

export type SyncBranch = {
  id: string;
  tenantId: string;
  name: string;
  dailyWalkInAmountCents: number;
};

export type SyncMember = {
  id: string;
  tenantId: string;
  homeBranchId: string;
  name: string;
  phone: string | null;
  accessScope: AccessScope;
  allowedBranchIds: string[];
  disabled: boolean;
  createdAt: number;
  updatedAt: number;
  /** Shown without a photo (avatars.ts). null = the plain one. New: older tablets ignore both. */
  avatar: string | null;
  /** Changes with every new photo: ask GET /sync/photos for it. null = no photo. */
  photoVersion: string | null;
  /** Works here: never needs a pass. New: tablets before 0.1.33 ignore it. */
  isStaff: boolean;
  /** No fixed hours. Only sent when true; tablets that don't know it ignore it. */
  flexibleHours?: true;
};

/** GET /sync/photos. `data` is base64; null = nothing to show for this version. */
export type SyncPhoto = { memberId: string; version: string; type: string | null; data: string | null };

export type SyncCard = {
  uid: string;
  tenantId: string;
  branchId: string;
  memberId: string | null;
  status: CardStatus;
  type: CardType;
  updatedAt: number;
};

export type SyncPayment = {
  id: string;
  tenantId: string;
  memberId: string;
  branchId: string;
  deviceId: string | null;
  kind: 'RENEWAL' | 'VOID';
  durationDays: number;
  amountCents: number;
  paidAt: number;
  voidsPaymentId: string | null;
  createdBy: string | null;
};

/** A plan on sale, to sell at the front desk. */
export type SyncPlan = { id: string; name: string; priceCents: number; durationDays: number };

export type SyncStaff = {
  id: string;
  tenantId: string;
  name: string;
  role: 'OWNER' | 'MANAGER' | 'STAFF';
  pinHash: string;
  disabled: boolean;
};

/**
 * Settings → Activities. The whole list is sent on every pull (it is tiny); removed ones as archived.
 * `code` and `kind` are new in v2: tablets from before ignore them.
 */
export type SyncActivity = {
  id: string;
  tenantId: string;
  /** Stable slug ("coffee-break"); never changes on rename. */
  code: string;
  kind: 'DEFAULT' | 'CUSTOM';
  name: string;
  sortOrder: number;
  archived: boolean;
  updatedAt: number;
  /** Changes with every new picture: ask GET /sync/activity-pictures for it. null = none. New in tablet 0.1.32. */
  pictureVersion: string | null;
  /** Names from activity-looks.ts; null = none. New in tablet 0.1.42. */
  icon: string | null;
  color: string | null;
};

/** A break for people who work here. Outside its minutes it is only marked on Hours. */
export type SyncStaffActivity = SyncActivity & { paid: boolean; minMinutes: number | null; maxMinutes: number | null };

/** GET /sync/activity-pictures. `data` is base64; null = nothing to show for this version. */
export type SyncActivityPicture = { activityId: string; version: string; type: string | null; data: string | null };

export type AccessPolicy = {
  cooldownMs: number;
  maxOfflineMs: number;
  /**
   * Tenant add-on. false = every member may only enter their home branch and a card only works at
   * the branch it belongs to (card.branchId === device branch). true = a member's own accessScope applies.
   */
  crossBranchEnabled: boolean;
  /**
   * The place's people never expire (place type with no money, e.g. office or home): the tablet
   * lets them in without a pass. Missing (servers before place types) = false.
   */
  ignoreExpiry?: boolean;
};

export type PullResult = {
  serverTime: number;
  nextCursor: string;
  hasMore: boolean;
  changes: {
    branches: SyncBranch[];
    staff: SyncStaff[];
    members: SyncMember[];
    cards: SyncCard[];
    payments: SyncPayment[];
    /**
     * CUSTOM activities only (the menu), full list every time (not only changes). Missing on servers
     * older than activities. IN / OUT are never in here: a 0.1.23 tablet would show them as menu buttons.
     */
    activities: SyncActivity[];
    /**
     * Staff breaks, removed ones as archived: full list every time, whatever the activities switch says.
     * Empty where nobody works shifts. Apart from `activities`: tablets up to 0.1.33 show those to members.
     */
    staffActivities: SyncStaffActivity[];
    /** IN and OUT (kind DEFAULT, codes "in" / "out") with their current names. Missing on servers before v2. */
    activityDefaults: SyncActivity[];
    /** Plans on sale and members with a frozen pass: full lists every time. New in tablet 0.1.29. */
    plans: SyncPlan[];
    frozenMemberIds: string[];
  };
  policy?: Partial<AccessPolicy>;
  /** The place's type with its feature switches, resolved (resolvePlaceConfig). Missing on servers before place types. */
  placeType?: PlaceConfig;
  /**
   * What the place's own plan with Tap1k allows, on every pull: null = free of charge (never stops, no
   * limit). Missing on older servers, or when it could not be worked out: keep the last one.
   */
  placeBilling?: PlaceBilling | null;
  /** The place shows photos on its tablets. false: they delete their copies. Missing on older servers. */
  showPhotos?: boolean;
  /** What the branch's other tablets uploaded. Only for tablets that ask (`others`). */
  others?: OtherTaps;
  /** The website waits for a card tap at this branch until then (ms). null = it doesn't. */
  cardWaitUntil?: number | null;
  /** Times corrected on the website. Only for tablets that ask (`fixes`: the version they have). */
  fixes?: WebFixes;
};

/** `next` goes back as `others` with the next pull. */
export type OtherTaps = { taps: HistoryTap[]; activities: HistoryActivity[]; next: string };

export type TapPayload = {
  id: string;
  tenantId: string;
  branchId: string;
  deviceId: string;
  cardUid: string;
  memberId: string | null;
  result: string;
  reason: string;
  tappedAt: number;
  deviceWallClockAt: number;
  /** An OUT by someone leaving before the end of their shift. Older tablets leave it out; an unknown one is dropped. */
  leaveReason?: LeaveReason;
};

/**
 * A person who is IN started or ended an activity on the tablet. They stay IN either way: this is
 * not an IN/OUT tap and never changes the IN/OUT alternation on the Hours page.
 */
export type ActivityPayload = {
  id: string;
  tenantId: string;
  branchId: string;
  deviceId: string;
  cardUid: string;
  memberId: string;
  activityId: string;
  /** Stable code (v2 tablets). Older tablets don't send it; the server fills it in from the activity. */
  activityCode?: string | null;
  /** Name at the time of the tap, kept in the event so a later rename doesn't rewrite history. */
  activityName: string;
  action: 'START' | 'END';
  at: number;
  deviceWallClockAt: number;
};

/** An owner or manager changed the activity list on the tablet (0.1.32). Only what changed is sent. */
export type ActivitySavedPayload = {
  /** Made by the tablet for a new one. */
  id: string;
  isNew: boolean;
  name?: string;
  /** true = removed, false = brought back. */
  archived?: boolean;
  /** Names from activity-looks.ts; null = none. Since tablet 0.1.43. An icon takes the picture's place. */
  icon?: string | null;
  color?: string | null;
  /** Only null: take the picture away. */
  picture?: null;
  staffId: string;
};

export type OutboxEvent = {
  id: string;
  type:
    | 'TAP'
    | 'MEMBER_UPSERTED'
    | 'PAYMENT_RECORDED'
    | 'CARD_ASSIGNED'
    | 'CARD_DISABLED'
    | 'DAILY_ENTRY'
    | 'ACTIVITY'
    | 'ACTIVITY_SAVED';
  entityId: string;
  createdAt: number;
  deviceCreatedAt: number;
  payload: any;
};

export type PushResult = {
  serverTime: number;
  accepted: string[];
  rejected: { id: string; code: string; message: string }[];
};

export const MAX_PUSH_BATCH = 500;
export const DEFAULT_POLICY: Omit<AccessPolicy, 'crossBranchEnabled'> = {
  cooldownMs: 3_000,
  maxOfflineMs: 72 * 60 * 60 * 1000,
};

/** GET /sync/history: a tap of the last 30 days, for a tablet that was just paired. */
export type HistoryTap = {
  id: string;
  cardUid: string;
  memberId: string | null;
  result: string;
  reason: string | null;
  at: number;
};

export type HistoryActivity = {
  id: string;
  cardUid: string;
  memberId: string;
  activityId: string;
  activityCode: string | null;
  activityName: string;
  action: 'START' | 'END';
  at: number;
};

/** Newest first. `nextBefore`: pass it back as ?before= for older ones; null = that was all. */
export type HistoryPage = { taps: HistoryTap[]; activities: HistoryActivity[]; nextBefore: string | null };

/**
 * A tap or activity time as the website left it. `id` is the tablet's own for one that was tapped (this
 * takes its place), or a new one for a time added on the website. `at` null = cancelled.
 */
export type WebFix = {
  id: string;
  kind: 'TAP' | 'ACTIVITY_START' | 'ACTIVITY_END';
  memberId: string;
  at: number | null;
  activityId: string | null;
  activityCode: string | null;
  activityName: string | null;
};

/** `list` is all of them, and left out when the tablet already has this version. */
export type WebFixes = { version: string; list?: WebFix[] };
