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
};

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

export type SyncStaff = {
  id: string;
  tenantId: string;
  name: string;
  role: 'OWNER' | 'MANAGER' | 'STAFF';
  pinHash: string;
  disabled: boolean;
};

export type AccessPolicy = {
  cooldownMs: number;
  maxOfflineMs: number;
  /**
   * Tenant add-on. false = every member may only enter their home branch and a card only works at
   * the branch it belongs to (card.branchId === device branch). true = a member's own accessScope applies.
   */
  crossBranchEnabled: boolean;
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
  };
  policy?: Partial<AccessPolicy>;
};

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
};

export type OutboxEvent = {
  id: string;
  type:
    | 'TAP'
    | 'MEMBER_UPSERTED'
    | 'PAYMENT_RECORDED'
    | 'CARD_ASSIGNED'
    | 'CARD_DISABLED'
    | 'DAILY_ENTRY';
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
