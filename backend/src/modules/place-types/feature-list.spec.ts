import { ADD_ON_FEATURE_KEYS, ADD_ONS, FEATURE_LIST } from './feature-list';
import {
  addOnOverrides,
  BASE_FEATURE_KEYS,
  FEATURE_KEYS,
  FEATURE_NEEDS,
  PLACE_TYPES,
  resolvePlaceConfig,
} from './place-types';

describe('features and add-ons list', () => {
  it('describes every feature and add-on once, in words', () => {
    expect(Object.keys(FEATURE_LIST).sort()).toEqual([...BASE_FEATURE_KEYS].sort());
    const keys = [...BASE_FEATURE_KEYS, ...ADD_ONS.map((a) => a.key)];
    expect(new Set(keys).size).toBe(keys.length);
    for (const f of [...Object.values(FEATURE_LIST), ...ADD_ONS]) {
      expect(f.name.trim()).not.toBe('');
      expect(f.about).toMatch(/\.$/);
    }
    for (const a of ADD_ONS) {
      expect(a.whenOff.trim()).not.toBe('');
      expect(a.priceFor).toMatch(/^for /);
      // Nobody can be asked for money without a price.
      if (!a.freeForNow) expect(a.monthlyPrice).toBeGreaterThan(0);
    }
  });

  it('an add-on that is a feature is a switch, off everywhere except Staff pay at gyms while it is free', () => {
    expect(ADD_ON_FEATURE_KEYS).toEqual(['staffPay']);
    for (const k of ADD_ON_FEATURE_KEYS) {
      expect(FEATURE_KEYS).toContain(k);
      for (const t of PLACE_TYPES)
        expect([t.key, t.features[k]]).toEqual([t.key, k === 'staffPay' && t.key === 'gym']);
    }
    // On without asking is only fair while nobody pays for it.
    for (const a of ADD_ONS)
      if (PLACE_TYPES.some((t) => t.features[a.key as 'staffPay'] === true)) expect(a.freeForNow).toBe(true);
  });

  it('an add-on is off while what it needs is off, and comes back with it', () => {
    expect(FEATURE_NEEDS).toEqual({ staffHours: 'hours', staffPay: 'hours' });
    expect(resolvePlaceConfig('office', { staffPay: true }).features.staffPay).toBe(true);
    const without = resolvePlaceConfig('office', { staffPay: true, hours: false });
    expect(without.features.staffPay).toBe(false);
    expect(without.overrides).toEqual({ hours: false });
  });

  it('keeps only the add-ons when the features go back to the usual ones', () => {
    expect(addOnOverrides({ hours: false, staffPay: true, junk: true })).toEqual({ staffPay: true });
    expect(addOnOverrides(null)).toEqual({});
  });
});
