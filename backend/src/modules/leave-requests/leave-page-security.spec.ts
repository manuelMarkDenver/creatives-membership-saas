import { callerAddress, codeKey, isWeakPin, makeOneTimeCode, plainOneTimeCode } from './leave-page-security';

describe('leave page security', () => {
  const from = (headers: Record<string, string>, remoteAddress = '10.0.0.7') => callerAddress({ headers, socket: { remoteAddress } } as never);
  const before = process.env.RENDER;
  afterEach(() => {
    if (before === undefined) delete process.env.RENDER;
    else process.env.RENDER = before;
  });

  it('takes no address from a header the caller can set', () => {
    delete process.env.RENDER;
    expect(from({ 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '5.6.7.8', 'x-real-ip': '9.9.9.9' })).toBe('10.0.0.7');
    process.env.RENDER = 'true';
    expect(from({ 'x-forwarded-for': '5.6.7.8, 9.9.9.9', 'x-real-ip': '9.9.9.9' })).toBe('10.0.0.7');
    expect(from({ 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '5.6.7.8' })).toBe('1.2.3.4');
    expect(from({ 'cf-connecting-ip': 'anything' })).toBe('10.0.0.7');
  });

  it('counts one IPv6 network as one address', () => {
    delete process.env.RENDER;
    expect(from({}, '2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(from({}, '2001:0db8:0001:0002:ffff:1:2:3')).toBe('2001:db8:1:2::/64');
    expect(from({}, '2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(from({}, '::ffff:1.2.3.4')).toBe('1.2.3.4');
  });

  it('refuses PINs that are easy to guess', () => {
    for (const pin of ['000000', '777777', '123456', '654321', '456789', '890123', '121212', '123123', '111222', '112233', '246802']) expect([pin, isWeakPin(pin)]).toEqual([pin, true]);
    for (const pin of ['482615', '100001', '204060', '190385']) expect([pin, isWeakPin(pin)]).toEqual([pin, false]);
  });

  it('makes one-time codes that differ, and reads them as people type them', () => {
    const codes = Array.from({ length: 500 }, makeOneTimeCode);
    expect(new Set(codes).size).toBe(500);
    for (const c of codes) expect(c).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    expect(plainOneTimeCode(' abcd 2345 ')).toBe(plainOneTimeCode('ABCD-2345'));
  });

  it('counts a code the same however it is typed, and apart for each place', () => {
    expect(codeKey('a', ' e-001')).toBe(codeKey('a', 'E-001 '));
    expect(codeKey('a', 'E-001')).not.toBe(codeKey('b', 'E-001'));
  });
});
