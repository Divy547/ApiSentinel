import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { isValidUrl } from './validator.js';

// Loopback, private, link-local (cloud metadata), CGNAT, multicast and reserved ranges.
const blocked = new BlockList();
const BLOCKED_IPV4: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];
for (const [net, prefix] of BLOCKED_IPV4) blocked.addSubnet(net, prefix, 'ipv4');

function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !blocked.check(address, 'ipv4');
  // Global unicast IPv6 is 2000::/3. Everything else (::1, fc00::/7, fe80::/10,
  // ::ffff:a.b.c.d, 64:ff9b::/96) is local or wraps an IPv4 address.
  const firstGroup = parseInt(address.split(':')[0] || '0', 16);
  if (firstGroup === 0x2002) return false; // 6to4 also wraps an IPv4 address
  return firstGroup >= 0x2000 && firstGroup <= 0x3fff;
}

export class BlockedUrlError extends Error {}

/**
 * Throws BlockedUrlError unless the URL is http(s) and resolves only to public
 * addresses. Set ALLOW_PRIVATE_TARGETS=true to monitor local services in development.
 */
export async function assertSafeUrl(url: string): Promise<void> {
  if (!isValidUrl(url)) throw new BlockedUrlError('Invalid URL');
  if (process.env.ALLOW_PRIVATE_TARGETS === 'true') return;

  const hostname = new URL(url).hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(hostname)
    ? [hostname]
    : (await lookup(hostname, { all: true })).map((a) => a.address);

  if (!addresses.every(isPublicAddress)) {
    throw new BlockedUrlError('Private or local addresses are not allowed');
  }
}
