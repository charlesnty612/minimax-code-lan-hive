# WebUI Browser Use — validated technical contracts

**Status:** These documents mix three kinds of statement, and every document now separates them with a
status line of its own:

| Label | Means | Trust it for |
| --- | --- | --- |
| `measured` | A probe observed this. The document names the artifact. | What happened on the machine that was probed, and nothing else |
| `implemented` | The source does this today. The row names the file and line. | What the code does now; re-check after any refactor |
| `not yet measured` | An open question. | Nothing — it is a gap, not a denial and not a promise |

Where a document mixes the three, they are separated inline rather than merged into one sentence.

The decision record for this programme is
[`../adr/0019-webui-browser-use-surfaces-and-external-browser-bridge.md`](../adr/0019-webui-browser-use-surfaces-and-external-browser-bridge.md),
amended by **A8** for the tab model, whose own decision record is
[`../adr/0022-webui-workspace-panel-is-a-browser-tab-strip.md`](../adr/0022-webui-workspace-panel-is-a-browser-tab-strip.md).
This directory holds the pinned contracts and measurements ADR 0019 left as validation work: what
each surface can do, the exact wire shapes, the admission and credential rules, target identity, the
runtime authorization trace and the Browser Core layer. The suites that assert these behaviors and
the boundaries they do not establish are mapped in
[`../verification/gates.md`](../verification/gates.md).

The isolated-Chromium surface has a provider, a service and a panel path in this tree, the extension
bridge is wired into the server's upgrade path, and the external handshake completes against a real
Chrome and a real Edge. The tab model ADR 0022 decides is implemented and covered by the real
Chromium tab acceptance suite. Where a document states a rule that has no implementing code, it says
so in place rather than in a footnote.

## Implementation status was re-checked against the tree

Every implementation statement in this directory was re-read against the current tree. Where a
document still says something is not implemented or not yet measured, that is why; the per-row
evidence is in [`06-runtime-authorization-trace.md`](06-runtime-authorization-trace.md) and the
documents that own each contract.

| Path | State now | Where it is documented |
| --- | --- | --- |
| `packages/webui/src/runtime/browser/authorization.ts` | `implemented` — the surface gate is enforced by the browser service | `06` |
| `packages/webui/src/runtime/browser/target-registry.ts` | `implemented`, and fed from `provider.onTargetChanged` | `05` |
| `packages/webui/src/runtime/browser/browser-service.ts` | `implemented` — owns authorization, providers, the registry and the per-run frame streams | `06` |
| `packages/webui/src/runtime/browser/isolated-chromium/provider.ts` | `implemented` — including the attachment retry; it drives one page per web tab, and every page is addressable. Its profile outlives the browser, so a restart keeps what the person signed into (ADR 0019 A13) | `01` |
| `packages/browser-core/` | `implemented` — the provider-neutral core that owns the **semantics** of a browser action. The WebUI consumes it on **both** surfaces over a `BrowserTransport` adapter each | `10` |
| `packages/webui/src/runtime/browser/isolated-chromium/core-transport.ts` | `implemented` — the core's transport over the isolated Chromium's own CDP connection | `10` |
| `packages/webui/src/server/browser-bridge/core-transport.ts` | `implemented` — the core's transport over the bridge's `cdp` frame, with the extension's pushed visible-tab frame as the screenshot source | `10` |
| `packages/webui/src/server/browser-bridge/credential-store.ts` | `implemented`; the three per-OS forms are in place, and the macOS and Windows forms are asserted through an injected runner rather than executed | `04` |
| `packages/webui/src/server/browser-bridge/admission.ts`, `pairing.ts`, `session.ts`, `registry.ts`, `reconnect.ts` | `implemented` and **wired** into the server's upgrade path and the browser service; target ownership routes commands to the session that owns the target | `02`, `03` |
| `packages/webui/src/shared/operation-names.ts` | `implemented` — eight browser operations registered, including `sendBrowserCommand` | `06` |
| `packages/browser-extension/` | `implemented` — MV3 service worker, `chrome.storage.local` credential, Web Crypto signing | `02`, `04` |
| The tab model of ADR 0022 | `implemented` for the strip, the surface-switcher deletion, the launcher content kind, the tab's toolbar, the tile launcher and the run-vs-tab split — the workspace's reducer carries a `launcher` content, the strip renders tool tabs and web tabs in one row, `BrowserPanelHost` is keyed by a target rather than a switchable surface, and the run's selection and the tab the person is looking at are two cells with one writer each plus one runtime-decided bootstrap; covered by `workspace-browser-tab-acceptance.test.ts` | `01`, `05` |

The *measurements* in these documents were never affected by the tree moving. They come from the probe
artifacts, not from the source. What moved was the implementation status, and that is what this pass
corrected.

## Documents

| Document | Owns | Read it when |
| --- | --- | --- |
| [`01-capability-matrix.md`](01-capability-matrix.md) | What each browser surface offers, which commands were measured supported, and what was not verified | You need to know what a surface can actually do, or what evidence a claim rests on |
| [`02-bridge-protocol.md`](02-bridge-protocol.md) | The `/browser-bridge` wire protocol: frames, the challenge/proof construction, the HMAC material, the pinned test vector, the reconnect schedule | You implement either side of the bridge, or you change a frame shape |
| [`03-extension-admission.md`](03-extension-admission.md) | The dedicated extension admission path, its checks and refusal statuses, and why it is separate from generic WebSocket admission | You touch WebSocket admission, extension identity, or the `dev` flag |
| [`04-pairing-credentials.md`](04-pairing-credentials.md) | Credential lifecycle, the per-OS secure store on each platform, and the explicit-failure rule when no store exists | You implement pairing, credential storage, revocation or re-enable |
| [`05-target-identity.md`](05-target-identity.md) | The three-part target identity and its generation, what invalidates a generation, and how a stale reference is rejected | You work with targets, input forwarding, tab selection or run scoping |
| [`06-runtime-authorization-trace.md`](06-runtime-authorization-trace.md) | Each of the four authorization switches traced to the place it must be enforced, with the current implementation status of each check | You implement an authorization check, or you are auditing whether one exists |
| [`packages/browser-extension/STORE-DISCLOSURES.md`](../../../browser-extension/STORE-DISCLOSURES.md) | The store disclosures for the Chrome Web Store and the Edge Add-ons, and the differences between a packaged build and a development build | You are preparing a store submission, or you need to know what a packaged build is |
| [`10-browser-core-integration.md`](10-browser-core-integration.md) | The Browser Core layer: who owns the semantics of a browser action, the `BrowserTransport` seam, the two adapters, and what each surface still cannot do | You change a browser action, an element reference, or the bridge's command path |

## How to read these documents

**Three kinds of statement, kept apart on purpose.** A *measurement* is something a probe observed on
a specific host; every one names the artifact and the JSON field it came from. An *implementation
statement* is something the source does today; every one names the file. A *requirement* is a rule the
contracts pin, which may or may not have code behind it. The per-document status lines say which is
which, and each row carries the same label where a document mixes them.

**A matrix entry that was not measured is not a capability.** `01-capability-matrix.md` marks
measured-supported, not-measured and probed-but-unconfirmed separately. Do not promote a not-measured
cell to a claim.

**A measurement is scoped to the machine that produced it.** The credential-store probe ran on one
Linux host. Its negative result is a fact about that host. It is not a fact about Linux, and it says
nothing about macOS or Windows, which were never probed.

**Overstatement is the failure mode these documents exist to prevent.** Where the evidence did not
support a statement, the document says what was not measured rather than reasoning around the gap.
Each status row states its evidence level instead of rounding an unexecuted boundary up.

## Evidence provenance

The measurements below come from probes written for this work and run by hand against the Chrome on
the validation host, and from the acceptance suites that assert their cases as they run:

| Probe | Result | What it establishes |
| --- | --- | --- |
| the CDP probe, run by hand on the validation host | a record under the name the sections below cite | Which CDP commands a real Chrome accepted, whether real input and image capture work, and whether a renderer-attachment race exists |
| the credential-store probe, run by hand on the validation host | a record under the name the sections below cite | Which OS secure credential store **the one Linux host it ran on** actually offers. Nothing about any other platform |
| `packages/webui/test/integration/{workspace-browser-tab-acceptance,browser-use-real-input,browser-panel-live-navigation,browser-core-agent-actions}.test.ts` (Vitest) and `test/browser/browser-bridge-real-*.spec.ts` (Playwright) | each suite asserts its cases as it runs; the suite map and remaining gaps are in [`../verification/gates.md`](../verification/gates.md) | The browser, operating system, settings and observed result for each covered case; a skipped or missing browser leaves that case unverified |

The hand-run probes are not part of that projection, and neither are the records they wrote: they
were run against the validation host and were never committed to this repository. What the repository
can show is the field each value came from, and every value below names that field, so a derived number
can be traced to the record's own key even though the record itself is not here. Re-running a probe
regenerates its record for the host it runs on, and **produces a different artifact on a different
host** — which is why each result is scoped to the machine it names rather than to a platform.

## The contracts these documents pin

| Contract | Path |
| --- | --- |
| Browser Use wire contracts: surfaces, the four authorization switches, target identity with generation, input commands, image frames, stable error codes | `packages/webui/src/shared/contracts/browser.ts` |
| The extension bridge protocol: path, challenge/proof, frame kinds | `packages/webui/src/shared/contracts/browser-bridge.ts` |

Both files are contracts, not implementations. The switches, the generation counter and the error codes
began as declarations that no code consumed; the table above records what consumes them now. The
contract is the pinned wire shape either way, and the source is what decides whether it is enforced.

## Vocabulary

Repository terms are defined in `CONTEXT.md` at the repository root. The terms specific to this
directory:

| Term | Meaning |
| --- | --- |
| **Surface** | One of `isolated-chromium`, `edge`, `chrome`. Each is a separate authorization; enabling one never implies another. |
| **Isolated Chromium** | The browser this process launches and owns, reached over CDP on loopback. |
| **Bridged surface** | `edge` or `chrome` — the person's own browser, reached through the extension bridge rather than launched here. |
| **Restricted command set** | The fixed browser action vocabulary the Agent's tools may use while Full CDP access is off. |
| **Browser Core** | The provider-neutral package (`@mavis/browser-core`) that owns the **semantics** of a browser action — element references, retained snapshots, action deadlines, effect validation. It reaches a browser through a `BrowserTransport` and knows nothing about any particular browser or switch. See [`10-browser-core-integration.md`](10-browser-core-integration.md). |
| **Transport** | The adapter that carries a Browser Core command to one page or tab. The WebUI has one per surface: `runtime/browser/isolated-chromium/core-transport.ts` and `server/browser-bridge/core-transport.ts`. |
| **Full CDP** | The separate authorization to send arbitrary DevTools commands to an already-authorized surface. It never authorizes a surface on its own. |
| **Generation** | The monotonic counter that makes a recorded page reference detectably stale rather than silently mis-aimed. See [`05-target-identity.md`](05-target-identity.md). |
| **Run** | The Agent's browser working context, keyed by the WebUI Agent session. One session drives one browser selection. |
| **Run selection** | The page the Agent acts on. The runtime's cell: the Agent writes it, the client reads it. There are two paths into it — the run's own `open_tab`, and the bootstrap below. |
| **Tab in front** | The page the person is looking at. The client's cell: the person writes it by choosing a tab, and the picture and the input binding follow it. |
| **Bootstrap** | The one write that crosses the two cells: a page a person opened while the run had no selection becomes that run's selection, decided by the runtime at the moment the page appears. |
| **Tab** | A slot in the workspace panel's strip. It holds one piece of content at a time, and its content can be replaced without the tab being closed. |
| **New tab page** | The launcher a newly opened tab shows: the tool views and a URL box. Choosing either replaces that tab's content. The URL box exists nowhere else. |

## Publication note

Every file in this repository is listed in the generated inventory `release/public-source.json`.
Recording a new or moved file requires running, in the repository root:

```sh
node scripts/source-inventory.mjs --write
pnpm check:source
```

The inventory is generated and must not be hand-edited. Until it is regenerated a new document is
present in the working tree but not recorded as part of the published source projection, and
`pnpm check:source` will report it as missing from it.

The index at [`../README.md`](../README.md) lists this directory, with a one-line Browser Use entry
among the other nested subject groups.
