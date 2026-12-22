/**
 * What the super admin's "Features and add-ons" list says: names, one plain line each, and the
 * price of each add-on. The website shows these words as they are and keeps no copy.
 *
 * To add an add-on, add one ADD_ONS entry with storedIn 'feature'. It is then off at every kind of
 * place, can be switched per place, and shows in the lists. Its pages check `features.<key>`.
 *
 * The prices are only shown. Nothing here charges anyone: billing doesn't read this file. They were set on
 * Dec 22, 2026 from published Philippine prices, and not tried with customers yet.
 */
import type { BaseFeatureKey } from './place-types';

interface Described {
  name: string;
  /** One plain line on what it does. */
  about: string;
}

export const FEATURE_LIST: Record<BaseFeatureKey, Described> = {
  plans: { name: 'Plans', about: 'Passes the place sells, each with a price and a length.' },
  walkIns: { name: 'Walk-ins', about: 'Day cards for people without a pass, and the Walk-ins page.' },
  revenue: { name: 'Revenue and payments', about: 'What the place earned, and what each person paid.' },
  expiry: { name: 'Passes expire', about: 'People are refused at the door after their last day.' },
  hours: { name: 'Hours page', about: 'When each person came in and left, and their total time.' },
  activities: { name: 'Activities', about: 'Buttons on the device, such as Meeting or Break.' },
  staffHours: { name: 'Staff hours', about: 'People who work there tap in and out for their hours.' },
};

export interface AddOn extends Described {
  key: string;
  /** A feature switch of the place, or a column of its own that is older than the feature switches. */
  storedIn: 'feature' | 'crossBranchAccessEnabled';
  /** The feature it can't work without. */
  needs?: 'hours';
  /** Whole pesos a month, for what `priceFor` says. null: no price decided yet. */
  monthlyPrice: number | null;
  /** What the price is for, in words that follow "₱299 a month". */
  priceFor: string;
  freeForNow: boolean;
  /** What a place that has it loses when it is switched off. */
  whenOff: string;
}

const LIST = [
  {
    key: 'crossBranch',
    name: 'One card for more than one branch',
    about: 'The place can let people into its other branches.',
    storedIn: 'crossBranchAccessEnabled',
    monthlyPrice: 499,
    priceFor: 'for each branch after the first',
    freeForNow: true,
    whenOff: 'Everyone can then only enter their own branch.',
  },
  {
    key: 'staffPay',
    name: 'Staff pay',
    about: 'Pay periods and estimated pay, worked out from the hours.',
    storedIn: 'feature',
    needs: 'hours',
    monthlyPrice: 299,
    priceFor: 'for up to 10 people with pay, then ₱200 for every 10 more',
    freeForNow: true,
    whenOff: 'The owner no longer sees Staff pay. Nothing is deleted.',
  },
] as const satisfies readonly AddOn[];

export type AddOnKey = (typeof LIST)[number]['key'];
/** Add-ons that are feature switches. */
export type AddOnFeatureKey = Extract<(typeof LIST)[number], { storedIn: 'feature' }>['key'];

export const ADD_ONS: readonly (AddOn & { key: AddOnKey })[] = LIST;

export const ADD_ON_FEATURE_KEYS = ADD_ONS.filter((a) => a.storedIn === 'feature').map(
  (a) => a.key as AddOnFeatureKey,
);

/** Chosen by the place's owner in their own settings: shown to the super admin, not switched by them. */
export const TABLET_PHOTOS: Described = {
  name: 'Photos on the device',
  about: "People's photos show when they tap.",
};
