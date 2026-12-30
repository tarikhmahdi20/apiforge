import dns from 'dns';
import net from 'net';

/**
 * Outbound network policy for every request APIForge sends on a user's behalf.
 *
 * - Cloud metadata and link-local addresses are always blocked.
 * - `local` mode (default for a loopback-only install) allows localhost and private ranges,
 *   because testing local services is the product's main job.
 * - `public` mode (default once APIFORGE_ALLOWED_HOSTS exposes the app to other machines)
 *   allows only globally routable addresses plus APIFORGE_ALLOWED_TARGETS.
 */
export type NetworkMode = 'local' | 'public';
export type AddressClass = 'public' | 'loopback' | 'private' | 'metadata' | 'reserved';

export class BlockedTargetError extends Error {
  code = 'BLOCKED_TARGET';
}

const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata.goog', 'instance-data']);

function blockList(v4: Array<[string, number]>, v6: Array<[string, number]>): net.BlockList {
  const list = new net.BlockList();
  v4.forEach(([addr, bits]) => list.addSubnet(addr, bits, 'ipv4'));
  v6.forEach(([addr, bits]) => list.addSubnet(addr, bits, 'ipv6'));
  return list;
}

const METADATA = blockList(
  [['169.254.0.0', 16], ['100.100.100.200', 32], ['168.63.129.16', 32]],
  [['fe80::', 10], ['fd00:ec2::254', 128]]
);
const LOOPBACK = blockList([['127.0.0.0', 8]], [['::1', 128]]);
const PRIVATE = blockList(
  [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10]],
  [['fc00::', 7]]
);
const RESERVED = blockList(
  [
    ['0.0.0.0', 8], ['192.0.0.0', 24], ['192.0.2.0', 24], ['198.18.0.0', 15],
    ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ],
  [['::', 128], ['ff00::', 8], ['2001:db8::', 32], ['100::', 64]]
);

/** Extracts the IPv4 address embedded in mapped (::ffff:), NAT64 (64:ff9b::) and 6to4 (2002:) addresses. */
function embeddedIpv4(ip: string): string | null {
  const canonical = new URL(`http://[${ip.split('%')[0]}]`).hostname.slice(1, -1);
  const fromGroups = (hi: string, lo: string) => {
    const h = parseInt(hi || '0', 16);
    const l = parseInt(lo || '0', 16);
    return `${h >> 8}.${h & 255}.${l >> 8}.${l & 255}`;
  };
  const tail = canonical.match(/^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (tail) return fromGroups(tail[1], tail[2]);
  const sixToFour = canonical.match(/^2002:([0-9a-f]{0,4}):([0-9a-f]{0,4}):/);
  return sixToFour ? fromGroups(sixToFour[1], sixToFour[2]) : null;
}

export function classifyAddress(ip: string): AddressClass {
  const family = net.isIP(ip);
  if (family === 0) return 'reserved';
  if (family === 6) {
    const v4 = embeddedIpv4(ip);
    if (v4) return classifyAddress(v4);
  }
  const type = family === 6 ? 'ipv6' : 'ipv4';
  const addr = ip.split('%')[0];
  if (METADATA.check(addr, type)) return 'metadata';
  if (LOOPBACK.check(addr, type)) return 'loopback';
  if (PRIVATE.check(addr, type)) return 'private';
  if (RESERVED.check(addr, type)) return 'reserved';
  return 'public';
}

function csv(value: string | undefined): string[] {
  return (value || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export function getNetworkMode(): NetworkMode {
  const configured = (process.env.APIFORGE_NETWORK_POLICY || '').toLowerCase();
  if (configured === 'local' || configured === 'public') return configured;
  return csv(process.env.APIFORGE_ALLOWED_HOSTS).length > 0 ? 'public' : 'local';
}

export function assertAddressAllowed(hostname: string, ip: string): void {
  const cls = classifyAddress(ip);
  if (cls === 'metadata') {
    throw new BlockedTargetError(`Blocked: ${hostname} is a cloud metadata or link-local address.`);
  }
  if (cls === 'public' || getNetworkMode() === 'local') return;
  if (csv(process.env.APIFORGE_ALLOWED_TARGETS).includes(hostname.toLowerCase())) return;
  throw new BlockedTargetError(
    `Blocked: ${hostname} resolves to a ${cls} address. Add it to APIFORGE_ALLOWED_TARGETS to permit it.`
  );
}

/** Validates scheme, hostname and literal IPs. DNS names are checked by `guardedLookup` at connect time. */
export function assertUrlAllowed(rawUrl: string, schemes = ['http:', 'https:']): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new BlockedTargetError(`Invalid URL: ${rawUrl}`);
  }
  if (!schemes.includes(url.protocol)) {
    throw new BlockedTargetError(`Unsupported URL scheme "${url.protocol}"`);
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (METADATA_HOSTS.has(host)) {
    throw new BlockedTargetError(`Blocked: ${host} is a cloud metadata endpoint.`);
  }
  const literal = host.replace(/^\[|\]$/g, '');
  if (net.isIP(literal)) assertAddressAllowed(literal, literal);
  return url;
}

/**
 * A `lookup` for net/tls sockets that rejects disallowed addresses. The socket connects to exactly
 * the address validated here, so DNS rebinding between check and connect is not possible.
 */
export const guardedLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 0);
    try {
      addresses.forEach((a) => assertAddressAllowed(hostname, a.address));
    } catch (blocked) {
      return callback(blocked as NodeJS.ErrnoException, '', 0);
    }
    if (options.all) return (callback as any)(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};
