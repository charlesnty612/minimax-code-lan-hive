// Reply presentation contracts shared by the reply row and its retained leaves.
// These are leaf declarations: they import no projection or UI module.

/** Per-message toolbar actions offered for one reply. */
export type ReplyMessageActionCapabilities = {
  readonly fork?: boolean;
  readonly rewind?: boolean;
  readonly edit?: boolean;
};

export interface ReplyQuestionnaireResponseAnswer {
  /** The question text from the trailing `Q:` line, when available. */
  readonly question: string;
  /** One human-readable label per answer, kept in choice order. */
  readonly labels: readonly string[];
}

export interface ReplyQuestionnaireResponseSummary {
  readonly requestId: string;
  readonly schemaVersion?: string;
  readonly submittedAt?: string;
  readonly mode?: string;
  readonly source?: string;
  readonly featureKey?: string;
  readonly answers: readonly ReplyQuestionnaireResponseAnswer[];
}

/** The parsed `runtime.warning` envelope a warning row renders. */
export interface ReplyRuntimeWarningView {
  readonly message: string;
  readonly category?: string;
  readonly code?: string;
  readonly pluginName?: string;
  readonly hookEvent?: string;
  readonly source?: string;
}

export interface ReplyRuntimeWarningLabels {
  readonly title: string;
  readonly meta?: string;
  readonly body: string;
}
