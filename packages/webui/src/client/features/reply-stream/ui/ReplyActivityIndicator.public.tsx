// ReplyStream activity indicator: the thinking pulse and the after-query
// placeholder, owned by reply-stream. Playback and reduced-motion handling stay
// with shared WebuiLottie; this file owns the asset and phrase rotation.
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import streamingRoseLoaderData from "../../../assets/lottie/streaming-rose-loader.json";
import { bucketPhrases, pickWeightedPhrase, computeThinkingPhraseStartDelay, type ThinkingPhraseSet } from "../../../ui/activity-phrase.js";
import { WebuiInline } from "../../../ui/layout-primitives.js";
import { WebuiLottie } from "../../../ui/feedback.js";

export const REPLY_THINKING_PHRASES: ThinkingPhraseSet = {
  basic: ["分析中…","处理中…","推进中…","规划中…","整理中…","构建中…","生成中…","优化中…","调整中…","校准中…","汇总中…","提炼中…","检查中…","完善中…","整合中…","排布中…","归并中…","链接中…","统筹中…","展开中…","补全中…","修正中…","结构化中…","优先排序中…"],
  specific: ["梳理结构中…","串联信息中…","逐步补全中…","校验细节中…","优化表达中…"],
  motion: ["起势中…","盘旋中…","俯瞰中…","定位中…","调整方向中…","对准中…","轨迹调整中…","定点处理中…","俯冲准备中…","收拢路径中…","孵化中…","降落中…","筑巢中…"],
};
const FALLBACK = "思考中…";
export const DEFAULT_THINKING_PHRASE_ROTATION_INTERVAL_MS = 3500;

function useThinkingPhrase(active: boolean): string | null {
  const [value, setValue] = useState<string | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    setValue(null);
    if (!active) return undefined;
    const buckets = bucketPhrases(REPLY_THINKING_PHRASES);
    let previous: string | null = null;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      const next = pickWeightedPhrase(buckets, previous, Math.random);
      previous = next;
      setValue(next);
      timeoutRef.current = setTimeout(tick, DEFAULT_THINKING_PHRASE_ROTATION_INTERVAL_MS);
    };
    timeoutRef.current = setTimeout(tick, computeThinkingPhraseStartDelay(2000, 3000, Math.random));
    return () => {
      cancelled = true;
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    };
  }, [active]);
  return value;
}

export function ReplyActivityIndicator({ showLabel = false, label, labelOverride, className = "", iconSizePx = 27, pulseMinSizePx, pulseMaxSizePx, visualScale = 1, "aria-hidden": ariaHidden }: {
  readonly showLabel?: boolean;
  readonly label?: string;
  readonly labelOverride?: string;
  readonly className?: string;
  readonly iconSizePx?: number;
  readonly pulseMinSizePx?: number;
  readonly pulseMaxSizePx?: number;
  readonly visualScale?: number;
  readonly "aria-hidden"?: "true" | "false";
}): ReactElement {
  const containerSize = pulseMinSizePx !== undefined || pulseMaxSizePx !== undefined
    ? Math.max(16, Math.ceil(Math.max(iconSizePx, pulseMinSizePx ?? iconSizePx, pulseMaxSizePx ?? iconSizePx) * visualScale))
    : 27;
  const innerSize = Math.ceil(iconSizePx * visualScale);
  const rotated = useThinkingPhrase(showLabel && !label && !labelOverride);
  const resolvedLabel = showLabel ? (labelOverride ?? label ?? rotated ?? FALLBACK) : null;
  const containerClass = ["flex w-fit max-w-full items-center justify-start gap-[3px] text-left text-[13px] leading-5 tracking-normal text-text_default_tertiary pointer-events-none select-none", className].filter(Boolean).join(" ").trim();
  return (
    <div className={containerClass} data-testid="streaming-rose-loader" aria-hidden={ariaHidden}>
      <WebuiInline justify="center" className="relative shrink-0 overflow-visible" style={{ width: `${containerSize}px`, height: `${containerSize}px`, minWidth: `${containerSize}px`, minHeight: `${containerSize}px` }}>
        <WebuiLottie play loop speed={0.8} name="streaming-rose-loader" data={streamingRoseLoaderData} className="h-full w-full" style={{ width: `${innerSize}px`, height: `${innerSize}px` }} />
      </WebuiInline>
      {resolvedLabel ? (
        <span className="min-w-0 truncate text-sm leading-5 text-text_default_tertiary" style={{ marginTop: "6px" }} data-testid="streaming-rose-loader-label">{resolvedLabel}</span>
      ) : null}
    </div>
  );
}

export function ReplyAfterQueryStreamingPlaceholder(): ReactElement {
  return <div className="mb-4 min-h-9 w-full flow-root pointer-events-none" data-testid="message-after-query-streaming-placeholder" aria-hidden="true" />;
}
