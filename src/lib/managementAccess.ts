import { isIP } from "node:net";

type ParsedIP = { version: 4 | 6; value: bigint; bits: 32 | 128 };

function parseIP(input: string): ParsedIP | null {
  const address = input.trim().split("%")[0];
  const version = isIP(address);
  if (version === 4) {
    const value = address.split(".").reduce((acc, part) => (acc << 8n) | BigInt(Number(part)), 0n);
    return { version: 4, value, bits: 32 };
  }
  if (version !== 6) return null;
  let valueAddress = address.toLowerCase();
  if (valueAddress.includes(".")) {
    const ipv4 = valueAddress.slice(valueAddress.lastIndexOf(":") + 1).split(".").map(Number);
    if (ipv4.length !== 4 || ipv4.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
    valueAddress = `${valueAddress.slice(0, valueAddress.lastIndexOf(":") + 1)}${((ipv4[0] << 8) | ipv4[1]).toString(16)}:${((ipv4[2] << 8) | ipv4[3]).toString(16)}`;
  }
  const halves = valueAddress.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const words = [...left, ...Array(Math.max(0, missing)).fill("0"), ...right];
  if (words.length !== 8 || words.some((word) => !/^[0-9a-f]{1,4}$/.test(word))) return null;
  const value = words.reduce((acc, word) => (acc << 16n) | BigInt(`0x${word}`), 0n);
  return { version: 6, value, bits: 128 };
}

export function ipMatchesCidr(address: string, cidr: string): boolean {
  const ip = parseIP(address);
  const [networkText, prefixText] = cidr.trim().split("/");
  const network = networkText ? parseIP(networkText) : null;
  if (!ip || !network || ip.version !== network.version) return false;
  const prefix = prefixText === undefined ? ip.bits : Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > ip.bits) return false;
  const shift = BigInt(ip.bits - prefix);
  return (ip.value >> shift) === (network.value >> shift);
}

export function isAuthorizedManagementSource(source: string, configuredCidrs: string, allowLoopbackTunnel: boolean): boolean {
  const ip = parseIP(source);
  if (!ip) return false;
  const ipv4Loopback = ip.version === 4 && (ip.value >> 24n) === 127n;
  const ipv4MappedLoopback = ip.version === 6 && (ip.value >> 32n) === 0xffffn && ((ip.value & 0xffffffffn) >> 24n) === 127n;
  if (allowLoopbackTunnel && (ipv4Loopback || ipv4MappedLoopback || (ip.version === 6 && ip.value === 1n))) return true;
  const cidrs = configuredCidrs.split(/[\s,]+/).map((value) => value.trim()).filter(Boolean);
  return cidrs.length > 0 && cidrs.some((cidr) => ipMatchesCidr(source, cidr));
}
