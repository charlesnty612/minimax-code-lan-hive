// Projections for the unified apps page: the stack window, the search filter,
// the creation-status words and the deterministic cover tone.
//
// Pure functions: rows and ids in, what the two presentations render out. The
// stack offset is the one place the five-card fan is decided, so a card's
// rotation and translation cannot disagree with which cards are shown.

import type {
  WebuiMiniAppCreationStatus,
  WebuiMiniAppCreationSummary,
} from "../../../../shared/contracts/miniapp-launchpad.js";
import type { WebuiMiniAppRow } from "./miniapp-view.js";

export type WebuiMiniAppPageMode = "stack" | "grid";

/** How many cards either side of the selected one the stack shows. */
export const WEBUI_MINIAPP_STACK_RADIUS = 2;

export function webuiMiniAppCreationStatusLabel(
  status: WebuiMiniAppCreationSummary["status"] | WebuiMiniAppCreationStatus,
): string {
  switch (status) {
    case "building":
      return "创建中";
    case "waiting":
      return "等待你的回答";
    case "ready":
      return "已完成";
    case "failed":
      return "失败";
    case "interrupted":
      return "已中断";
  }
}

/**
 * Whether a creation still has an active authoring turn to stop.
 *
 * Only the in-flight states can be stopped. A settled record — including an
 * interrupted one — offers no stop action; it is removed or maintained through
 * its own controls.
 */
export function webuiMiniAppCreationCanStop(
  status: WebuiMiniAppCreationSummary["status"] | WebuiMiniAppCreationStatus,
): boolean {
  return status === "building" || status === "waiting";
}

/**
 * The creation time a record row shows beside its title.
 *
 * Records with the same title prefix are common because the title comes from
 * the person's first words; the local creation time and an expandable full
 * summary keep them distinguishable without truncating the stored summary.
 */
export function webuiMiniAppCreationTime(createdAt: number): string {
  if (!Number.isFinite(createdAt)) return "";
  const date = new Date(createdAt);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * The fan offset of one card around the selected index.
 *
 * The window wraps at `count / 2`, so a list of five or more always puts the
 * selected card in the centre with at most two neighbours on each side, and a
 * shorter list stays whole instead of dropping a card that was only far because
 * the selection sat at one end.
 */
export function webuiMiniAppStackOffset(
  index: number,
  selectedIndex: number,
  count: number,
): number {
  if (count <= 0) return 0;
  let offset = index - selectedIndex;
  if (offset > count / 2) offset -= count;
  else if (offset < -count / 2) offset += count;
  return offset;
}

export function webuiMiniAppFilterRows(
  rows: readonly WebuiMiniAppRow[],
  query: string,
): readonly WebuiMiniAppRow[] {
  const folded = query.trim().toLocaleLowerCase();
  if (!folded) return rows;
  return rows.filter((row) =>
    `${row.name} ${row.description} ${row.pluginId}`
      .toLocaleLowerCase()
      .includes(folded),
  );
}

/** A stable tone index from the app identity; the cover art is generated from it. */
export function webuiMiniAppCoverTone(pluginId: string): number {
  let hash = 0;
  for (const character of pluginId) {
    hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
  }
  return hash % 6;
}

/** How many stack cards this offset is from the centre, for scale and depth. */
export function webuiMiniAppStackDepth(offset: number): number {
  return Math.min(Math.abs(offset), WEBUI_MINIAPP_STACK_RADIUS + 1);
}

/**
 * A safe, actionable message for a failed inspiration request.
 *
 * The wire refusal carries a stable code and a technical English message; the
 * refusal itself is not something a person can act on, so the page never shows
 * it verbatim.
 */
export function webuiMiniAppIdeasErrorText(failure: unknown): string {
  const code =
    failure !== null &&
    typeof failure === "object" &&
    typeof (failure as { readonly code?: unknown }).code === "string"
      ? (failure as { readonly code: string }).code
      : undefined;
  switch (code) {
    case "capability_unavailable":
      return "当前运行时未提供灵感生成能力。";
    case "unavailable":
      return "当前无法生成灵感，请确认已登录后重试。";
    case "busy":
      return "正在生成建议，请稍后再试。";
    default:
      return "暂时无法生成建议，请检查模型连接后重试。";
  }
}
