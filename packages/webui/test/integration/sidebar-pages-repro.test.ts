/**
 * Reproduces the sidebar first-page omission with synthetic runtime data:
 * pinned sessions/projects and section members older than the first page.
 */
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createWebuiRuntimeHost } from "../../src/runtime/assembly.js";
import { createOperationRegistry } from "../../src/server/operation/operations.js";
import { removeRealHostDataDir } from "./remove-real-host-data-dir.js";

const disposers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  try {
    for (const dispose of disposers.splice(0).reverse()) await dispose();
  } finally {
    vi.unstubAllEnvs();
    (await import("@mavis/config")).resetConfig();
  }
});

async function temporaryDataDir(prefix: string): Promise<string> {
  const dataDir = await mkdtemp(join(tmpdir(), prefix));
  disposers.push(() => removeRealHostDataDir(dataDir));
  await mkdir(join(dataDir, "workspace"), { recursive: true });
  return dataDir;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("sidebar first page omission repro", () => {
  it("hydrates pins and section members beyond the first session/project page", async () => {
    const dataDir = await temporaryDataDir("webui-sidebar-pages-repro-");
    const workspaceDir = join(dataDir, "workspace");
    await writeFile(join(dataDir, "config.yaml"), "{}\n", { mode: 0o600 });
    vi.stubEnv("MINIMAX_DATA_DIR", dataDir);
    const config = await import("@mavis/config");
    config.resetConfig();
    const realFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (/\/mavis\/api\/v[12]\/content/u.test(url)) {
        return new Response(
          JSON.stringify({ pass: true, safe: true, action: 1, errorCode: 0 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return realFetch(input, init);
    });
    disposers.push(() => fetchSpy.mockRestore());

    const assembled = await createWebuiRuntimeHost({ dataDir, appVersion: "sidebar-pages-repro" });
    disposers.push(() => assembled.host.apiHost.close());
    const registry = createOperationRegistry(assembled.harnessPort);
    const call = async (name: string, body: unknown): Promise<unknown> => {
      const entry = registry.get(name);
      if (!entry) throw new Error(`${name} was not registered`);
      return ((await entry.handle({ requestId: `${name}-1` }, body)) as { body?: unknown }).body;
    };

    const create = async (): Promise<string> => {
      const created = (await call("createSession", {
        name: "main",
        workspaceDir,
      })) as { session?: { sessionId?: string } };
      const id = created.session?.sessionId;
      if (!id) throw new Error("session was not created");
      return id;
    };

    const oldPinned: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      oldPinned.push(await create());
      await tick();
    }
    await tick();
    // 200 newer filler sessions push the three older pinned sessions past the
    // first page cap (normalizePageLimit caps listSessions at 200).
    for (let i = 0; i < 200; i += 1) await create();
    await tick();
    const newestPinned = await create();
    const pinnedIds = [...oldPinned, newestPinned];

    for (const id of pinnedIds) {
      await call("pinSidebarItem", { item_type: "session", id, pinned: true });
    }
    const pinnedProject = await call("pinSidebarItem", {
      item_type: "project",
      id: workspaceDir,
      pinned: true,
    });
    expect(pinnedProject).toMatchObject({ success: true, pinned: true });

    const firstPage = (await call("listSessions", {
      name: "main",
      limit: 500,
    })) as { sessions: readonly { sessionId: string }[]; hasMore: boolean };
    console.log("first page sessions", firstPage.sessions.length, "hasMore", firstPage.hasMore);
    const pinnedInFirstPage = pinnedIds.filter((id) =>
      firstPage.sessions.some((session) => session.sessionId === id),
    );
    console.log("pinned in first page", pinnedInFirstPage);
    expect(pinnedInFirstPage).toHaveLength(1);

    type SidebarState = {
      pins: readonly {
        item_type: string;
        id: string;
        session?: { sessionId?: string };
        project?: { workspaceDir?: string | null };
        project_key?: string;
      }[];
      sections: {
        assignments: Record<string, string>;
        projectAssignments: Record<string, string>;
      };
      sectionMembers?: {
        sessions?: Record<string, { sessionId?: string }>;
        projects?: Record<string, { workspaceDir?: string | null }>;
      };
    };
    const state = (await call("getSidebarState", undefined)) as SidebarState;
    expect(
      state.pins
        .filter((pin) => pin.item_type === "session" && pin.session)
        .map((pin) => pin.session?.sessionId),
    ).toEqual(pinnedIds);
    const projectPin = state.pins.find((pin) => pin.item_type === "project");
    expect(projectPin?.project?.workspaceDir).toBe(workspaceDir);

    // Hidden/archived sessions must not be hydrated while still keeping the pin
    // roster entry for order preservation.
    await call("archiveSession", { id: oldPinned[1], archived: true });
    const afterArchive = (await call("getSidebarState", undefined)) as SidebarState;
    const archivedPin = afterArchive.pins.find(
      (pin) => pin.item_type === "session" && pin.id === oldPinned[1],
    );
    expect(archivedPin?.session).toBeUndefined();
    await call("archiveSession", { id: oldPinned[1], archived: false });

    const section = (await call("createSidebarSection", {
      name: "工作",
    })) as { section: { section_id: string }; created?: boolean };
    const sectionId = section.section.section_id;
    await call("moveSidebarItem", {
      item_type: "session",
      id: oldPinned[0],
      section: sectionId,
    });
    await call("moveSidebarItem", {
      item_type: "project",
      id: workspaceDir,
      section: sectionId,
    });
    const withSection = (await call("getSidebarState", undefined)) as SidebarState;
    expect(withSection.sections.assignments[oldPinned[0]!]).toBe(sectionId);
    expect(withSection.sectionMembers?.sessions?.[oldPinned[0]!]?.sessionId).toBe(oldPinned[0]);
    const projectMember = Object.values(withSection.sectionMembers?.projects ?? {})[0];
    expect(projectMember?.workspaceDir).toBe(workspaceDir);
  }, 240_000);
});
