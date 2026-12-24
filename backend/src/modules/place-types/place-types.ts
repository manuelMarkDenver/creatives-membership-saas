/**
 * Place types: the one list of kinds of place Tap1k serves, and what each one gets.
 *
 * This file is the source of truth. The web gets the resolved definition from
 * GET /place-types (and /place-types/current); the tablet gets it on every sync pull.
 * Neither keeps its own copy beyond a fallback for when the server hasn't answered yet.
 *
 * To add a kind of place, add one PLACE_TYPES entry. Every widget key must be in DASHBOARD_WIDGETS
 * (place-types.spec.ts checks this).
 *
 * The 31 kinds come from the "Tap access beyond gyms" study (the same keys as the login page's
 * ?for=<key> slides), plus `home` (household / family) and `general` (neutral default).
 */

import { ADD_ON_FEATURE_KEYS, ADD_ONS, type AddOnFeatureKey } from './feature-list';

/** How the place charges its people. NONE: the place pays Tap1k; its people never pay and never expire. */
export type MemberBilling = 'PASSES' | 'NONE';

export type PlaceGroupKey =
  | 'pay-for-access'
  | 'class-packs'
  | 'per-hour'
  | 'time-clock'
  | 'attendance'
  | 'home-and-dorm'
  | 'general';

export const PLACE_GROUPS: { key: PlaceGroupKey; label: string }[] = [
  { key: 'pay-for-access', label: 'Pay for access' },
  { key: 'class-packs', label: 'Class packs' },
  { key: 'per-hour', label: 'Per hour' },
  { key: 'time-clock', label: 'Time clock' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'home-and-dorm', label: 'Home and dorm' },
  { key: 'general', label: 'General' },
];

/** Paid add-ons (feature-list.ts) are features too: off at every kind of place until a super admin turns one on. */
export interface PlaceFeatures extends Record<AddOnFeatureKey, boolean> {
  /** Membership plans (web). */
  plans: boolean;
  /** Walk-in day cards and the Daily page. */
  walkIns: boolean;
  /** Revenue cards and payment screens. */
  revenue: boolean;
  /** People can expire (Expired on the tablet, access denied after the end date). */
  expiry: boolean;
  /** Hours page (first in, last out). */
  hours: boolean;
  /** Activity buttons on the tablet (Meeting, Sleep...). */
  activities: boolean;
  /** Staff tap in and out for their hours, apart from the place's own people. Needs `hours`. */
  staffHours: boolean;
}

/**
 * Dashboard widgets the web knows how to draw. The gym ones are today's owner dashboard,
 * unchanged; the presence ones are for places that track who is in, not money.
 */
export const DASHBOARD_WIDGETS = [
  'business-overview',
  'analytics',
  'branch-overview',
  'in-now',
  'today',
  'week-hours',
  'missing-tap-outs',
] as const;
export type DashboardWidgetKey = (typeof DASHBOARD_WIDGETS)[number];

export interface PlaceWords {
  /** One person: Member, Employee, Student, Family member, Resident... */
  person: string;
  /** Many people: Members, Employees... */
  people: string;
  /** Tap in / tap out. The place's own IN / OUT names (Settings → Activities → Defaults) win over these. */
  in: string;
  out: string;
}

export interface PlaceTypeDefinition {
  key: string;
  label: string;
  group: PlaceGroupKey;
  words: PlaceWords;
  memberBilling: MemberBilling;
  features: PlaceFeatures;
  dashboard: DashboardWidgetKey[];
  /** What this kind of place would need that Tap1k doesn't have yet (shown as "not available"). */
  notAvailable: string[];
}

const GYM_DASHBOARD: DashboardWidgetKey[] = [
  'business-overview',
  'analytics',
  'branch-overview',
];
const PRESENCE_DASHBOARD: DashboardWidgetKey[] = [
  'in-now',
  'today',
  'week-hours',
  'missing-tap-outs',
];
const PER_HOUR_DASHBOARD: DashboardWidgetKey[] = [
  'in-now',
  'today',
  ...GYM_DASHBOARD,
];

const ADD_ONS_OFF = Object.fromEntries(
  ADD_ON_FEATURE_KEYS.map((k) => [k, false]),
) as Record<AddOnFeatureKey, boolean>;

const PASSES: PlaceFeatures = {
  plans: true,
  walkIns: false,
  revenue: true,
  expiry: true,
  hours: true,
  // People who pay to get in just tap in and out. A super admin can switch activities on for a place.
  activities: false,
  staffHours: true,
  ...ADD_ONS_OFF,
};
const PASSES_WALK_INS: PlaceFeatures = { ...PASSES, walkIns: true };
const NO_MONEY: PlaceFeatures = {
  plans: false,
  walkIns: false,
  revenue: false,
  expiry: false,
  hours: true,
  activities: true,
  // An office's own people are the staff already.
  staffHours: false,
  ...ADD_ONS_OFF,
};
/** Places with staff besides the people they are for. */
const NO_MONEY_STAFF: PlaceFeatures = { ...NO_MONEY, staffHours: true };

const w = (person: string, people: string): PlaceWords => ({
  person,
  people,
  in: 'In',
  out: 'Out',
});
const MEMBERS = w('Member', 'Members');
const STUDENTS = w('Student', 'Students');
const EMPLOYEES = w('Employee', 'Employees');
const WORKERS = w('Worker', 'Workers');
const RESIDENTS = w('Resident', 'Residents');
const PLAYERS = w('Player', 'Players');

type Entry = Omit<PlaceTypeDefinition, 'key'>;

const payForAccess = (
  label: string,
  words: PlaceWords,
  features = PASSES,
  notAvailable: string[] = [],
): Entry => ({
  label,
  group: 'pay-for-access',
  words,
  memberBilling: 'PASSES',
  features,
  dashboard: GYM_DASHBOARD,
  notAvailable,
});
const classPacks = (
  label: string,
  words: PlaceWords,
  notAvailable: string[],
): Entry => ({
  label,
  group: 'class-packs',
  words,
  memberBilling: 'PASSES',
  features: PASSES,
  dashboard: GYM_DASHBOARD,
  notAvailable,
});
const perHour = (
  label: string,
  words: PlaceWords,
  features: PlaceFeatures,
  notAvailable: string[],
): Entry => ({
  label,
  group: 'per-hour',
  words,
  memberBilling: 'PASSES',
  features,
  dashboard: PER_HOUR_DASHBOARD,
  notAvailable,
});
const noMoney = (
  group: 'time-clock' | 'attendance' | 'home-and-dorm',
  label: string,
  words: PlaceWords,
  notAvailable: string[] = [],
  features = NO_MONEY,
): Entry => ({
  label,
  group,
  words,
  memberBilling: 'NONE',
  features,
  dashboard: PRESENCE_DASHBOARD,
  notAvailable,
});

const VISIT_PACKS = 'Visit packs (count classes or sessions, not days)';
const PER_HOUR_CHARGING = 'Per-hour charging';
const GATE_HARDWARE = 'Gate or barrier hardware';

/** In the study's order, then home and general. */
const ENTRIES: [string, Entry][] = [
  // Fitness and sports
  // Gyms start with the Staff pay add-on on, while it is free. Look at this again before charging for it.
  [
    'gym',
    payForAccess('Gym', MEMBERS, { ...PASSES_WALK_INS, staffPay: true }),
  ],
  ['martial-arts', payForAccess('Martial arts / boxing gym', MEMBERS, PASSES_WALK_INS)],
  ['crossfit', classPacks('CrossFit / training box', MEMBERS, [VISIT_PACKS])],
  ['dance', classPacks('Dance studio', STUDENTS, [VISIT_PACKS])],
  [
    'yoga',
    classPacks('Yoga / pilates studio', STUDENTS, [
      VISIT_PACKS,
      'Class booking',
    ]),
  ],
  ['pool', payForAccess('Swimming pool', MEMBERS, PASSES_WALK_INS)],
  ['climbing', payForAccess('Climbing gym', MEMBERS, PASSES_WALK_INS)],
  [
    'courts',
    perHour('Courts (badminton, pickleball)', PLAYERS, PASSES, [
      PER_HOUR_CHARGING,
      'Court booking',
    ]),
  ],
  ['sports-club', payForAccess('Sports club / league', MEMBERS)],
  // Study and work
  [
    'study-hub',
    perHour('Study hub', STUDENTS, PASSES_WALK_INS, [PER_HOUR_CHARGING]),
  ],
  [
    'coworking',
    payForAccess('Coworking space', MEMBERS, PASSES_WALK_INS, [
      'Meeting room booking',
    ]),
  ],
  ['review-center', payForAccess('Review center', STUDENTS)],
  [
    'tutorial',
    classPacks('Tutorial / learning center', STUDENTS, [
      VISIT_PACKS,
      'Parent text messages',
    ]),
  ],
  ['library', payForAccess('Library', w('Card holder', 'Card holders'))],
  // Workplaces
  [
    'office',
    noMoney('time-clock', 'Office', EMPLOYEES, [
      'Late, undertime and overtime counts',
    ]),
  ],
  [
    'staff-shifts',
    noMoney('time-clock', 'Clinic / shop (staff shifts)', EMPLOYEES, [
      'Shift times and late counts',
    ]),
  ],
  [
    'construction',
    noMoney('time-clock', 'Construction site / warehouse', WORKERS, [
      'Longer offline limit',
    ]),
  ],
  [
    'farm',
    noMoney('time-clock', 'Farm / plantation', WORKERS, [
      'Longer offline limit',
    ]),
  ],
  // Homes
  [
    'dorm',
    noMoney(
      'home-and-dorm',
      'Dorm / boarding house',
      RESIDENTS,
      ['Visitor log'],
      NO_MONEY_STAFF,
    ),
  ],
  [
    'subdivision',
    noMoney(
      'home-and-dorm',
      'Subdivision gate',
      RESIDENTS,
      [GATE_HARDWARE, 'Vehicle readers'],
      NO_MONEY_STAFF,
    ),
  ],
  ['condo', payForAccess('Condo amenities', RESIDENTS)],
  // Schools
  [
    'school',
    noMoney(
      'attendance',
      'Private school / daycare',
      STUDENTS,
      ['Parent text messages'],
      NO_MONEY_STAFF,
    ),
  ],
  ['driving-school', classPacks('Driving school', STUDENTS, [VISIT_PACKS])],
  // Health
  [
    'therapy',
    classPacks('Therapy / rehab clinic', w('Patient', 'Patients'), [
      VISIT_PACKS,
    ]),
  ],
  [
    'community-center',
    noMoney(
      'attendance',
      'Senior / community center',
      MEMBERS,
      [],
      NO_MONEY_STAFF,
    ),
  ],
  // Leisure
  [
    'resort',
    payForAccess('Resort / beach club', w('Guest', 'Guests'), PASSES_WALK_INS),
  ],
  [
    'billiards',
    perHour('Billiard hall / game center', PLAYERS, PASSES_WALK_INS, [
      'Per-hour charging per table',
    ]),
  ],
  [
    'parking',
    payForAccess(
      'Monthly parking',
      w('Pass holder', 'Pass holders'),
      PASSES,
      [GATE_HARDWARE, 'Vehicle readers'],
    ),
  ],
  [
    'internet-cafe',
    perHour('Internet cafe', w('Customer', 'Customers'), PASSES_WALK_INS, [
      'PC timer software',
    ]),
  ],
  // Community
  ['church', noMoney('attendance', 'Church / organization', MEMBERS)],
  [
    'events',
    payForAccess(
      'Season-pass events',
      w('Pass holder', 'Pass holders'),
      PASSES,
      ['Counting single events'],
    ),
  ],
  // Not in the study's 31: the household trial, and the neutral default.
  [
    'home',
    noMoney(
      'home-and-dorm',
      'Home / family',
      w('Family member', 'Family members'),
    ),
  ],
  [
    'general',
    {
      ...payForAccess('General', w('Person', 'People'), {
        ...PASSES_WALK_INS,
        activities: true, // could be any kind of place
        staffHours: false,
      }),
      group: 'general',
    },
  ],
];

export const PLACE_TYPES: PlaceTypeDefinition[] = ENTRIES.map(([key, e]) => ({
  key,
  ...e,
}));

export const PLACE_TYPE_KEYS = PLACE_TYPES.map((t) => t.key);

export const DEFAULT_PLACE_TYPE = 'general';

const BY_KEY = new Map(PLACE_TYPES.map((t) => [t.key, t]));

export function isPlaceTypeKey(key: unknown): key is string {
  return typeof key === 'string' && BY_KEY.has(key);
}

/** The definition of a place type. Unknown or missing keys fall back to `general`. */
export function resolvePlaceType(
  key: string | null | undefined,
): PlaceTypeDefinition {
  return (
    BY_KEY.get(key ?? '') ??
    (BY_KEY.get(DEFAULT_PLACE_TYPE) as PlaceTypeDefinition)
  );
}

/** Old category -> place type (the migration does the same in SQL). */
export function placeTypeForCategory(
  category: string | null | undefined,
): string {
  return category === 'GYM' ? 'gym' : DEFAULT_PLACE_TYPE;
}

/** Features that come with the kind of place. */
export const BASE_FEATURE_KEYS = [
  'plans',
  'walkIns',
  'revenue',
  'expiry',
  'hours',
  'activities',
  'staffHours',
] as const;
export type BaseFeatureKey = (typeof BASE_FEATURE_KEYS)[number];
export type FeatureKey = BaseFeatureKey | AddOnFeatureKey;
export const FEATURE_KEYS: readonly FeatureKey[] = [
  ...BASE_FEATURE_KEYS,
  ...ADD_ON_FEATURE_KEYS,
];

/** Features that are about money: always off when the type's memberBilling is NONE. */
export const MONEY_FEATURES: FeatureKey[] = [
  'plans',
  'walkIns',
  'revenue',
  'expiry',
];

/** Features that can't work without another one: off while that one is off. */
export const FEATURE_NEEDS: Partial<Record<FeatureKey, FeatureKey>> = {
  staffHours: 'hours',
  ...Object.fromEntries(
    ADD_ONS.filter((a) => a.storedIn === 'feature' && a.needs).map((a) => [a.key, a.needs]),
  ),
};

/** Per-place switches on top of the type (Tenant.featureOverrides). Only the keys set override. */
export type FeatureOverrides = Partial<PlaceFeatures>;

/** Widgets that need a feature: hidden when it is off. */
const WIDGET_NEEDS: Partial<Record<DashboardWidgetKey, FeatureKey>> = {
  analytics: 'revenue',
  'in-now': 'hours',
  today: 'hours',
  'week-hours': 'hours',
  'missing-tap-outs': 'hours',
};

/** What a place actually gets: its type, with the place's own feature switches applied. */
export interface PlaceConfig extends PlaceTypeDefinition {
  /** The type's features before the place's switches (for "Reset to type defaults"). */
  typeFeatures: PlaceFeatures;
  /** The switches this place has that differ from its type. */
  overrides: FeatureOverrides;
}

/** Keeps only known feature keys with boolean values. Anything else (null, junk JSON) is dropped. */
export function cleanFeatureOverrides(raw: unknown): FeatureOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: FeatureOverrides = {};
  for (const k of FEATURE_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

/** Only the add-ons among a place's switches: what stays when its features go back to the usual ones. */
export function addOnOverrides(raw: unknown): FeatureOverrides {
  const all = cleanFeatureOverrides(raw);
  return Object.fromEntries(
    ADD_ON_FEATURE_KEYS.filter((k) => k in all).map((k) => [k, all[k]]),
  );
}

/**
 * THE resolver: the place's type merged with its feature overrides. Everything that reads features
 * (access check, tenant API, sync pull, web menu and dashboard) goes through this.
 * memberBilling is the type's and can't be overridden: with NONE, money features stay off whatever
 * the overrides say.
 */
export function resolvePlaceConfig(
  placeType: string | null | undefined,
  featureOverrides?: unknown,
): PlaceConfig {
  const type = resolvePlaceType(placeType);
  const overrides = cleanFeatureOverrides(featureOverrides);
  const features: PlaceFeatures = { ...type.features, ...overrides };
  if (type.memberBilling === 'NONE')
    for (const k of MONEY_FEATURES) features[k] = false;
  const missingNeed = (k: FeatureKey) => {
    const need = FEATURE_NEEDS[k];
    return !!need && !features[need];
  };
  for (const k of FEATURE_KEYS) if (missingNeed(k)) features[k] = false;
  const effective: FeatureOverrides = {};
  for (const k of FEATURE_KEYS) {
    if (missingNeed(k)) continue; // off because the other one is, not by its own switch
    if (features[k] !== type.features[k]) effective[k] = features[k];
  }
  return {
    ...type,
    features,
    dashboard: type.dashboard.filter((wk) => {
      const need = WIDGET_NEEDS[wk];
      return !need || features[need];
    }),
    typeFeatures: type.features,
    overrides: effective,
  };
}

/** People of this place never expire (no money, or expiry switched off): access never checks expiry. */
export function ignoresExpiry(
  placeType: string | null | undefined,
  featureOverrides?: unknown,
): boolean {
  return !resolvePlaceConfig(placeType, featureOverrides).features.expiry;
}
