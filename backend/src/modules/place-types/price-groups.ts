/**
 * What a PLACE pays Tap1k. The one file with amounts (whole pesos): change a price here.
 *
 * Changing a price never changes an existing customer's price: the amounts are copied onto the
 * place's billing record (TenantBilling) when it is made, and stay there until a super admin
 * picks "Use today's prices" or another price group.
 *
 * This is not the gym's own member plans (GymMembershipPlan).
 */
import { resolvePlaceType } from './place-types';

export const PRICE_GROUP_KEYS = ['tens', 'bands', 'home'] as const;
export type PriceGroupKey = (typeof PRICE_GROUP_KEYS)[number];

/** The unit prices a place agreed to. Copied onto its billing record. */
export interface UnitPrices {
  /** People covered by one block. */
  blockSize: number;
  /** Pesos per month for the first block. */
  firstBlockPrice: number;
  /** Pesos per month for each block after the first. */
  extraBlockPrice: number;
  /** Pesos per month for each branch after the first. */
  extraBranchPrice: number;
  /** A year costs this many months. */
  yearlyMonths: number;
}

export interface PriceGroup {
  key: PriceGroupKey;
  label: string;
  prices: UnitPrices;
  /** The most blocks a place can have; null = no maximum. */
  maxBlocks: number | null;
}

const YEARLY_MONTHS = 10;

export const PRICE_GROUPS: Record<PriceGroupKey, PriceGroup> = {
  // Places that don't charge their people: office, staff shifts, dorm, school...
  tens: {
    key: 'tens',
    label: 'Per 10 people',
    prices: {
      blockSize: 10,
      firstBlockPrice: 499,
      extraBlockPrice: 499,
      extraBranchPrice: 299,
      yearlyMonths: YEARLY_MONTHS,
    },
    maxBlocks: null,
  },
  // Places whose members pay them: gyms, studios, study hubs...
  bands: {
    key: 'bands',
    label: 'Per 100 active members',
    prices: {
      blockSize: 100,
      firstBlockPrice: 999,
      extraBlockPrice: 500,
      extraBranchPrice: 299,
      yearlyMonths: YEARLY_MONTHS,
    },
    maxBlocks: null,
  },
  home: {
    key: 'home',
    label: 'Home (flat)',
    prices: {
      blockSize: 10,
      firstBlockPrice: 149,
      extraBlockPrice: 0,
      extraBranchPrice: 0,
      yearlyMonths: YEARLY_MONTHS,
    },
    maxBlocks: 1,
  },
};

export function isPriceGroupKey(key: unknown): key is PriceGroupKey {
  return (PRICE_GROUP_KEYS as readonly unknown[]).includes(key);
}

/** The price group a kind of place gets unless a super admin picks another one. */
export function priceGroupForPlaceType(
  placeType: string | null | undefined,
): PriceGroupKey {
  const type = resolvePlaceType(placeType);
  if (type.key === 'home') return 'home';
  return type.memberBilling === 'PASSES' ? 'bands' : 'tens';
}
