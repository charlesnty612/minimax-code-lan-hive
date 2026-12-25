import { describe, expect, it, vi } from 'vitest';

import { startBackgroundLocalTask } from '../../src/background-task/runner.js';
import { runForegroundLocalTask } from '../../src/api/local-task-runner.js';
import type { LocalTaskRunnerHostWithSessionLookup } from '../../src/api/local-task-host.js';
import type { LocalSessionRecord } from '../../src/sessions/controller.js';

const PLUGIN_AGENT = {
  scopedName: 'review:security',
  pluginName: 'review',
  agentName: 'security',
  sourceFormat: 'minimax' as const,
  packageDigest: 'sha256:review',
  pluginRoot: '/plugins/review',
  description: 'Reviews security-sensitive changes.',
  systemPrompt: 'You review security.',
  tools: ['read'],
};

function sessionRecord(sessionId: string, overrides: Partial<LocalSessionRecord> = {}) {
  return {
    sessionId,
    agentName: 'mavis',
    workspaceDir: '/workspace',
    runtime: 'pi-agent',
    sessionType: 'branch',
    archived: false,
    status: 'idle',
    createdAtMs: 1_000,
    updatedAtMs: 1_000,
    ...overrides,
  } as LocalSessionRecord;
}

function createHost(
  completion: Promise<unknown> | (() => Promise<unknown>),
) {
  const nextCompletion = typeof completion === 'function' ? completion : () => completion;
  const createInputs: Record<string, unknown>[] = [];
  const terminalPatches: unknown[] = [];
  const submit = vi.fn(async () => ({ turnId: 'turn-task', completion: nextCompletion() }));
  const unknownAgent = async (): Promise<never> => {
    throw Object.assign(new Error('unknown agent'), { code: 'UNKNOWN_AGENT_NAME' });
  };
  const backgroundTaskService = {
    create: vi.fn(async (task: unknown) => task),
    patch: vi.fn(async () => ({})),
    patchIfNotTerminal: vi.fn(async (_taskId: string, patch: unknown) => {
      terminalPatches.push(patch);
      return { task: {}, patched: true };
    }),
    appendOutput: vi.fn(async () => ({
      taskId: 'task',
      kind: 'session_transcript' as const,
      uri: 'memory://output',
    })),
    finalizeOutput: vi.fn(async () => undefined),
    markDelivered: vi.fn(async () => []),
  };
  const host = {
    agentName: 'mavis',
    agentDisplayName: 'Mavis',
    agentResolver: {
      resolveAgentReadScope: unknownAgent,
      resolveAgentWriteTarget: unknownAgent,
      requireExactAgentKey: unknownAgent,
      resolveAgentExecutionTarget: unknownAgent,
    },
    runtimeConversation: {
      ingress: {
        submit,
      },
    },
    agentRoutes: {
      createSession: async (input: Record<string, unknown>) => {
        createInputs.push(input);
        return sessionRecord('child', { parentSessionId: 'parent', agentName: 'worker' });
      },
    },
    backgroundTaskService,
    nowMs: () => 2_000,
    configGetter: () => ({ dataDir: '/tmp/plugin-agent-task-data' }),
    resolveDefaultWorkspaceDir: () => '/fallback',
    acquireSessionTurnLock: async () => undefined,
  } as unknown as LocalTaskRunnerHostWithSessionLookup;
  return {
    host,
    createInputs,
    backgroundTaskService,
    terminalPatches,
    submit,
  };
}

function toolContext(pluginAgents?: { list(): unknown[]; resolve(name: string): unknown }) {
  return {
    sessionId: 'parent',
    turnId: 'turn-parent',
    agentName: 'mavis',
    toolCallId: 'call-task',
    ...(pluginAgents ? { pluginAgents } : {}),
  };
}

const roster = {
  list: () => [PLUGIN_AGENT],
  resolve: (name: string) =>
    name.trim().toLowerCase() === PLUGIN_AGENT.scopedName ? PLUGIN_AGENT : undefined,
};

describe('Plugin Agent Task runners', () => {
  it('starts a background Plugin Agent under the worker owner with the trusted definition', async () => {
    const { host, createInputs, backgroundTaskService } = createHost(new Promise(() => undefined));
    const result = await startBackgroundLocalTask({
      host,
      parentSession: sessionRecord('parent'),
      toolCtx: toolContext(roster) as never,
      taskInput: {
        agent_name: 'Review:Security',
        description: 'Audit auth',
        prompt: 'Audit the auth change',
      },
    });

    expect(result).toMatchObject({ status: 'started', subSessionId: 'child' });
    expect(createInputs).toHaveLength(1);
    expect(createInputs[0]).toMatchObject({
      agentName: 'worker',
      sessionKind: 'task',
      parentSessionId: 'parent',
      pluginAgentDefinition: PLUGIN_AGENT,
    });
    expect(backgroundTaskService.patch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        metadata: expect.objectContaining({ agentName: 'review:security' }),
      }),
    );
  });

  it('reports the scoped name to Plugin Hooks for a foreground Plugin Agent', async () => {
    const { host, createInputs } = createHost(
      Promise.resolve({
        turnId: 'turn-task',
        status: 'failed' as const,
        messages: [],
        error: 'Conversation turn failed',
      }),
    );
    const start = vi.fn(async () => undefined);
    const result = await runForegroundLocalTask({
      host,
      parentSession: sessionRecord('parent'),
      toolCtx: {
        ...toolContext(roster),
        pluginSubagentLifecycle: { start, cancel: vi.fn(), stop: vi.fn() },
      } as never,
      taskInput: {
        agent_name: 'review:security',
        description: 'Audit auth',
        prompt: 'Audit the auth change',
      },
    });

    expect(result).toMatchObject({ resolvedAgentName: 'review:security', subSessionId: 'child' });
    expect(createInputs[0]).toMatchObject({
      agentName: 'worker',
      pluginAgentDefinition: PLUGIN_AGENT,
    });
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ agentType: 'review:security', childSessionId: 'child' }),
      undefined,
    );
  });

  it('fails closed for a scoped name when the Turn has no Plugin Agent roster', async () => {
    const { host, createInputs } = createHost(new Promise(() => undefined));
    const result = await runForegroundLocalTask({
      host,
      parentSession: sessionRecord('parent'),
      toolCtx: toolContext() as never,
      taskInput: {
        agent_name: 'review:security',
        description: 'Audit auth',
        prompt: 'Audit the auth change',
      },
    });

    expect(result).toMatchObject({ status: 'failed', errorMessage: 'Unknown agent: review:security' });
    expect(createInputs).toHaveLength(0);
  });

  it('propagates tool_catalog_inconsistent and blocks redispatch with rewritten task text', async () => {
    const failed = () =>
      Promise.resolve({
        turnId: 'turn-task',
        status: 'failed' as const,
        messages: [],
        error: 'Tool catalog is inconsistent',
        errorCode: 'tool_catalog_inconsistent',
      });
    const { host, createInputs, submit } = createHost(failed);
    const baseInput = {
      agent_name: 'Review:Security',
      description: 'Audit auth',
      prompt: 'Audit the auth change',
    };
    const baseCtx = toolContext(roster) as never;

    const first = await runForegroundLocalTask({
      host,
      parentSession: sessionRecord('parent'),
      toolCtx: baseCtx,
      taskInput: baseInput,
    });
    const second = await runForegroundLocalTask({
      host,
      parentSession: sessionRecord('parent'),
      toolCtx: baseCtx,
      taskInput: {
        ...baseInput,
        description: 'Try the audit again',
        prompt: 'Please audit the same auth change again',
      },
    });

    expect(first).toMatchObject({
      status: 'failed',
      errorCode: 'tool_catalog_inconsistent',
      retryable: false,
    });
    expect(second).toMatchObject({
      status: 'failed',
      errorCode: 'tool_catalog_inconsistent',
      retryable: false,
    });
    expect(second.taskId).toBeUndefined();
    expect(createInputs).toHaveLength(1);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('allows changed model, changed permissions, a new parent Turn, and ordinary transient failures', async () => {
    const failedCatalog = () =>
      Promise.resolve({
        turnId: 'turn-task',
        status: 'failed' as const,
        messages: [],
        error: 'Tool catalog is inconsistent',
        errorCode: 'tool_catalog_inconsistent',
      });
    const input = {
      agent_name: 'Review:Security',
      description: 'Audit auth',
      prompt: 'Audit the auth change',
    };
    const { host, createInputs, submit } = createHost(failedCatalog);
    const first = await runForegroundLocalTask({
      host,
      parentSession: sessionRecord('parent'),
      toolCtx: toolContext(roster) as never,
      taskInput: input,
    });
    expect(first.errorCode).toBe('tool_catalog_inconsistent');

    const changedModel = await runForegroundLocalTask({
      host,
      parentSession: sessionRecord('parent'),
      toolCtx: toolContext(roster) as never,
      taskInput: { ...input, model: 'provider/other', effort: 'high' },
    });
    expect(changedModel.errorCode).toBe('tool_catalog_inconsistent');

    const changedPermissionsRoster = {
      list: () => [{ ...PLUGIN_AGENT, tools: ['read', 'write'] }],
      resolve: (name: string) =>
        name.trim().toLowerCase() === PLUGIN_AGENT.scopedName
          ? { ...PLUGIN_AGENT, tools: ['read', 'write'] }
          : undefined,
    };
    const changedPermissions = await runForegroundLocalTask({
      host,
      parentSession: sessionRecord('parent'),
      toolCtx: toolContext(changedPermissionsRoster) as never,
      taskInput: input,
    });
    expect(changedPermissions.errorCode).toBe('tool_catalog_inconsistent');

    const newTurn = await runForegroundLocalTask({
      host,
      parentSession: sessionRecord('parent'),
      toolCtx: { ...toolContext(roster), turnId: 'turn-parent-2' } as never,
      taskInput: input,
    });
    expect(newTurn.errorCode).toBe('tool_catalog_inconsistent');
    expect(createInputs).toHaveLength(4);
    expect(submit).toHaveBeenCalledTimes(4);

    const transient = createHost(
      Promise.resolve({
        turnId: 'turn-task',
        status: 'failed' as const,
        messages: [],
        error: 'Transient provider error',
      }),
    );
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await runForegroundLocalTask({
        host: transient.host,
        parentSession: sessionRecord('parent'),
        toolCtx: toolContext(roster) as never,
        taskInput: { agent_name: 'Review:Security', description: 'Audit auth', prompt: 'Audit auth' },
      });
      expect(result.errorCode).toBeUndefined();
      expect(result.retryable).toBeUndefined();
    }
    expect(transient.createInputs).toHaveLength(2);
    expect(transient.submit).toHaveBeenCalledTimes(2);
  });

  it('propagates a thrown tool_catalog_inconsistent Error and blocks the same configuration', async () => {
    const { host, createInputs, submit } = createHost(async () => {
      throw Object.assign(new Error('Tool catalog is inconsistent'), {
        code: 'tool_catalog_inconsistent',
      });
    });
    const base = {
      host,
      parentSession: sessionRecord('parent'),
      toolCtx: toolContext(roster) as never,
      taskInput: { agent_name: 'Review:Security', description: 'Audit auth', prompt: 'Audit auth' },
    };
    const first = await runForegroundLocalTask(base);
    const second = await runForegroundLocalTask(base);
    expect(first).toMatchObject({
      status: 'failed',
      errorCode: 'tool_catalog_inconsistent',
      retryable: false,
    });
    expect(second).toMatchObject({
      status: 'failed',
      errorCode: 'tool_catalog_inconsistent',
      retryable: false,
    });
    expect(createInputs).toHaveLength(1);
    expect(submit).toHaveBeenCalledTimes(1);
  });
});
