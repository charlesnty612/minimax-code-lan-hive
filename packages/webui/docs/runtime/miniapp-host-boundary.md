# Mini App host, permissions and isolation boundary

The Mini App surface of the WebUI: what a package may declare, what the Host enforces,
what the browser origin separates, and what remains a platform limit. ADR 0020 owns the
view and runtime seams; ADR 0031 records the published-bind credential; the shared
contracts are the schema authority and the source and tests win where this page and the
tree disagree. Current implementation is described here; target-state capabilities that
are not implemented are listed as limits rather than as current behavior.

## Manifest and permission vocabulary

The Mini App manifest reader lives in
`packages/local-runtime-v2/src/service/plugin-system/plugin/package/miniapp/validation.ts`;
the public vocabulary is `@mavis/shared/miniapp-surface` and `@mavis/shared/miniapp-permissions`.

- **One permission set, two spellings.** A manifest declares the grouped `permissions`
  object (`agent`, `session`, `tool`, `device`, `host`, `connector`) or the legacy fields
  (`agentAccess`, `toolAccess`, `deviceAccess`, `hostAccess`, `hostConnectorAccess`), never
  both in one manifest and never with an unknown group, item, field or duplicate. Legacy
  `agentAccess: ["session.run"]` maps to `agent.run`; `session.read` keeps its meaning.
  `hostConnectorAccess.providers` entries map to one `connector:<provider>` switch each.
- **Groups and items.** `agent: ["run"]` → `agent:run`; `session: ["read"]` → `session:read`;
  `tool: ["call"]` → `tool:call`; `device` accepts `microphone`, `camera`, `notifications`;
  `host` accepts `navigation.read`; `connector` accepts provider ids. Public ids use
  `<domain>:<item>`; the stored keys for `agent:run` and `session:read` keep the older
  `agent:session.run` and `agent:session.read` spellings so an older Host reads the same row.
- **Surface window is validated but browser-degraded.** `surface.window` accepts the
  declared box fields and constraints (minimum/maximum dimensions, floating/transparent
  combinations) and the browser draws a fixed browser-internal box instead of a native
  Electron window. Native frameless/transparent/always-on-top/skip-taskbar/click-through
  semantics are not preserved; a pet manifest still opens as an ordinary browser view.
- **File handlers are manifest data.** `fileHandlers` accepts at most 256 handlers, each
  with an id `[a-z0-9-]{1,32}`, a canonical host-relative route path of at most 4096
  characters (no origin, query, fragment, backslash or control character), and normalized
  extensions (`.[a-z0-9]{1,16}`), at most 256 per handler and 512 summed across the
  manifest. Malformed declarations fail validation; a handler only announces which files
  the package accepts (see *Files channel*).
- **Source is part of identity.** Stored switches are keyed by plugin id and package
  source (`official` or `local`); a package id served by both sources keeps separate
  denial rows and either disabled row limits the switch read.
- **Every declared switch starts enabled.** Writing a switch for a permission the package
  does not declare is refused with `MINIAPP_PERMISSION_UNKNOWN`; writing the current value
  changes nothing and publishes no event. Uninstalling clears that package's stored
  denials, so a reinstall starts with every declared item enabled.

## Permission gates

Every gate reads the switch at admission from the runtime's `MiniAppPermissionSwitches`;
the manifest says what the package asked for and the switch says what the person still
allows. No gate caches a switch across requests.

| Permission | Read by | Behavior when off or revoked |
| --- | --- | --- |
| `agent:run` | Agent gateway `run`/`answer` admission and the own-session read path | New calls are refused `NOT_PERMITTED`; revoking while running aborts the plugin's in-flight runs and queued calls settle cancelled |
| `session:read` | Agent gateway observe/list/create/session/read calls | New reads refuse; revoking cancels every open observation of that plugin; the operation closes its response stream when the source ends so the page promise settles instead of hanging |
| `tool:call` | Page tool channel list/request/call and tool gateway | Listing reports every tool as `deny` when the channel is closed (not an empty list); calls refuse `TOOL_NOT_PERMITTED` before dispatch; an `ask` decision waits for the person's approval card and with no answer refuses rather than runs; an admitted call is not aborted mid-flight by switching the switch off — the next call is refused |
| `connector:<provider>` | Subprocess connector channel (`hostConnectorAccess.providers` filtered by switches) | The provider disappears from the next listing and a stale handle call is refused `stale`; a call already dispatched is not aborted. The page tool channel is not limited by this switch: it uses the account's connector grants under `tool:call` and per-tool rules, and account connector approval remains in the 应用 page |
| `device:microphone`, `device:camera` | Inline frame `allow` list, page `getUserMedia`/`permissions.query` wrapper and speech/ASR start | The iframe loses the matching `allow` token; the bridge wrapper answers `NotAllowedError` with `permission_denied` (permission queries report `denied`); changing the grant list remounts the frame under a new key so an existing capture does not keep the old grant; speech transcribe reads `device:microphone` when the utterance starts |
| `device:notifications` | Host notification broker and page notification adapter | Permission reports `denied`, new notifications are refused `permission_denied`, and active host notifications for that package are closed; a browser prompt that settles after the switch turns off re-reads the effective switch and replies denied |
| `host:navigation.read` | Host UI/navigation bridge | `host.navigation.getState` and `host.navigation.subscribe` refuse; revoking ends live navigation subscriptions with `permission_denied`; `host.navigation.open` requires a user gesture and an allowed target but not this read permission; UI preferences need no observation grant |

Agent and session revocation take effect in any runtime that shares the data directory:
the publication controller polls SQLite denial rows every 250 ms (an unref'd timer, cleared
on close), compares the whole denial set and publishes only the permissions that moved.
The interval is polling, not a convergence deadline: a failed read keeps the previous
baseline and a runtime that is not running is notified on its next call, which reads the
stored denial. Tool/connector in-flight calls follow their admission rule above.

The permission UI exposes the declared items through `listMiniAppPermissions` /
`setMiniAppPermission`, and pushes changes across clients through
`watchMiniAppPermissions`; the list is bounded and strictly parsed. `device:notifications`
carries the browser-notification explanation (WebUI host holds the browser permission,
the framed page cannot request it directly, and delivery is not a Desktop-native OS
notification). `connector:<provider>` carries the subprocess-vs-page-channel distinction.

## Page bridge channels

The proxy injects the page script before the page's own scripts. The current namespace is
`window.miniapp`; `window.mcode.miniapp` is the legacy shell kept with per-alias
deprecation warnings and legacy failure shapes. `window.miniapp.capabilities.has(name)`
advertises the implemented page surface; unsupported native APIs are absent, not stubbed
as success.

- **Sender and identity.** A bridge request is answered only when the message comes from
  the frame this view created on the framed origin; the page names content and a
  correlation id only. Plugin id, host session, connection generation and runtime facts
  are supplied by the host view. Duplicate live request ids are refused `busy`; a
  document replacement cancels or detaches that document's turns and watches; a
  user-requested refresh keeps a running turn while closing the replaced document's
  watches.
- **Host channel (`window.miniapp.host`).** `ui.getState`/`subscribe` publish only
  `theme` and `language`; `navigation.getState`/`subscribe` publish the allowlisted
  `key`, `view` (`home`/`conversation`/`plugins`/`schedule`/`other`) and settings overlay;
  `navigation.open` accepts only `home`, `plugins`, `schedule`, `settings`
  (`appearance`/`language`) or a local `session` reference, only with active user
  activation and no arbitrary URL. A superseded open or timeout reports its refusal.
  `composer.append` is bounded by the composer contract, targets the current host session
  and asks the person to confirm before appending to the draft; declining writes nothing.
- **Files channel (`window.miniapp.files.subscribe`).** A workspace file is routed to an
  enabled, installed Mini App whose declared handler accepts the file's extension.
  The resolved path must stay inside the workspace (lexical traversal, backslashes,
  control characters and resolving outside the root are refused). The host broker keeps
  at most 16 pending opens per presentation, replays them once in order when the page
  subscribes and streams later opens while subscribed; a document replacement, reload,
  run change or stop drops the old queue, and a delivered open is not replayed after
  reload. The delivered payload is the workspace file's absolute path, name and
  extension, not file bytes.
- **Notifications (`window.miniapp.host.notifications` and `window.Notification` adapter).**
  The host asks for and holds browser notification permission on the WebUI's own origin
  and delivers only while `device:notifications` is declared and enabled. Requests are
  bounded (title 256, body 4096, icon 2048, tag 128, id 128 characters; at most 32 active
  notifications), show/close/permission methods relay their results and events, browser
  permission `unsupported` and `denied` map to `not_supported`/`browser_permission_denied`.
- **Agent and tools (`window.miniapp.agent.*`, `window.miniapp.tool.request`).** The page
  may call or watch its packaged Agent session and request approvals for named tools;
  the gateway enforces the permission table and the tool rules above. Approval prompts
  are client UI keyed to the plugin; page calls cannot write user rule files.
- **Speech.** `window.miniapp.speech.transcribe` (also present on the compatibility shell)
  posts bounded PCM to the proxy's
  `/__miniapp/<pluginId>/speech/transcribe` route; the host ASR path is on demand and
  reports capability refusal when unavailable. The route rejects oversized audio and
  streams partial/final transcript frames.

## Origin isolation and security boundary

Every Mini App is published on one fixed listener port (`WEBUI_MINIAPP_PORT`, default
49152), bound before the first app opens and following the WebUI bind host. Routing and
origin mode are selected by `WEBUI_MINIAPP_ORIGIN_ISOLATION` (`auto` default, `per-app`,
`shared`), `WEBUI_MINIAPP_ORIGIN_DOMAIN`, `WEBUI_MINIAPP_ORIGIN_SCHEME` and
`WEBUI_MINIAPP_ORIGIN_PORT`. Invalid values fail startup with the variable named.

- **`auto` on a loopback bind** gives each Mini App its own
  `<slug>-<digest>.localhost:<port>` origin on the shared port. **Any bind with a domain**
  gives each app `<slug>-<digest>.<domain>` (default scheme `https`; a domain with `http`
  warns). **A published bind without a domain** fails startup unless
  `WEBUI_MINIAPP_ORIGIN_ISOLATION=shared` is set explicitly; shared mode warns that the
  shared layout is not a browser security boundary and ignores a configured domain.
  Domain values are validated (multi-label DNS name; no scheme, path, wildcard, IP,
  whitespace or `localhost`). Remote deployment requires wildcard DNS, a wildcard TLS
  certificate and a reverse proxy that preserves `Host`; these deployment prerequisites
  are not created or verified by startup checks.
- **Per-app host mode is the browser boundary.** The request `Host` is the only route
  selector; the old path layout, forged `X-Forwarded-Host` and page route headers cannot
  select another app, and unknown hosts return 404. Any request carrying `Origin` must
  match that app's configured public origin (including WebSocket upgrades); mismatch is
  403, and the proxy adds no CORS headers. Cookies keep their native names on the app's
  own origin and no per-app storage shim is injected. On published listeners or a
  configured domain (including loopback behind a reverse proxy), the WebUI per-start
  credential gates the Mini App proxy; the page URL's credential is redirected into a
  host-only cookie (`Path=/; SameSite=Strict; HttpOnly`, plus `Secure` for an `https`
  origin) and neither the credential cookie nor its query value is forwarded upstream.
  Browser `Sec-Fetch-*` headers are dropped before forwarding in both origin modes so the
  Mini App sees its own same-origin relationship rather than the WebUI shell's.
- **Shared mode is an explicit compatibility layout, not isolation.** The proxy serves
  each app under a path segment and injects a route/storage shim that prefixes storage,
  cookies, IndexedDB, caches, BroadcastChannel, and refuses Service Worker registration,
  and rejects conflicting path/route-header requests. Residual same-origin risks remain
  and cannot be wrapped away: raw DOM/storage APIs can reach the shared origin's backing
  store, pages can frame or open each other on the same origin, blob workers do not get
  the shim, `__Host-`/`__Secure-` cookie names are not renamed and cannot be hidden from
  origin-scoped behavior, and `window.name`, history/auth cache, browser cache and
  same-origin `SharedWorker` state are not namespaced.
- **Process containment is not an OS sandbox.** A Mini App's Node runner is a child
  process started with the current user's privileges, working directory and inherited
  environment; it can read/write files and use the network the user can. Desktop also is
  not a hard OS sandbox, but this WebUI has no per-app OS sandbox or Electron permission
  gate. Host tools, model providers, browser bridge, connector gateway and ASR are on-demand
  host capabilities, not page-direct access; a host without one answers a capability
  refusal. The proxy injects the Mini App loopback credential only outbound and never
  returns it to the page.
- **One process and one presentation.** The runtime's owner gate refuses to start a Mini
  App another client owns; presentation leases and the presenter coordinate which client
  holds the live page, and clients report visible/hidden surfaces so the Host can rank
  and reclaim hidden tabs. The standalone page and inline frame share one named browsing
  context per plugin; opening again focuses or reuses the lease rather than creating a
  second live runner.

Internal file delivery and OS external opening are separate paths. A file routed to
`fileHandlers` is delivered in the page only; it invokes no OS opener. The separate
"open in system" action (`server/file-open.ts`) requires a trusted workspace root, a
regular file inside it after realpath resolution (symlink and traversal escapes refused),
and writes an audit entry for dispatch, refusal or fallback. Its UI checks a trusted click,
but a direct operation call is not proof of that gesture; a filesystem race remains between
realpath validation and the system opener reading the file. Opening is reported as
dispatched, not as proof that an application displayed the file; a missing/unsupported OS
session or opener returns the browser preview/download fallback instead.

### Adjacent plugin source rules

Untrusted package data does not become an actionable host action. `postInstall` is read
only for official packages after typed validation (HTTPS only, vendor store host when a
browser is named, settings page allowlist); a local or imported package's declaration is
dropped with `POST_INSTALL_SOURCE_IGNORED`, malformed official data with
`POST_INSTALL_INVALID_IGNORED` without blocking installation, and source classification
comes from the trusted installer, not the manifest. The plugin detail feedback menu
(`报告问题`) is offered only for official sources and requires an actionable
`submitPluginFeedback` handler. A shared-installation schema table exists but has no
application reader or writer, so no shared identity or shared status is inferred from a
local package name. The 51 plugin-management actions are inventoried in
[`../reference/plugin-action-inventory.md`](../reference/plugin-action-inventory.md).
Connector account writes and official-plugin uninstall have no local fail-closed operator
gate in WebUI: explicit user actions go to the cloud, which decides acceptance. The real
cloud return/callback, disconnect and official uninstall side effects are unverified, and
secrets must stay out of logs and errors.

## Acceptance suites and known gaps

The reusable acceptance evidence is the suite set, not any single run:

| Suite | Current evidence level and scope |
| --- | --- |
| `test/unit/miniapp-{page-shell,host-bridge,files-bridge,notifications-bridge,window-bridge,agent-bridge,agent-observe,tool-bridge,proxy,bridge,operations,standalone-route,client-state,presentation-lease}.test.ts` | Unit contracts: page namespace and media gate, host authorization/gesture/supersede, notification bounds/revocation, file queue and path resolution, proxy routing/origin modes, agent/tool bridges, presentation. |
| `packages/local-runtime-v2/test/unit/miniapp/{miniapp-agent-gateway,tool-gateway,tool-source-connector,tool-permission,miniapp-permission-watch,host-connector,node-runtime-*}.test.ts` | Runtime gateways: permission checks, abort/cancel, tool approval/audit, connector switch, cross-runtime polling, child process lifecycle. |
| `test/integration/miniapp-real-flow.test.ts`, `miniapp-ui-flow.test.ts`, `miniapp-agent-loopback.test.ts` | Real host/loopback: install/list/open/serve/stop, disable/enable/uninstall, ownership refusal/release, built-client apps page actions, Agent loopback calls/refusal cancellation, permission watch. |
| `test/integration/miniapp-p6-browser.test.ts` | Real host and Chromium with local fixture packages: two-client permission display/revocation and device grant remount; workspace `fileHandlers` delivery/reload/stop; host UI/navigation state, user-gesture open, explanation and navigation revocation; cross-runtime revocation convergence; host-delivered notifications; microphone/camera `getUserMedia` delegation; per-app origin isolation (native storage/cookie/DOM separation and old shared path refusal); pet window degradation. |
| `test/integration/desktop-miniapps.test.ts`, `test/unit/file-open.test.ts`, `test/browser/miniapp-apps-page.spec.mjs` | Recorded 14-manifest fixture boundary, OS external open containment/fallback/audit, built-client apps page fixture. |

**Not established by these suites, and therefore not claimed as current:** opening each
of the 14 real cached Desktop packages individually; the live cloud catalogue beyond the
recorded fixture and its version-dependent count; real connector/OAuth accounts,
external-service keys/tools (for example Amap, WeChat DevTools, ffmpeg/video), model
turns or paid providers; real microphone/camera hardware and ASR backend; browser
notification-center behavior outside Chromium; Desktop-native window/tray semantics; a
real Firefox/WebKit/Safari run; a real remote published deployment (wildcard DNS,
wildcard TLS, reverse proxy); real OS filesystem/network containment; and a real Service
Worker registered outside the shared-origin shim. OS default-app launching is verified
through injected/unit opener contracts and its browser fallback; process spawn is not
proof that a desktop application displayed the file, and real OS association needs a
separately authorized real-device check. WebUI has no Desktop app-update channel
(app-manage update checking reports unsupported with the current version rather than
claiming no update exists) and no authoritative per-session read/unread marker or
per-Agent layout preference; those operations return an explicit unavailable reason.
The remaining open choices are tracked in [`../open-questions.md`](../open-questions.md)
and the known capability gaps in [`../known-gaps.md`](../known-gaps.md).
