// Read-only Tailscale CLI status reader for automatic cross-network peer discovery.
// Runs `tailscale status --json` locally (never modifies Tailscale state or requires elevation)
// and gracefully returns [] when Tailscale is not installed or not signed in.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isTailscaleOverlayAddress } from "./pairing.js";

const execFileAsync = promisify(execFile);

export interface TailscalePeerCandidate {
  readonly hostName: string;
  readonly ip: string;
  readonly port?: number;
  readonly os?: string;
}

interface RawTailscalePeer {
  readonly HostName?: unknown;
  readonly DNSName?: unknown;
  readonly Online?: unknown;
  readonly TailscaleIPs?: unknown;
  readonly OS?: unknown;
}

interface RawTailscaleStatus {
  readonly BackendState?: unknown;
  readonly Self?: { readonly ID?: unknown };
  readonly Peer?: Record<string, RawTailscalePeer>;
}

/**
 * Parses `tailscale status --json` output into online overlay peer candidates.
 * Prefers IPv4 100.64.0.0/10 over Tailscale IPv6 ULA when both are present.
 */
export function parseTailscaleStatusJson(rawJson: string): readonly TailscalePeerCandidate[] {
  let parsed: RawTailscaleStatus;
  try {
    parsed = JSON.parse(rawJson) as RawTailscaleStatus;
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object") return [];
  if (
    typeof parsed.BackendState === "string" &&
    parsed.BackendState !== "Running"
  ) {
    return [];
  }
  const peersObj = parsed.Peer;
  if (!peersObj || typeof peersObj !== "object") return [];

  const selfId =
    parsed.Self && typeof parsed.Self.ID === "string" ? parsed.Self.ID : undefined;
  const results: TailscalePeerCandidate[] = [];
  const seenIps = new Set<string>();

  for (const [peerId, raw] of Object.entries(peersObj)) {
    if (selfId && peerId === selfId) continue;
    if (!raw || typeof raw !== "object") continue;
    if (raw.Online !== true) continue;
    if (!Array.isArray(raw.TailscaleIPs)) continue;

    const validIps = raw.TailscaleIPs.filter(
      (value): value is string =>
        typeof value === "string" && isTailscaleOverlayAddress(value),
    );
    if (validIps.length === 0) continue;

    // Prefer IPv4 CGNAT (no colon) over IPv6 ULA for broadest compatibility.
    const preferredIp = validIps.find((ip) => !ip.includes(":")) ?? validIps[0]!;
    if (seenIps.has(preferredIp)) continue;
    seenIps.add(preferredIp);

    const hostName =
      typeof raw.HostName === "string" && raw.HostName.trim().length > 0
        ? raw.HostName.trim()
        : typeof raw.DNSName === "string" && raw.DNSName.trim().length > 0
          ? raw.DNSName.trim().replace(/\.$/u, "")
          : preferredIp;

    results.push({
      hostName,
      ip: preferredIp,
      ...(typeof raw.OS === "string" && raw.OS.trim().length > 0
        ? { os: raw.OS.trim() }
        : {}),
    });
  }

  return results;
}

const WINDOWS_FALLBACK_TAILSCALE_PATHS = [
  "tailscale",
  "C:\\Program Files\\Tailscale\\tailscale.exe",
  "C:\\Program Files (x86)\\Tailscale\\tailscale.exe",
];

export async function listTailscaleOnlinePeers(
  timeoutMs: number = 2_500,
): Promise<readonly TailscalePeerCandidate[]> {
  const candidates =
    process.platform === "win32" ? WINDOWS_FALLBACK_TAILSCALE_PATHS : ["tailscale"];

  for (const bin of candidates) {
    try {
      const { stdout } = await execFileAsync(bin, ["status", "--json"], {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
      });
      if (typeof stdout === "string" && stdout.trim().length > 0) {
        return parseTailscaleStatusJson(stdout);
      }
      return [];
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      // Only try fallback binary paths when executable was not found.
      if (code === "ENOENT") continue;
      return [];
    }
  }
  return [];
}
