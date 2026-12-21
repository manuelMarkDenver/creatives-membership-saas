import { PLACE_TYPES } from './place-types';
import { PRICE_GROUPS, priceGroupForPlaceType } from './price-groups';

describe('price groups', () => {
  it('follow the kind of place', () => {
    expect(priceGroupForPlaceType('gym')).toBe('bands');
    expect(priceGroupForPlaceType('coworking')).toBe('bands');
    expect(priceGroupForPlaceType('office')).toBe('tens');
    expect(priceGroupForPlaceType('dorm')).toBe('tens');
    expect(priceGroupForPlaceType('home')).toBe('home');
  });

  it('unknown or missing types are priced like "general"', () => {
    expect(priceGroupForPlaceType('nope')).toBe('bands');
    expect(priceGroupForPlaceType(null)).toBe('bands');
  });

  it.each(PLACE_TYPES.map((t) => [t.key, t] as const))(
    '%s: bands when its people pay it, tens when they do not, home on its own',
    (key, t) => {
      const expected =
        key === 'home'
          ? 'home'
          : t.memberBilling === 'PASSES'
            ? 'bands'
            : 'tens';
      expect(priceGroupForPlaceType(key)).toBe(expected);
    },
  );

  it('only homes have a maximum number of blocks', () => {
    expect(PRICE_GROUPS.home.maxBlocks).toBe(1);
    expect(PRICE_GROUPS.tens.maxBlocks).toBeNull();
    expect(PRICE_GROUPS.bands.maxBlocks).toBeNull();
  });
});
