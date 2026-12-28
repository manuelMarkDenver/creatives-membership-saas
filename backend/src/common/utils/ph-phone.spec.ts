import * as website from '../../../../frontend/lib/utils/ph-phone';
import {
  localPhone,
  PHONE_PROBLEM,
  phoneSearches,
  phoneToSave,
  toPhPhone,
} from './ph-phone';

describe('Philippine phone numbers', () => {
  it.each([
    ['09171234567', '+639171234567'],
    ['9171234567', '+639171234567'],
    ['639171234567', '+639171234567'],
    ['+639171234567', '+639171234567'],
    ['+63 (917) 123-4567', '+639171234567'],
    [' 0917.123.4567 ', '+639171234567'],
    ['0917–123–4567', '+639171234567'],
    ['02 8123 4567', '+63281234567'],
    ['(02) 8123-4567', '+63281234567'],
    ['+63 2 3123 4567', '+63231234567'],
    ['032 234 5678', '+63322345678'],
    ['63 32 234 5678', '+63322345678'],
    ['(088) 234-5678', '+63882345678'],
  ])('%s is %s', (typed, saved) => expect(toPhPhone(typed)).toBe(saved));

  it.each([
    '',
    '0',
    '123',
    'call Ana',
    '0917 123 456',
    '0917 123 45678',
    '08171234567',
    '+1 555 123 4567',
    '+9171234567',
    '00639171234567',
    '+63 0917 123 4567',
    '0917 123 4567 loc 2',
    '8123 4567',
    '2 8123 4567',
    '32 234 5678', // no area code, or without its 0
    '02 2123 4567',
    '02 9123 4567',
    '02 812 3456',
    '032 234 567',
    '032 2345 6789',
  ])('%s is refused', (typed) => expect(toPhPhone(typed)).toBeNull());

  it('knows every area code, and no other', () => {
    const known = Array.from({ length: 70 }, (_, i) => i + 30).filter((code) =>
      toPhPhone(`0${code}2345678`),
    );
    expect(known).toEqual([
      32, 33, 34, 35, 36, 37, 38, 42, 43, 44, 45, 46, 47, 48, 49, 52, 53, 54,
      55, 56, 62, 63, 64, 65, 66, 67, 68, 72, 74, 75, 77, 78, 82, 83, 84, 85,
      86, 87, 88,
    ]);
  });

  it('saves a new or changed number the one way, and refuses a wrong one', () => {
    expect(phoneToSave('0917 123 4567')).toBe('+639171234567');
    expect(phoneToSave('0917 123 4567', '123')).toBe('+639171234567');
    for (const bad of ['12345', 9171234567, {}])
      expect(() => phoneToSave(bad, '123')).toThrow(PHONE_PROBLEM);
  });

  it('stays optional', () => {
    expect(phoneToSave(undefined, '123')).toBeUndefined();
    for (const empty of [null, '', '  '])
      expect(phoneToSave(empty, '123')).toBeNull();
  });

  it('leaves what is already saved as it is, right or wrong', () => {
    for (const old of ['123', '0917 123 4567', ' 123 '])
      expect(phoneToSave(old.trim(), old)).toBe(old);
  });

  it('does not check places in other countries', () => {
    expect(phoneToSave(' +1 555 123 4567 ', null, 'US')).toBe(
      '+1 555 123 4567',
    );
    expect(phoneToSave('', '123', 'US')).toBeNull();
  });

  it('goes to tablets the way people type it', () => {
    expect(
      ['+639171234567', '+63281234567', '0917 123 4567', '123', null].map(
        localPhone,
      ),
    ).toEqual(['09171234567', '0281234567', '0917 123 4567', '123', null]);
  });

  it('is found however it is typed, all of it or the start', () => {
    const finds = (typed: string, saved: string) =>
      phoneSearches(typed).some((s) => saved.includes(s));
    for (const typed of [
      '09171234567',
      '0917 123',
      '917123',
      '+63 917',
      '63917',
      '1234567',
    ]) {
      expect(finds(typed, '+639171234567')).toBe(true);
      expect(finds(typed, '09171234567')).toBe(true);
    }
    expect(finds('0918', '+639171234567')).toBe(false);
    expect(phoneSearches('Ana 2')).toEqual(['Ana 2']);
  });

  describe('on the website', () => {
    it('are the same ones, with the same words', () => {
      expect(website.PHONE_PROBLEM).toBe(PHONE_PROBLEM);
      const ends = ['912345678', '8123 4567', '234 5678', '9123 456 7890', ''];
      for (let code = 0; code < 100; code++)
        for (const end of ends)
          for (const start of ['', '0', '63', '+63 '])
            expect([
              start,
              code,
              end,
              website.toPhPhone(`${start}${code}${end}`),
            ]).toEqual([start, code, end, toPhPhone(`${start}${code}${end}`)]);
    });

    it('may be empty, or left as they were', () => {
      for (const [typed, saved] of [
        ['', null],
        [' ', '123'],
        ['123', '123'],
        ['0917 123 4567', '123'],
      ] as const)
        expect(website.goodPhone(typed, saved)).toBe(true);
      expect(website.goodPhone('1234', '123')).toBe(false);
      expect(website.goodPhone('+1 555 123 4567', null, 'US')).toBe(true);
    });

    it('are found however they are typed', () => {
      for (const typed of [
        '09171234567',
        '0917 123',
        '917123',
        '+63917',
        '1234567',
      ])
        for (const saved of ['+639171234567', '0917 123 4567'])
          expect(website.phoneHas(saved, typed)).toBe(true);
      expect(website.phoneHas('+639171234567', '0918')).toBe(false);
      expect(website.phoneHas('+639171234567', 'ana')).toBe(false);
      expect(website.phoneHas(null, '0917')).toBe(false);
    });
  });
});
