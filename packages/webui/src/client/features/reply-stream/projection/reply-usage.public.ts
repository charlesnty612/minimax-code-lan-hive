// The conversation usage banner notice, derived from the cloud quota window.
// Owned by reply-stream; the shell reads it through this published module.

import type { WebuiUsageQuotaResult } from "../../../../shared/contracts/usage-quota.js";

export type ConversationUsageActionKind = "subscribe_plan" | "upgrade_plan" | "buy_credits";

export interface ConversationUsageNotice {
  readonly kind: "weekly" | "five_hour" | "video";
  readonly messageKey: "weekly" | "five_hour" | "video";
  readonly resetAtMs: number | null;
  readonly actions: readonly ConversationUsageActionKind[];
  readonly dismissable: boolean;
}

/** Only one notice is returned — the most restrictive signal wins. */
export function deriveConversationUsageNotice(
  quota: WebuiUsageQuotaResult | undefined,
): ConversationUsageNotice | null {
  if (!quota || quota.signedIn === false) return null;
  const view = quota.quota;
  if (!view) return null;
  const candidates: ConversationUsageNotice[] = [];
  if (!view.weekly.unlimited && (view.weekly.usedPercent ?? 0) >= 80) {
    candidates.push({
      kind: "weekly", messageKey: "weekly",
      resetAtMs: view.weekly.resetAtMs ?? null,
      actions: ["subscribe_plan", "upgrade_plan"], dismissable: true,
    });
  }
  if (!view.fiveHour.unlimited && (view.fiveHour.usedPercent ?? 0) >= 80) {
    candidates.push({
      kind: "five_hour", messageKey: "five_hour",
      resetAtMs: view.fiveHour.resetAtMs ?? null,
      actions: ["buy_credits"], dismissable: true,
    });
  }
  if (view.video && !view.video.unlimited) {
    const remaining = (view.video.totalCount ?? 0) - (view.video.usedCount ?? 0);
    if (remaining <= 0) {
      candidates.push({
        kind: "video", messageKey: "video",
        resetAtMs: view.video.resetAtMs ?? null,
        actions: ["buy_credits"], dismissable: true,
      });
    }
  }
  return candidates[0] ?? null;
}
