import { createHash } from 'node:crypto';

import type {
  LocalPluginAgentRoster,
  LocalRuntimeToolContext,
  LocalTaskToolInput,
} from '@mavis/agent-tools/desktop';
import {
  resolveTaskTarget,
  type AgentReferenceResolver,
  type LocalTaskTargetFacts,
} from '../agent/port.js';
import {
  SUBAGENT_TELEMETRY_EVENT,
  emitSubagentTelemetry,
  inferNameResolutionSource,
  telemetryErrorCode,
} from '../agent/subagent-telemetry.js';
import type { ModuleMetricsReporter } from '../common/metrics.js';
import type { LocalSessionRecord } from '../sessions/controller.js';
import { isDeterministicTaskFailureCode } from './local-task-input.js';

export interface LocalTaskAgentResolverHost {
  agentResolver: AgentReferenceResolver;
  metrics?: ModuleMetricsReporter;
  emitBusEvent?: (type: string, payload: Record<string, unknown>) => void;
}

/** Built-in owner that stores Plugin Agent Task Sessions; the frozen definition is authoritative. */
export const PLUGIN_AGENT_STORAGE_OWNER = 'worker';

interface DispatchFailureScope {
  readonly scope: string;
  readonly keys: Set<string>;
}

const MAX_TRACKED_PARENT_TURNS = 4;
const dispatchFailures = new WeakMap<object, DispatchFailureScope[]>();

export function taskDispatchConfigKey(input: {
  taskInput: LocalTaskToolInput;
  target: LocalTaskTargetFacts;
  parentSession: LocalSessionRecord;
  toolCtx: LocalRuntimeToolContext;
}): string {
  const { taskInput, target, parentSession, toolCtx } = input;
  const plugin = target.pluginAgent;
  const config = {
    agent: [
      target.exactOwnerName,
      target.resolvedAgentName,
      target.canonicalViewName,
      target.canonicalRole ?? '',
      target.trustedBuiltin ? 'builtin' : 'external',
      target.source,
      plugin?.scopedName ?? '',
      plugin?.packageDigest ?? '',
      plugin?.sourceFormat ?? '',
      plugin?.origin ?? '',
    ],
    tools: [
      plugin?.tools ?? [],
      plugin?.disallowedTools ?? [],
      plugin?.mcpServers ?? [],
      plugin?.skills ?? [],
      plugin?.extensionSkills ?? [],
      plugin?.declaredMcpServers ?? [],
      toolCtx.parentAgentConfig?.tools ?? [],
      toolCtx.parentAgentConfig?.ptc_enabled ?? null,
      toolCtx.parentAgentConfig?.tool_list_authoritative ?? null,
    ],
    model: [
      taskInput.model ?? '',
      taskInput.effort ?? '',
      parentSession.effectiveModel ?? '',
      parentSession.effectiveModelVariant ?? '',
      parentSession.effectiveModelThinking
        ? JSON.stringify(parentSession.effectiveModelThinking)
        : '',
      plugin?.model ?? '',
      plugin?.effort ?? '',
    ],
    capabilities: [
      toolCtx.canConsumeBackgroundTaskOutput === true,
      toolCtx.canConsumeBackgroundBashOutput === true,
    ],
  };
  return createHash('sha256').update(JSON.stringify(config)).digest('hex');
}

export function deterministicDispatchFailure(
  host: object,
  parentSessionId: string,
  toolCtx: LocalRuntimeToolContext,
  configKey: string,
): string | undefined {
  const scope = parentTurnScope(parentSessionId, toolCtx.turnId);
  const entry = dispatchFailures.get(host)?.find((candidate) => candidate.scope === scope);
  return entry?.keys.has(configKey)
    ? 'The identical task configuration already failed deterministically in this Turn; retrying it without changing the agent, tools, or model cannot succeed.'
    : undefined;
}

export function recordDeterministicDispatchFailure(input: {
  host: object;
  parentSessionId: string;
  toolCtx: LocalRuntimeToolContext;
  configKey: string;
  errorCode: string | undefined;
}): void {
  if (!isDeterministicTaskFailureCode(input.errorCode)) return;
  const scope = parentTurnScope(input.parentSessionId, input.toolCtx.turnId);
  let scopes = dispatchFailures.get(input.host);
  if (!scopes) {
    scopes = [];
    dispatchFailures.set(input.host, scopes);
  }
  let entry = scopes.find((candidate) => candidate.scope === scope);
  if (!entry) {
    entry = { scope, keys: new Set() };
    scopes.push(entry);
    if (scopes.length > MAX_TRACKED_PARENT_TURNS) scopes.shift();
  }
  entry.keys.add(input.configKey);
}

function parentTurnScope(parentSessionId: string, turnId: string): string {
  return `${parentSessionId}\0${turnId}`;
}

export async function resolveLocalTaskAgentTarget(
  host: LocalTaskAgentResolverHost,
  agentName: string | undefined,
  pluginAgents?: LocalPluginAgentRoster,
): Promise<LocalTaskTargetFacts | undefined> {
  if (!agentName) return undefined;
  const requested = agentName.trim();
  if (!requested) return undefined;
  const explicitAgent = requested.toLowerCase().startsWith('agent:');
  // Custom Agent display names may contain `:`; only a roster hit claims the name.
  const scoped =
    !explicitAgent && requested.includes(':') ? pluginAgents?.resolve(requested) : undefined;
  if (scoped) return resolvePluginTarget(host, requested, scoped);

  let source = inferNameResolutionSource(requested);
  try {
    const resolved = await resolveTaskTarget(host.agentResolver, requested);
    source = inferNameResolutionSource(requested, resolved.resolvedAgentName);
    emitSubagentTelemetry(host, SUBAGENT_TELEMETRY_EVENT.resolve, { source, success: true });
    return resolved;
  } catch (error) {
    if (isUnknownAgentError(error) && !explicitAgent) {
      const bare = uniqueBarePluginAgent(pluginAgents, requested);
      if (bare) return resolvePluginTarget(host, requested, bare);
    }
    emitSubagentTelemetry(host, SUBAGENT_TELEMETRY_EVENT.resolve, {
      source,
      success: false,
      ...(telemetryErrorCode(error) ? { error_code: telemetryErrorCode(error)! } : {}),
    });
    if (isUnknownAgentError(error)) return undefined;
    throw error;
  }
}

export async function resolveLocalTaskAgentName(
  host: LocalTaskAgentResolverHost,
  agentName: string | undefined,
): Promise<string | undefined> {
  return (await resolveLocalTaskAgentTarget(host, agentName))?.resolvedAgentName;
}

/** Session creation fields for a resolved Task target. */
export function taskSessionOwner(target: LocalTaskTargetFacts): {
  readonly agentName: string;
  readonly pluginAgentDefinition?: NonNullable<LocalTaskTargetFacts['pluginAgent']>;
} {
  if (!target.pluginAgent) return { agentName: target.resolvedAgentName };
  return { agentName: PLUGIN_AGENT_STORAGE_OWNER, pluginAgentDefinition: target.pluginAgent };
}

function resolvePluginTarget(
  host: LocalTaskAgentResolverHost,
  requested: string,
  agent: ReturnType<LocalPluginAgentRoster['resolve']>,
): LocalTaskTargetFacts | undefined {
  emitSubagentTelemetry(host, SUBAGENT_TELEMETRY_EVENT.resolve, {
    source: 'plugin',
    success: agent !== undefined,
    ...(agent ? {} : { error_code: 'UNKNOWN_AGENT_NAME' }),
  });
  if (!agent) return undefined;
  return {
    requestedName: requested,
    exactOwnerName: agent.scopedName,
    resolvedAgentName: agent.scopedName,
    canonicalViewName: agent.scopedName,
    trustedBuiltin: false,
    source: 'plugin',
    pluginAgent: agent,
  };
}

function uniqueBarePluginAgent(
  pluginAgents: LocalPluginAgentRoster | undefined,
  requested: string,
): ReturnType<LocalPluginAgentRoster['resolve']> {
  if (!pluginAgents) return undefined;
  const key = requested.normalize('NFKC').toLowerCase();
  const matches = pluginAgents
    .list()
    .filter((agent) => agent.agentName.normalize('NFKC').toLowerCase() === key);
  return matches.length === 1 ? matches[0] : undefined;
}

function isUnknownAgentError(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  const code = (error as { code?: unknown }).code;
  return code === 'UNKNOWN_AGENT_NAME' || code === 'AGENT_NOT_FOUND';
}
