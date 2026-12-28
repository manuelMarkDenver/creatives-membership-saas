import {
  DASHBOARD_WIDGETS,
  FEATURE_KEYS,
  ignoresExpiry,
  isPlaceTypeKey,
  MONEY_FEATURES,
  PLACE_GROUPS,
  PLACE_TYPES,
  placeTypeForCategory,
  resolvePlaceConfig,
  resolvePlaceType,
} from './place-types';
import { PLACE_TEMPLATES } from './place-templates';

describe('place types registry', () => {
  it('has the 31 kinds of place from the study, plus home and general', () => {
    expect(PLACE_TYPES).toHaveLength(33);
    expect(new Set(PLACE_TYPES.map((t) => t.key)).size).toBe(33);
    for (const k of [
      'gym',
      'office',
      'home',
      'dorm',
      'general',
      'study-hub',
      'events',
    ]) {
      expect(isPlaceTypeKey(k)).toBe(true);
    }
  });

  it.each(PLACE_TYPES.map((t) => [t.key, t] as const))(
    '%s is valid',
    (_key, t) => {
      expect(t.key).toMatch(/^[a-z][a-z-]*$/);
      expect(t.label.trim()).not.toBe('');
      expect(PLACE_GROUPS.map((g) => g.key)).toContain(t.group);
      for (const word of [
        t.words.person,
        t.words.people,
        t.words.in,
        t.words.out,
      ]) {
        expect(typeof word).toBe('string');
        expect(word.trim()).not.toBe('');
      }
      expect(['PASSES', 'NONE']).toContain(t.memberBilling);
      expect(Object.keys(t.features).sort()).toEqual([...FEATURE_KEYS].sort());
      expect(t.dashboard.length).toBeGreaterThan(0);
      for (const w of t.dashboard) expect(DASHBOARD_WIDGETS).toContain(w);
      // A place with no money never has money features.
      if (t.memberBilling === 'NONE') {
        for (const f of MONEY_FEATURES) expect(t.features[f]).toBe(false);
      }
    },
  );

  it('keeps the gym exactly as today: passes, walk-ins, revenue, expiry, gym dashboard', () => {
    const gym = resolvePlaceType('gym');
    expect(gym.memberBilling).toBe('PASSES');
    expect(gym.features).toEqual({
      plans: true,
      walkIns: true,
      revenue: true,
      expiry: true,
      hours: true,
      activities: false,
      staffHours: true,
      staffPay: true,
    });
    expect(gym.dashboard).toEqual([
      'business-overview',
      'analytics',
      'branch-overview',
    ]);
    expect(gym.words.people).toBe('Members');
  });

  it('home, office and dorm have no money and never expire', () => {
    for (const k of ['home', 'office', 'dorm']) {
      const t = resolvePlaceType(k);
      expect(t.memberBilling).toBe('NONE');
      expect(t.features.expiry).toBe(false);
      expect(t.dashboard).toEqual([
        'in-now',
        'today',
        'week-hours',
        'missing-tap-outs',
      ]);
      expect(ignoresExpiry(k)).toBe(true);
    }
    expect(resolvePlaceType('home').words.person).toBe('Family member');
    expect(resolvePlaceType('office').words.people).toBe('Employees');
    expect(ignoresExpiry('gym')).toBe(false);
  });

  it('unknown or missing keys fall back to general', () => {
    expect(resolvePlaceType('nope').key).toBe('general');
    expect(resolvePlaceType(null).key).toBe('general');
    expect(ignoresExpiry(undefined)).toBe(false);
  });

  it('maps the old category', () => {
    expect(placeTypeForCategory('GYM')).toBe('gym');
    expect(placeTypeForCategory('OTHER')).toBe('general');
  });
});

describe('the four groups', () => {
  const kinds = (template: string) => PLACE_TYPES.filter((t) => t.template === template).map((t) => t.key).sort();

  it('hold every kind once; only general is in none', () => {
    expect(kinds('memberships')).toHaveLength(22);
    expect(kinds('workplaces')).toEqual(['construction', 'farm', 'office', 'staff-shifts']);
    expect(kinds('communities')).toEqual(['church', 'community-center', 'dorm', 'school', 'subdivision']);
    expect(kinds('households')).toEqual(['home']);
    expect(kinds('other')).toEqual(['general']);
  });

  it('say who pays', () => {
    for (const t of PLACE_TYPES) expect([t.key, t.memberBilling]).toEqual([t.key, PLACE_TEMPLATES[t.template].memberBilling]);
  });

  it('only households have a maximum of branches', () => {
    expect(Object.entries(PLACE_TEMPLATES).filter(([, t]) => t.maxBranches !== null).map(([k, t]) => [k, t.maxBranches])).toEqual([['households', 1]]);
  });

  it('leave the groups installed tablets read as they were', () => {
    expect(PLACE_TYPES.filter((t) => t.group === 'time-clock').map((t) => t.key).sort()).toEqual(kinds('workplaces'));
  });

  it('never call what a kind usually has a mismatch, and explain only what can be switched', () => {
    for (const t of PLACE_TYPES)
      for (const [key, misfit] of Object.entries(PLACE_TEMPLATES[t.template].misfits)) {
        const usual = t.features[key as keyof typeof t.features] ?? false; // crossBranch starts off everywhere
        expect([t.key, key, usual]).not.toEqual([t.key, key, misfit.when]);
        if (t.memberBilling === 'NONE') expect(MONEY_FEATURES).not.toContain(key);
      }
  });
});

describe('staff hours by default', () => {
  it('are on where the people are customers, students or residents', () => {
    const on = PLACE_TYPES.filter((t) => t.features.staffHours).map((t) => t.key);
    for (const k of ['gym', 'pool', 'study-hub', 'school', 'dorm', 'subdivision', 'community-center']) expect(on).toContain(k);
    for (const k of ['office', 'staff-shifts', 'construction', 'farm', 'home', 'church', 'general']) expect(on).not.toContain(k);
  });
  it('can be switched per place, and need the hours page', () => {
    expect(resolvePlaceConfig('home', { staffHours: true }).features.staffHours).toBe(true);
    expect(resolvePlaceConfig('gym', { hours: false }).features.staffHours).toBe(false);
  });
});

describe('activities by default', () => {
  it('are off where people pay to get in, on everywhere else', () => {
    for (const t of PLACE_TYPES)
      expect([t.key, t.features.activities]).toEqual([
        t.key,
        t.memberBilling === 'NONE' || t.key === 'general',
      ]);
  });
});

describe('resolvePlaceConfig (type + per-place feature switches)', () => {
  it('no overrides: the type as it is', () => {
    const c = resolvePlaceConfig('gym', null);
    expect(c.features).toEqual(resolvePlaceType('gym').features);
    expect(c.overrides).toEqual({});
    expect(c.typeFeatures).toEqual(resolvePlaceType('gym').features);
  });

  it('a gym with hours + activities on keeps its gym dashboard and has hours', () => {
    const c = resolvePlaceConfig('gym', { hours: true, activities: true });
    expect(c.features.hours).toBe(true);
    expect(c.features.activities).toBe(true);
    expect(c.memberBilling).toBe('PASSES');
    expect(c.dashboard).toEqual([
      'business-overview',
      'analytics',
      'branch-overview',
    ]);
  });

  it('a gym can switch hours off, and expiry off', () => {
    const c = resolvePlaceConfig('gym', { hours: false, expiry: false });
    expect(c.features.hours).toBe(false);
    expect(c.overrides).toEqual({ hours: false, expiry: false });
    expect(ignoresExpiry('gym', { expiry: false })).toBe(true);
  });

  it('switches work on other types too (parking activities on, office hours off)', () => {
    // parking has activities off by type; switching them on works
    expect(
      resolvePlaceConfig('parking', { activities: true }).features.activities,
    ).toBe(true);
    // turning hours off on an office drops the presence widgets
    expect(resolvePlaceConfig('office', { hours: false }).dashboard).toEqual(
      [],
    );
  });

  it('memberBilling NONE forces plans, walk-ins, revenue and expiry off whatever the overrides say', () => {
    const c = resolvePlaceConfig('home', {
      plans: true,
      walkIns: true,
      revenue: true,
      expiry: true,
      hours: false,
    });
    expect(c.memberBilling).toBe('NONE');
    expect(c.features).toEqual({
      plans: false,
      walkIns: false,
      revenue: false,
      expiry: false,
      hours: false,
      activities: true,
      staffHours: false,
      staffPay: false,
    });
    // The ignored money switches are not reported as overrides.
    expect(c.overrides).toEqual({ hours: false });
    expect(ignoresExpiry('home', { expiry: true })).toBe(true);
  });

  it('memberBilling cannot be overridden, and junk is ignored', () => {
    const c = resolvePlaceConfig('office', {
      memberBilling: 'PASSES',
      hours: 'yes',
      foo: true,
    } as any);
    expect(c.memberBilling).toBe('NONE');
    expect(c.features.hours).toBe(true);
    expect(c.overrides).toEqual({});
    expect(resolvePlaceConfig('gym', 'nonsense').features).toEqual(
      resolvePlaceType('gym').features,
    );
    expect(resolvePlaceConfig('gym', [true]).overrides).toEqual({});
  });

  it('revenue off hides the analytics widget', () => {
    expect(resolvePlaceConfig('gym', { revenue: false }).dashboard).toEqual([
      'business-overview',
      'branch-overview',
    ]);
  });
});
