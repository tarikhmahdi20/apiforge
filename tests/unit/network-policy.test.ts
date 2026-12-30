import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertUrlAllowed, classifyAddress, getNetworkMode, guardedLookup } from '@/lib/security/network-policy';

afterEach(() => vi.unstubAllEnvs());

describe('classifyAddress', () => {
  it.each([
    ['8.8.8.8', 'public'], ['127.0.0.1', 'loopback'], ['127.9.9.9', 'loopback'], ['::1', 'loopback'],
    ['10.1.2.3', 'private'], ['172.31.0.1', 'private'], ['172.32.0.1', 'public'], ['192.168.1.1', 'private'], ['fd12::1', 'private'],
    ['169.254.169.254', 'metadata'], ['169.254.170.2', 'metadata'], ['100.100.100.200', 'metadata'], ['168.63.129.16', 'metadata'],
    ['fd00:ec2::254', 'metadata'], ['fe80::1', 'metadata'], ['0.0.0.0', 'reserved'], ['224.0.0.1', 'reserved'],
    ['::ffff:127.0.0.1', 'loopback'], ['::ffff:169.254.169.254', 'metadata'], ['64:ff9b::a9fe:a9fe', 'metadata'], ['2002:7f00:1::', 'loopback'],
    ['2606:4700::1111', 'public'], ['nonsense', 'reserved'],
  ])('%s is %s', (ip, expected) => expect(classifyAddress(ip)).toBe(expected));
});

describe('assertUrlAllowed', () => {
  it.each([
    'http://169.254.169.254/latest', 'http://0xA9FEA9FE/', 'http://2852039166/', 'http://[::ffff:169.254.169.254]/',
    'http://metadata.google.internal/', 'http://METADATA.google.internal./x', 'file:///etc/passwd', 'gopher://x/', 'not a url',
  ])('always blocks %s', (url) => expect(() => assertUrlAllowed(url)).toThrow());

  it('allows localhost in local mode and blocks it in public mode', () => {
    expect(assertUrlAllowed('http://127.0.0.1:3000/').port).toBe('3000');
    vi.stubEnv('APIFORGE_NETWORK_POLICY', 'public');
    expect(() => assertUrlAllowed('http://127.0.0.1:3000/')).toThrow(/loopback/);
    expect(() => assertUrlAllowed('http://10.0.0.5/')).toThrow(/private/);
    vi.stubEnv('APIFORGE_ALLOWED_TARGETS', '10.0.0.5');
    expect(() => assertUrlAllowed('http://10.0.0.5/')).not.toThrow();
  });

  it('defaults to public once the app is exposed', () => {
    expect(getNetworkMode()).toBe('local');
    vi.stubEnv('APIFORGE_ALLOWED_HOSTS', 'x.example');
    expect(getNetworkMode()).toBe('public');
  });
});

it('guardedLookup rejects names that resolve to blocked addresses', async () => {
  vi.stubEnv('APIFORGE_NETWORK_POLICY', 'public');
  const err = await new Promise<any>((resolve) => guardedLookup('localhost', { all: true } as any, (e) => resolve(e)));
  expect(err?.code).toBe('BLOCKED_TARGET');
});
