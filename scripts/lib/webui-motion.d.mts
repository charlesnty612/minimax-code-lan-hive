// Types for `scripts/lib/webui-motion.mjs`, the WebUI motion inventory read by
// the motion gate, the coverage review and the motion gate test.

export interface MotionDurationEntry {
  readonly value: string;
  readonly family: string;
  readonly reason?: string;
}

export interface MotionKeyframeEntry {
  readonly name: string;
  readonly family: string;
  readonly reason?: string;
}

export interface AnimationAssetEntry {
  readonly owner: string;
  readonly renderer: string;
  readonly reason: string;
}

export interface MotionInventoryFile {
  readonly durations: readonly MotionDurationEntry[];
  readonly keyframes: readonly MotionKeyframeEntry[];
}

export interface MotionInventory {
  readonly families: Readonly<Record<string, string>>;
  readonly tokens: Readonly<Record<string, string>>;
  readonly animationAssets: Readonly<Record<string, AnimationAssetEntry>>;
  readonly files: Readonly<Record<string, MotionInventoryFile>>;
}

export const WEBUI_MOTION_INVENTORY: MotionInventory;
