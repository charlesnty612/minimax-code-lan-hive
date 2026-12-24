// The rail's pins: the pinned sessions, and the pins and names of projects.
//
// "Pin" is the word for this everywhere now (ADR 0028 § Further Notes): an
// *overlay* in this client is a floating layer above the page, and a pinned
// session is not one. The module was called `use-session-rail-overlays` while the
// glossary still used the word for both, which is exactly the collision the
// decision record resolves.
//
// It used to live in the shell's rail hook, which read the platform storage
// adapter for it. The state belongs to Sessions — the pins are part of the
// catalogue the rail presents — and the read belongs behind the feature's own
// surface, so both moved here; the adapter arrives as the injected capability
// the composition root supplies.
//
// Runtime pins and sidebar sections are the authority when the host exposes
// them (`getSidebarState`/`pinSidebarItem`/`updateSidebarSection`): the rail
// renders what the runtime stores and writes through it, so the Agent's
// `sidebar_*` tools and the WebUI agree. Browser storage remains the fallback
// for a host that wires no runtime sidebar state (the legacy overlay keys and
// their normalization stay in `platform/storage.ts`).
import { useCallback, useEffect, useRef, useState } from "react";

import type {
  WebuiProjectRenameRequest,
  WebuiProjectRenameResult,
  WebuiSidebarItemMoveRequest,
  WebuiSidebarItemMoveResult,
  WebuiSidebarBlockOrderRequest,
  WebuiSidebarBlockOrderResult,
  WebuiSidebarSessionOrderRequest,
  WebuiSidebarSessionOrderResult,
  WebuiSidebarPinnedOrderRequest,
  WebuiSidebarPinnedOrderResult,
  WebuiSidebarPinRequest,
  WebuiSidebarPinResult,
  WebuiSidebarSectionCreateRequest,
  WebuiSidebarSectionCreateResult,
  WebuiSidebarSectionDeleteRequest,
  WebuiSidebarSectionDeleteResult,
  WebuiSidebarSectionUpdateRequest,
  WebuiSidebarSectionUpdateResult,
  WebuiSidebarSectionsState,
  WebuiSidebarState,
} from "../../../../shared/contracts/session.js";
import {
  mergeWebuiRailPinnedOrder,
  pinnedOrderOfState,
  webuiRailProjectKey,
  type WebuiRailPinnedAgent,
  type WebuiRailPinnedOrder,
} from "../projection/rail-groups.js";
import type {
  WebuiClientProject,
  WebuiClientSession,
} from "../contracts/session-view.js";

/** The per-session overlay retained by the rail. */
export type WebuiSessionPinKind = "pins";

/** What the overlays need from browser storage, satisfied by that adapter. */
export interface WebuiRailPinStorage {
  readonly readSessionPins: (
    kind: WebuiSessionPinKind,
  ) => Record<string, boolean>;
  readonly toggleSessionPins: (
    kind: WebuiSessionPinKind,
    sessionId: string,
  ) => Record<string, boolean>;
  readonly readProjectPins: () => Record<string, boolean>;
  readonly toggleProjectPin: (projectKey: string) => Record<string, boolean>;
  readonly readProjectNames: () => Record<string, string>;
  readonly writeProjectName: (
    projectKey: string,
    name: string,
  ) => Record<string, string>;
  readonly readPinnedOrder?: () => WebuiRailPinnedOrder;
  readonly writePinnedOrder?: (
    items: WebuiRailPinnedOrder,
  ) => WebuiRailPinnedOrder;
  readonly readPinnedOrderFallback?: () => boolean;
  readonly writePinnedOrderFallback?: (value: boolean) => void;
}

/** The runtime sidebar capability the rail reads and writes when wired. */
export interface WebuiRailSidebarRuntime {
  readonly getSidebarState?: () => Promise<WebuiSidebarState>;
  readonly pinSidebarItem?: (
    request: WebuiSidebarPinRequest,
  ) => Promise<WebuiSidebarPinResult>;
  readonly updateSidebarSection?: (
    request: WebuiSidebarSectionUpdateRequest,
  ) => Promise<WebuiSidebarSectionUpdateResult>;
  readonly createSidebarSection?: (
    request: WebuiSidebarSectionCreateRequest,
  ) => Promise<WebuiSidebarSectionCreateResult>;
  readonly deleteSidebarSection?: (
    request: WebuiSidebarSectionDeleteRequest,
  ) => Promise<WebuiSidebarSectionDeleteResult>;
  readonly moveSidebarItem?: (
    request: WebuiSidebarItemMoveRequest,
  ) => Promise<WebuiSidebarItemMoveResult>;
  readonly setSidebarBlockOrder?: (
    request: WebuiSidebarBlockOrderRequest,
  ) => Promise<WebuiSidebarBlockOrderResult>;
  readonly setSidebarSessionOrder?: (
    request: WebuiSidebarSessionOrderRequest,
  ) => Promise<WebuiSidebarSessionOrderResult>;
  readonly setSidebarPinnedOrder?: (
    request: WebuiSidebarPinnedOrderRequest,
  ) => Promise<WebuiSidebarPinnedOrderResult>;
  readonly renameProject?: (
    request: WebuiProjectRenameRequest,
  ) => Promise<WebuiProjectRenameResult>;
  readonly archiveProjectSessions?: (request: { readonly project_id: number }) => Promise<{ readonly archived: readonly string[]; readonly skipped: readonly string[]; readonly failed: readonly string[] }>;
  readonly manageHiddenProjects?: (request: import("../../../../shared/operation-names.js").OperationSpec["manageHiddenProjects"]["request"]) => Promise<import("../../../../shared/operation-names.js").OperationSpec["manageHiddenProjects"]["response"]>;
}

export interface SessionRailPins {
  readonly pinnedSessions: Record<string, boolean>;
  readonly pinnedProjects: Record<string, boolean>;
  readonly projectNames: Record<string, string>;
  /** The runtime sidebar sections state, when the host exposes it. */
  readonly sidebarSections?: WebuiSidebarSectionsState;
  /** Whether runtime sidebar writes are available (rather than storage fallback). */
  readonly sidebarRuntimeAvailable: boolean;
  /** Manual top-to-bottom order of pinned sessions and projects. */
  readonly pinnedOrder: WebuiRailPinnedOrder;
  /** Hydrated runtime agent pins, keyed by pin id. */
  readonly pinnedAgents: Readonly<Record<string, WebuiRailPinnedAgent>>;
  /** Visible pinned/section session ids; may lie beyond the loaded page. */
  readonly sidebarMemberSessionIds: readonly string[];
  /** Visible pinned/section project records; may lie beyond the loaded page. */
  readonly sidebarMemberProjects: readonly WebuiClientProject[];
  /** Persist a new pinned-region order, falling back to browser storage when unsupported. */
  readonly reorderPinnedItems: (items: WebuiRailPinnedOrder) => void;
  /** Toggle one session's pin and take the persisted map as truth. */
  readonly toggleSessionPins: (
    kind: WebuiSessionPinKind,
    sessionId: string,
  ) => void;
  readonly toggleProjectPin: (projectKey: string) => void;
  /** Toggle one runtime agent pin, keeping the mixed order in sync. */
  readonly toggleAgentPin: (
    agentId: string,
    agent?: WebuiRailPinnedAgent,
  ) => void;
  /** Persist a project's display name. The prompt that asks for it stays UI. */
  readonly renameProject: (projectKey: string, name: string) => void;
  /** Collapse or expand one runtime sidebar section. */
  readonly toggleSectionCollapsed: (
    sectionId: string,
    collapsed: boolean,
  ) => void;
}

export function useSessionRailPins(
  storage: WebuiRailPinStorage,
  runtime?: WebuiRailSidebarRuntime,
  options: {
    readonly refreshToken?: number;
    readonly onChanged?: () => void;
    readonly onSidebarMembers?: (members: {
      readonly sessions: readonly WebuiClientSession[];
    }) => void;
  } = {},
): SessionRailPins {
  const runtimeWired = Boolean(
    runtime?.getSidebarState &&
      runtime.pinSidebarItem &&
      runtime.updateSidebarSection,
  );
  const [runtimeAvailable, setRuntimeAvailable] = useState(runtimeWired);
  const runtimeEnabled = runtimeWired && runtimeAvailable;
  const runtimeProjectNaming = runtimeEnabled && Boolean(runtime?.renameProject);
  const [pinnedOrderFallback, setPinnedOrderFallback] = useState(
    () => storage.readPinnedOrderFallback?.() ?? false,
  );
  const runtimePinnedOrderEnabled =
    runtimeEnabled &&
    Boolean(runtime?.setSidebarPinnedOrder) &&
    !pinnedOrderFallback;
  const [pinnedSessions, setPinnedSessions] = useState<Record<string, boolean>>(
    () => storage.readSessionPins("pins"),
  );
  const [pinnedProjects, setPinnedProjects] = useState<Record<string, boolean>>(
    () => storage.readProjectPins(),
  );
  const [pinnedAgents, setPinnedAgents] = useState<
    Readonly<Record<string, WebuiRailPinnedAgent>>
  >({});
  const [sidebarMemberSessionIds, setSidebarMemberSessionIds] = useState<
    readonly string[]
  >([]);
  const [sidebarMemberProjects, setSidebarMemberProjects] = useState<
    readonly WebuiClientProject[]
  >([]);
  const onSidebarMembersRef = useRef(options.onSidebarMembers);
  onSidebarMembersRef.current = options.onSidebarMembers;
  const [projectNames, setProjectNames] = useState<Record<string, string>>(
    () => (runtimeProjectNaming ? {} : storage.readProjectNames()),
  );
  useEffect(() => {
    setProjectNames(runtimeProjectNaming ? {} : storage.readProjectNames());
  }, [runtimeProjectNaming, storage]);
  const [sidebarSections, setSidebarSections] = useState<
    WebuiSidebarSectionsState | undefined
  >(undefined);
  const [pinnedOrder, setPinnedOrder] = useState<WebuiRailPinnedOrder>(
    () => storage.readPinnedOrder?.() ?? [],
  );
  const refreshToken = options.refreshToken;
  const sectionWriteVersions = useRef(new Map<string, number>());

  useEffect(() => {
    if (!runtimeEnabled || !runtime?.getSidebarState) return;
    let alive = true;
    void runtime
      .getSidebarState()
      .then((state) => {
        if (!alive) return;
        setRuntimeAvailable(true);
        setSidebarSections(state.sections);
        setPinnedSessions(pinsOf(state, "session"));
        setPinnedProjects(pinsOf(state, "project"));
        setPinnedAgents(agentsOf(state));
        const members = sidebarMembersOf(state);
        setSidebarMemberSessionIds(members.sessionIds);
        setSidebarMemberProjects(members.projects);
        onSidebarMembersRef.current?.({ sessions: members.sessions });
        const runtimeOrder = pinnedOrderOfState(state);
        setPinnedOrder(
          runtimePinnedOrderEnabled
            ? runtimeOrder
            : mergeWebuiRailPinnedOrder(
                runtimeOrder,
                storage.readPinnedOrder?.() ?? [],
              ),
        );
      })
      .catch(() => {
        // A host without runtime sidebar state falls back to browser storage.
        if (alive) {
          setRuntimeAvailable(false);
          setPinnedOrder(storage.readPinnedOrder?.() ?? []);
          setSidebarMemberSessionIds([]);
          setSidebarMemberProjects([]);
        }
      });
    return () => {
      alive = false;
    };
  }, [
    runtimeEnabled,
    runtime?.getSidebarState,
    runtimePinnedOrderEnabled,
    refreshToken,
    storage,
  ]);

  const toggleSessionPins = useCallback(
    (kind: WebuiSessionPinKind, sessionId: string) => {
      if (runtimeEnabled && runtime?.pinSidebarItem) {
        const pinned = !Boolean(pinnedSessions[sessionId]);
        setPinnedSessions((current) => {
          const next = { ...current };
          if (pinned) next[sessionId] = true;
          else delete next[sessionId];
          return next;
        });
        setPinnedOrder((current) => {
          const without = current.filter(
            (entry) =>
              !(entry.item_type === "session" && entry.id === sessionId),
          );
          return pinned
            ? [...without, { item_type: "session" as const, id: sessionId }]
            : without;
        });
        void runtime
          .pinSidebarItem({ item_type: "session", id: sessionId, pinned })
          .then(() => {
            options.onChanged?.();
          })
          .catch(() => undefined);
        return;
      }
      const toggled = storage.toggleSessionPins(kind, sessionId);
      setPinnedSessions(toggled);
      setPinnedOrder((current) => {
        const without = current.filter(
          (entry) =>
            !(entry.item_type === "session" && entry.id === sessionId),
        );
        const next = toggled[sessionId]
          ? [...without, { item_type: "session" as const, id: sessionId }]
          : without;
        return storage.writePinnedOrder?.(next) ?? next;
      });
    },
    [runtimeEnabled, runtime?.pinSidebarItem, pinnedSessions, storage, options.onChanged],
  );
  const toggleProjectPin = useCallback(
    (projectKey: string) => {
      if (runtimeEnabled && runtime?.pinSidebarItem) {
        const pinned = !Boolean(pinnedProjects[projectKey]);
        const previousPinned = pinnedProjects;
        const previousOrder = pinnedOrder;
        setPinnedProjects((current) => {
          const next = { ...current };
          if (pinned) next[projectKey] = true;
          else delete next[projectKey];
          return next;
        });
        setPinnedOrder((current) => {
          const without = current.filter(
            (entry) =>
              !(entry.item_type === "project" && entry.id === projectKey),
          );
          return pinned
            ? [...without, { item_type: "project" as const, id: projectKey }]
            : without;
        });
        void runtime
          .pinSidebarItem({ item_type: "project", id: projectKey, pinned })
          .then(() => {
            options.onChanged?.();
          })
          .catch(() => {
            setPinnedProjects(previousPinned);
            setPinnedOrder(previousOrder);
          });
        return;
      }
      const toggled = storage.toggleProjectPin(projectKey);
      setPinnedProjects(toggled);
      setPinnedOrder((current) => {
        const without = current.filter(
          (entry) =>
            !(entry.item_type === "project" && entry.id === projectKey),
        );
        const next = toggled[projectKey]
          ? [...without, { item_type: "project" as const, id: projectKey }]
          : without;
        return storage.writePinnedOrder?.(next) ?? next;
      });
    },
    [
      runtimeEnabled,
      runtime?.pinSidebarItem,
      pinnedProjects,
      pinnedOrder,
      storage,
      options.onChanged,
    ],
  );
  const toggleAgentPin = useCallback(
    (agentId: string, agent?: WebuiRailPinnedAgent) => {
      if (!runtimeEnabled || !runtime?.pinSidebarItem) return;
      const pinned = !Boolean(pinnedAgents[agentId]);
      const previousAgents = pinnedAgents;
      const previousOrder = pinnedOrder;
      setPinnedAgents((current) => {
        const next = { ...current };
        if (pinned) next[agentId] = agent ?? { id: agentId, name: agentId };
        else delete next[agentId];
        return next;
      });
      setPinnedOrder((current) => {
        const without = current.filter(
          (entry) =>
            !(entry.item_type === "agent" && entry.id === agentId),
        );
        return pinned
          ? [...without, { item_type: "agent" as const, id: agentId }]
          : without;
      });
      void runtime
        .pinSidebarItem({ item_type: "agent", id: agentId, pinned })
        .then(() => {
          options.onChanged?.();
        })
        .catch(() => {
          setPinnedAgents(previousAgents);
          setPinnedOrder(previousOrder);
        });
    },
    [
      runtimeEnabled,
      runtime?.pinSidebarItem,
      pinnedAgents,
      pinnedOrder,
      options.onChanged,
    ],
  );
  const renameProject = useCallback(
    (projectKey: string, name: string) => {
      if (runtimeProjectNaming) return;
      setProjectNames(storage.writeProjectName(projectKey, name));
    },
    [runtimeProjectNaming, storage],
  );
  const toggleSectionCollapsed = useCallback(
    (sectionId: string, collapsed: boolean) => {
      if (!runtimeEnabled || !runtime?.updateSidebarSection) return;
      setSidebarSections((current) =>
        current
          ? {
              ...current,
              collapsed: collapsed
                ? { ...current.collapsed, [sectionId]: true }
                : Object.fromEntries(
                    Object.entries(current.collapsed).filter(
                      ([id]) => id !== sectionId,
                    ),
                  ),
            }
          : current,
      );
      // The optimistic state is the click itself. Persist in place without
      // calling `onChanged`: a host that publishes `sidebar.changed` refreshes
      // in the background (the rail keeps its mounted tree), and a host that
      // does not publish events still already has the new collapse state.
      const version = (sectionWriteVersions.current.get(sectionId) ?? 0) + 1;
      sectionWriteVersions.current.set(sectionId, version);
      void runtime
        .updateSidebarSection({ section: sectionId, collapsed })
        .then(() => {
          if (sectionWriteVersions.current.get(sectionId) !== version) return;
          if (pinnedOrderFallback) {
            setPinnedOrderFallback(false);
            storage.writePinnedOrderFallback?.(false);
          }
        })
        .catch(() => {
          // Only the newest write owns the optimistic state. A stale failure
          // must not undo a later click in an expand/collapse burst.
          if (sectionWriteVersions.current.get(sectionId) !== version) return;
          setSidebarSections((current) => {
            if (!current) return current;
            const currentlyCollapsed = current.collapsed[sectionId] === true;
            if (currentlyCollapsed !== collapsed) return current;
            const nextCollapsed = { ...current.collapsed };
            if (collapsed) delete nextCollapsed[sectionId];
            else nextCollapsed[sectionId] = true;
            return { ...current, collapsed: nextCollapsed };
          });
        });
    },
    [runtimeEnabled, runtime?.updateSidebarSection],
  );
  const reorderPinnedItems = useCallback(
    (items: WebuiRailPinnedOrder) => {
      setPinnedOrder(items);
      if (!runtimePinnedOrderEnabled || !runtime?.setSidebarPinnedOrder) {
        setPinnedOrder(storage.writePinnedOrder?.(items) ?? items);
        return;
      }
      void runtime
        .setSidebarPinnedOrder({
          items: items.map((item) => ({
            item_type: item.item_type,
            id: item.id,
            ...(item.project_key ? { project_key: item.project_key } : {}),
          })),
        })
        .then(() => {
          options.onChanged?.();
        })
        .catch((reason: unknown) => {
          const message =
            reason instanceof Error ? reason.message : String(reason ?? "");
          if (
            /does not expose|unknown operation|not registered|unsupported|session or project|item_type/iu.test(
              message,
            )
          ) {
            setPinnedOrderFallback(true);
            storage.writePinnedOrderFallback?.(true);
          }
          const stored = storage.writePinnedOrder?.(items) ?? items;
          setPinnedOrder(stored);
        });
    },
    [
      runtimePinnedOrderEnabled,
      runtime?.setSidebarPinnedOrder,
      pinnedOrderFallback,
      storage,
      options.onChanged,
    ],
  );
  return {
    pinnedSessions,
    pinnedProjects,
    projectNames,
    ...(sidebarSections ? { sidebarSections } : {}),
    sidebarRuntimeAvailable: runtimeEnabled,
    pinnedOrder,
    pinnedAgents,
    sidebarMemberSessionIds,
    sidebarMemberProjects,
    reorderPinnedItems,
    toggleSessionPins,
    toggleProjectPin,
    toggleAgentPin,
    renameProject,
    toggleSectionCollapsed,
  };
}

function pinsOf(
  state: WebuiSidebarState,
  itemType: "session" | "project",
): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const item of state.pins) {
    if (item.item_type !== itemType) continue;
    result[item.item_type === "project" ? item.workspace_dir ?? item.id : item.id] = true;
  }
  return result;
}

function agentsOf(
  state: WebuiSidebarState,
): Readonly<Record<string, WebuiRailPinnedAgent>> {
  const result: Record<string, WebuiRailPinnedAgent> = {};
  for (const item of state.pins) {
    if (item.item_type !== "agent") continue;
    const details = item.agent;
    result[item.id] = {
      id: item.id,
      name: details?.name ?? item.id,
      ...(details?.displayName ? { displayName: details.displayName } : {}),
      ...(details?.rootSessionId
        ? { rootSessionId: details.rootSessionId }
        : {}),
      ...(details?.defaultWorkspaceDir
        ? { defaultWorkspaceDir: details.defaultWorkspaceDir }
        : {}),
      ...(details?.agentRole ? { agentRole: details.agentRole } : {}),
      ...(details?.avatar ? { avatar: details.avatar } : {}),
    };
  }
  return result;
}

function sidebarMembersOf(state: WebuiSidebarState): {
  readonly sessions: readonly WebuiClientSession[];
  readonly sessionIds: readonly string[];
  readonly projects: readonly WebuiClientProject[];
} {
  const sessions = new Map<string, WebuiClientSession>();
  const projects = new Map<string, WebuiClientProject>();
  const addSession = (record: WebuiClientSession | undefined): void => {
    if (!record) return;
    if (
      record.archived === true ||
      record.visibility === "hidden" ||
      record.sessionKind === "cron" ||
      record.sessionKind === "peek"
    ) return;
    sessions.set(record.sessionId, record);
  };
  const addProject = (record: WebuiClientProject | undefined): void => {
    if (!record || record.hidden) return;
    projects.set(
      webuiRailProjectKey({
        ...(record.projectKind === "default" ? { isDefaultWorkspace: true } : {}),
        workspaceDir: record.workspaceDir ?? undefined,
      }),
      record,
    );
  };
  for (const pin of state.pins) {
    if (pin.item_type === "session") addSession(pin.session);
    else if (pin.item_type === "project") addProject(pin.project);
  }
  for (const session of Object.values(state.sectionMembers?.sessions ?? {})) {
    addSession(session);
  }
  for (const project of Object.values(state.sectionMembers?.projects ?? {})) {
    addProject(project);
  }
  return {
    sessions: [...sessions.values()],
    sessionIds: [...sessions.keys()],
    projects: [...projects.values()],
  };
}
