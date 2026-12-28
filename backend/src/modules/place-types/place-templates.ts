/**
 * The four groups of places. A group is the template for scope and limits: who pays, the price
 * group, how many branches, and which features don't match. Every kind of place (place-types.ts)
 * is in one of them; only `general` is in none, and has 'other'.
 */
import type { AddOnKey } from './feature-list';
import type { BaseFeatureKey, MemberBilling } from './place-types';
import type { PriceGroupKey } from './price-groups';

export type PlaceTemplateKey = 'memberships' | 'workplaces' | 'communities' | 'households' | 'other';

/** A switch position that doesn't match the group. It only informs: a super admin can still choose it. */
export interface Misfit {
  /** The position that doesn't match: true = on, false = off. */
  when: boolean;
  why: string;
}

export interface PlaceTemplate {
  label: string;
  /** PASSES: people pay the place. NONE: nobody does, so the payment features stay locked. */
  memberBilling: MemberBilling;
  priceGroup: PriceGroupKey;
  /** null = no maximum. */
  maxBranches: number | null;
  misfits: Partial<Record<BaseFeatureKey | AddOnKey, Misfit>>;
}

const HOURS_ARE_THE_POINT: Misfit = {
  when: false,
  why: 'Who is in, and since when, is the main thing at this kind of place. Without it the dashboard is empty.',
};

export const PLACE_TEMPLATES: Record<PlaceTemplateKey, PlaceTemplate> = {
  memberships: {
    label: 'Memberships',
    memberBilling: 'PASSES',
    priceGroup: 'bands',
    maxBranches: null,
    misfits: {
      plans: { when: false, why: 'People pay to come in here, and plans are what they pay for.' },
      activities: { when: true, why: 'People who pay to come in usually only tap in and out.' },
    },
  },
  workplaces: {
    label: 'Workplaces',
    memberBilling: 'NONE',
    priceGroup: 'tens',
    maxBranches: null,
    misfits: {
      hours: HOURS_ARE_THE_POINT,
      staffHours: { when: true, why: 'Everyone here already taps for their hours, so a separate staff list is not needed.' },
    },
  },
  communities: {
    label: 'Communities',
    memberBilling: 'NONE',
    priceGroup: 'tens',
    maxBranches: null,
    misfits: { hours: HOURS_ARE_THE_POINT },
  },
  households: {
    label: 'Households',
    memberBilling: 'NONE',
    priceGroup: 'home',
    maxBranches: 1,
    misfits: {
      hours: HOURS_ARE_THE_POINT,
      staffHours: { when: true, why: 'Most homes have no staff. It fits only if someone works there, such as a helper or driver.' },
      staffPay: { when: true, why: 'Most homes pay nobody by the hour. It fits only if someone works there, such as a helper or driver.' },
      crossBranch: { when: true, why: 'A home has one branch, so there is no other branch to go into.' },
    },
  },
  other: {
    label: 'Other',
    memberBilling: 'PASSES',
    priceGroup: 'bands',
    maxBranches: null,
    misfits: {},
  },
};
