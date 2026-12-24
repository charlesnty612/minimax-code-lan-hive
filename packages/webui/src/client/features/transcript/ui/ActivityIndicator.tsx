// Legacy transcript activity indicator: delegates the live pulse to the
// reply-stream published component and keeps the placeholder shells until the
// legacy transcript is deleted.
import type React from "react";
import { ReplyActivityIndicator } from "../../reply-stream/ui/ReplyActivityIndicator.public.js";

export function ActivityIndicator(props: {
  readonly showLabel?: boolean;
  readonly label?: string;
  readonly labelOverride?: string;
  readonly className?: string;
  readonly iconSizePx?: number;
  readonly pulseMinSizePx?: number;
  readonly pulseMaxSizePx?: number;
  readonly visualScale?: number;
  readonly "aria-hidden"?: "true" | "false";
}): React.JSX.Element {
  return <ReplyActivityIndicator {...props} />;
}

export interface MessageViewportStreamingLoaderProps {
  testId: string;
  slot?: React.ReactNode;
}

export function MessageViewportStreamingLoader(props: MessageViewportStreamingLoaderProps): React.JSX.Element {
  const { testId, slot } = props;
  return <div className="mb-4 min-h-9 w-full flow-root pointer-events-none" data-testid={testId}>{slot}</div>;
}

export function MessageAfterQueryStreamingPlaceholder(): React.JSX.Element {
  return <div className="mb-4 min-h-9 w-full flow-root pointer-events-none" data-testid="message-after-query-streaming-placeholder" aria-hidden="true" />;
}

export interface MessagePassiveLoadingPlaceholderProps {
  label?: string;
}

export function MessagePassiveLoadingPlaceholder(props: MessagePassiveLoadingPlaceholderProps): React.JSX.Element {
  const { label } = props;
  return (
    <div className="mb-4 min-h-9 w-full flow-root pointer-events-none" data-testid={label ? "message-passive-loading-status" : "message-passive-loading-placeholder"} aria-hidden={!label}>
      {label ? <ActivityIndicator showLabel labelOverride={label} /> : null}
    </div>
  );
}
