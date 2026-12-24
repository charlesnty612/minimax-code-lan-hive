#!/usr/bin/env node
// Zero-hit guard for the retired reply-stream implementation.
//
// Slice S4 deleted the old transcript/turn-stream pipeline and replaced it with
// the reply-stream, markdown and turn-stream modules. Deleting the files is not
// enough on its own: a later change could import a retired path again or
// reintroduce one of its unique exports in parallel with the new contract. This
// check closes both doors and reads tracked files plus non-ignored untracked
// files, so a new file is guarded before its first commit while ignored build
// output (dist-webui, dist-webui-npm) can never satisfy or fail it.
//
// Two layers, matching the design's §9.3:
//   1. Path guard (primary): every retired path is gone from the tree, and no
//      scanned TS/TSX/MJS file under packages/webui/src, packages/webui/test or
//      scripts imports, re-exports or dynamically imports a retired path.
//   2. Symbol guard (auxiliary): no scanned text file contains one of the
//      retired unique export names. Generic names (MessageItem,
//      SessionTranscript, AssistantBody, TranscriptPrimitives, ActivityIndicator)
//      are deliberately excluded; the path guard already covers their files.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");

const CLIENT_ROOT = "packages/webui/src/client";

/**
 * Retired implementation paths, relative to the repository root.
 *
 * The first block is the 21 file-level retirements from the S4 scope table;
 * the second block holds the two files relocated to features/markdown; the
 * third holds three dead files removed with the same slice (Transcript.tsx was
 * a 13-line wrapper inlined into the shell, and the two instrumentation/loop
 * contracts had no remaining importer).
 */
const RETIRED_PATHS = [
  // 21 old transcript/turn-stream files.
  `${CLIENT_ROOT}/features/transcript/ui/markdown.public.tsx`,
  `${CLIENT_ROOT}/features/transcript/ui/SessionTranscript.tsx`,
  `${CLIENT_ROOT}/features/transcript/ui/MessageItem.tsx`,
  `${CLIENT_ROOT}/features/transcript/ui/AssistantBody.tsx`,
  `${CLIENT_ROOT}/features/transcript/ui/TranscriptPrimitives.tsx`,
  `${CLIENT_ROOT}/features/transcript/ui/ActivityIndicator.tsx`,
  `${CLIENT_ROOT}/features/transcript/projection/transcript-view-model.ts`,
  `${CLIENT_ROOT}/features/transcript/projection/transcript-projection.ts`,
  `${CLIENT_ROOT}/features/transcript/projection/message-projection.ts`,
  `${CLIENT_ROOT}/features/transcript/projection/message-parts.ts`,
  `${CLIENT_ROOT}/features/transcript/projection/ptc-parts.ts`,
  `${CLIENT_ROOT}/features/transcript/projection/tool-projection.ts`,
  `${CLIENT_ROOT}/features/transcript/projection/settled-turn.ts`,
  `${CLIENT_ROOT}/features/transcript/projection/transcript-shape.ts`,
  `${CLIENT_ROOT}/features/transcript/contracts/transcript-view.ts`,
  `${CLIENT_ROOT}/features/transcript/application/transcript-settlement.ts`,
  `${CLIENT_ROOT}/features/turn/projection/stream-state.ts`,
  `${CLIENT_ROOT}/features/turn/projection/stream-recovery.ts`,
  `${CLIENT_ROOT}/features/turn/contracts/stream-state.ts`,
  `${CLIENT_ROOT}/features/turn/application/stream-loop-sink.ts`,
  `${CLIENT_ROOT}/features/turn/application/stream-state-bundle.ts`,
  // Migrated out of transcript into features/markdown.
  `${CLIENT_ROOT}/features/transcript/ui/webui-mermaid.tsx`,
  `${CLIENT_ROOT}/features/transcript/projection/message-file-reference.ts`,
  // Dead files deleted in the same slice.
  `${CLIENT_ROOT}/features/transcript/ui/Transcript.tsx`,
  `${CLIENT_ROOT}/conversation/stream-instrumentation.ts`,
  `${CLIENT_ROOT}/features/turn/contracts/stream-loop.ts`,
];

/** Roots whose workspace scripts are checked for retired import specifiers. */
const IMPORT_SCAN_ROOTS = ["packages/webui/src/", "packages/webui/test/", "scripts/"];
const IMPORT_SCAN_EXTENSIONS = /\.(?:ts|tsx|mts|cts|mjs|js|cjs)$/u;

/**
 * Frozen fixtures and documentation pages that may name retired paths as data
 * without importing them. path-metadata-f00.json keeps the full pre-refactor
 * oracle so the dependency classifier can be judged against history; it is JSON
 * and lies outside the TS/TSX/MJS import scan. Kept explicit so any future
 * exception is a reviewed line in this list, not a silent skip.
 */
const PATH_ALLOWLIST = new Set([
  "packages/webui/test/gates/fixtures/path-metadata-f00.json",
]);

/** Unique old export names; generic component names are deliberately absent. */
const RETIRED_SYMBOLS = [
  "upsertMessage",
  "blockSignature",
  "WebuiStreamRevealRange",
  "WEBUI_STREAM_REVEAL_WINDOW_MS",
  "WebuiMarkdown",
  "WebuiSessionTranscript",
  "WebuiAssistantBody",
  "WebuiActivityGroup",
  "WebuiThinkingBlock",
  "WebuiTurnProcess",
  "MessageAfterQueryStreamingPlaceholder",
  "WebuiStreamInterruptedContext",
  "WebuiStreamResumeTextContext",
  "WebuiStreamFinishContext",
  "projectWebuiTranscriptView",
  "projectWebuiTranscriptMessages",
  "projectWebuiProcessSegments",
  "projectWebuiMessage",
  "createWebuiTranscriptSettlementOwner",
  "buildWebuiStreamLoopSink",
  "streamStateBundle",
  "reduceWebuiStreamFrame",
  "initialWebuiStreamState",
  "WebuiStreamState",
  "WebuiStreamMessage",
  "isTurnLive",
  "matchesWebuiTurnIdentity",
  "WebuiMermaid",
];

/**
 * Frozen data fixtures or docs that may quote a retired symbol by design. The
 * guard script itself lists the names as string literals, and the reply-stream
 * rebuild design v2 records the retired API surface it replaces.
 */
const SYMBOL_ALLOWLIST = new Set([
  "scripts/check-webui-retired.mjs",
  "packages/webui/docs/design/reply-stream-rebuild-design-v2.md",
]);

const failures = [];

function gitList(args) {
  const output = execFileSync("git", args, {
    cwd: repoRoot,
    maxBuffer: 64 * 1024 * 1024,
  });
  return output.toString("utf8").split("\0").filter(Boolean);
}

// Tracked files plus non-ignored untracked files. git's --exclude-standard
// keeps ignored build output out, and node_modules is dropped defensively so a
// linked dependency tree is never read.
function workspaceFiles() {
  const files = new Set([
    ...gitList(["ls-files", "-z"]),
    ...gitList(["ls-files", "--others", "--exclude-standard", "-z"]),
  ]);
  return [...files]
    .filter((file) => !file.split("/").includes("node_modules"))
    .filter((file) => {
      const absolute = path.join(repoRoot, file);
      if (!existsSync(absolute)) return false;
      try {
        return statSync(absolute).isFile();
      } catch {
        return false;
      }
    })
    .sort();
}

function stripExtension(file) {
  return file.replace(/\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/u, "");
}

const retiredStems = new Set(RETIRED_PATHS.map(stripExtension));

function candidatePaths(file, specifier) {
  const cleaned = specifier.split(/[?#]/u)[0];
  if (!cleaned) return [];
  if (cleaned.startsWith(".")) {
    return [path.posix.normalize(path.posix.join(path.posix.dirname(file), cleaned))];
  }
  if (cleaned.startsWith("client/")) return [`packages/webui/src/${cleaned}`];
  if (cleaned.startsWith("src/")) return [`packages/webui/${cleaned}`];
  if (cleaned.startsWith("features/")) return [`${CLIENT_ROOT}/${cleaned}`];
  return [];
}

const SPECIFIER_PATTERNS = [
  /\bfrom\s*["']([^"'\n]+)["']/gu,
  /\bimport\s*["']([^"'\n]+)["']/gu,
  /\bimport\s*\(\s*["']([^"'\n]+)["']\s*\)/gu,
  /\brequire\s*\(\s*["']([^"'\n]+)["']\s*\)/gu,
  /\bimport\.meta\.resolve\s*\(\s*["']([^"'\n]+)["']\s*\)/gu,
];

function lineOf(content, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (content.charCodeAt(i) === 10) line += 1;
  return line;
}

// 1. Retired paths must not exist in the working tree.
for (const retired of RETIRED_PATHS) {
  if (existsSync(path.join(repoRoot, retired))) {
    failures.push(`retired path still exists: ${retired}`);
  }
}

const scanned = workspaceFiles();

// 2. Path guard: no import/re-export/dynamic import resolves to a retired path.
let importScanCount = 0;
for (const file of scanned) {
  if (!IMPORT_SCAN_EXTENSIONS.test(file)) continue;
  if (!IMPORT_SCAN_ROOTS.some((root) => file.startsWith(root))) continue;
  if (PATH_ALLOWLIST.has(file)) continue;
  const content = readFileSync(path.join(repoRoot, file), "utf8");
  importScanCount += 1;
  for (const pattern of SPECIFIER_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of content.matchAll(pattern)) {
      const specifier = match[1];
      for (const candidate of candidatePaths(file, specifier)) {
        if (!retiredStems.has(stripExtension(candidate))) continue;
        failures.push(
          `${file}:${lineOf(content, match.index)} imports retired path ${specifier}`,
        );
      }
    }
  }
}

// 3. Symbol guard: no scanned text file mentions a retired unique export.
const symbolPattern = new RegExp(`\\b(?:${RETIRED_SYMBOLS.join("|")})\\b`, "gu");
let symbolScanCount = 0;
for (const file of scanned) {
  if (SYMBOL_ALLOWLIST.has(file)) continue;
  const buffer = readFileSync(path.join(repoRoot, file));
  // Skip binary files (images, archives, minified blobs) by NUL byte.
  if (buffer.includes(0)) continue;
  symbolScanCount += 1;
  const content = buffer.toString("utf8");
  for (const match of content.matchAll(symbolPattern)) {
    failures.push(
      `${file}:${lineOf(content, match.index)} mentions retired symbol ${match[0]}`,
    );
  }
}

if (failures.length) {
  for (const failure of failures) console.error(`webui-retired: ${failure}`);
  console.error(
    `webui-retired: ${failures.length} violation(s) across ${RETIRED_PATHS.length} retired paths and ${RETIRED_SYMBOLS.length} symbols`,
  );
  process.exit(1);
}

console.log(
  `webui-retired: ${RETIRED_PATHS.length} retired paths absent; import scan of ${importScanCount} workspace script files clean; symbol scan of ${symbolScanCount} workspace text files clean (${RETIRED_SYMBOLS.length} symbols, 0 hits)`,
);
