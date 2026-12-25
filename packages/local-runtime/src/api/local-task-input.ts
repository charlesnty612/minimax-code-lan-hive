import {
  hasConversationTaskModelSelection,
  normalizeConversationSessionTitle,
  type ConversationTaskModelSelection,
} from '@mavis/conversation-contract';
import type { LocalTaskToolInput } from '@mavis/agent-tools/desktop';

/** Stable code thrown by capability assembly when a child catalog cannot be built. */
export const TOOL_CATALOG_INCONSISTENT_CODE = 'tool_catalog_inconsistent';

/** Reads a structured error code without inspecting natural-language messages. */
export function taskErrorCode(error: unknown): string | undefined {
  if (error === null || typeof error !== 'object') return undefined;
  const code = Reflect.get(error, 'code');
  if (typeof code === 'string' && code.trim()) return code.trim();
  if (error instanceof AggregateError) {
    for (const nested of error.errors) {
      const nestedCode = taskErrorCode(nested);
      if (nestedCode) return nestedCode;
    }
  }
  const cause = Reflect.get(error, 'cause');
  return cause === error ? undefined : taskErrorCode(cause);
}

export function isDeterministicTaskFailureCode(code: string | undefined): boolean {
  return code === TOOL_CATALOG_INCONSISTENT_CODE;
}

/** Shared Task boundary for foreground and background child creation. */
export function normalizeLocalTaskInput(input: LocalTaskToolInput): LocalTaskToolInput {
  if (Object.hasOwn(input, 'model_config_id')) {
    throw new Error('Task model_config_id is not supported. Use model and effort.');
  }
  const description = normalizeConversationSessionTitle(input.description);
  if (!description) {
    throw new Error('Task description must contain 1-50 Unicode characters after normalization.');
  }
  const model = normalizeTaskOverride(input.model, 'model');
  const effort = normalizeTaskOverride(input.effort, 'effort');
  return {
    ...input,
    description,
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
  };
}

export function taskModelSelectionFor(
  input: Pick<LocalTaskToolInput, 'model' | 'effort'>,
): ConversationTaskModelSelection | undefined {
  const selection: ConversationTaskModelSelection = {
    ...(input.model ? { model: input.model } : {}),
    ...(input.effort ? { effort: input.effort } : {}),
  };
  return hasConversationTaskModelSelection(selection) ? selection : undefined;
}

function normalizeTaskOverride(
  value: string | undefined,
  field: 'model' | 'effort',
): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim();
  if (!normalized) throw new Error(`Task ${field} must not be blank.`);
  return normalized;
}
