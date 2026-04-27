# Theorem Constellation — Context Dump

A snapshot of the plugin's purpose, architecture, conventions, and recent
migrations, exported so a future agent (or human) can pick up where the
last session ended.

## Runtime assumptions

- Assume required runtime/platform dependencies are present (for example,
  `globalThis.crypto.randomUUID` in Obsidian/Electron). Prefer direct use of
  those APIs over defensive fallbacks unless a fallback is explicitly required.

## Coding conventions

- Prefer ES6 array methods (`map`, `filter`, `reduce`, `forEach`) over manual
  index/iterator loops when control flow remains clear and behavior is unchanged.
  Keep imperative loops only where early-break/continue semantics materially
  improve correctness or readability.
- Inline single-use helpers. If a function is only called from one place,
  prefer inlining over a named extraction unless the name carries
  non-obvious meaning that the call site can't.

## What this plugin does

Theorem Constellation scans an Obsidian vault for malformed or redundant
wikilinks and (optionally) fixes them. It enforces the conventions in
`co.md` at the vault root:

- Wikilinks must be `[[File#^anchor|Display Text]]`-shaped.
- Within one callout, the same target should not be linked twice.
- Within one callout, no link should be transitively implied by an
  earlier link in the same context (avoid transitive closure clutter),
  with two safety valves:
  1. A callout's own node is excluded from the transitive search so a
     self-link can't imply its siblings via a circular round-trip.
  2. If `A` reaches `B` and `B` reaches `A`, neither link is flagged —
     such pairs encode genuine duality.
- Body links and proof-block links are evaluated as separate contexts:
  callout body uses only preceding body links; proof block uses the full
  body plus preceding proof links.

## Repo layout

```
anchor-knowledge-graph/
├── manifest.json
├── package.json                # Cytoscape, React, esbuild, Obsidian types
├── tsconfig.json
├── esbuild.config.mjs          # bundles, marks `node:*` builtins external
├── main.js                     # built artifact
└── src/
    ├── main.ts                 # Plugin composition root
    ├── settings.ts             # Settings model + tab
    ├── constants.ts            # DEFAULT_MAX_DEPTH, MARKDOWN_EXT, SKIP_DIR_RE
    ├── adapters/
    │   ├── obsidianVaultAdapter.ts   # VaultIO over Obsidian's Vault API
    │   └── fsVaultAdapter.ts         # VaultIO over node:fs (CLI/tests)
    ├── models/
    │   ├── vaultIndex.ts        # VaultIndex (files, anchors, resolveFile, targetKey)
    │   ├── graph.ts             # LinkGraph (headless cytoscape.Core)
    │   ├── calloutNode.ts       # CalloutNode domain class for graph nodes
    │   └── rules.ts             # BrokenLinks/Duplicate/Redundant rules + Diagnoser
    ├── services/
    │   ├── scannerService.ts    # ScannerService (index + graph + diagnose)
    │   ├── graphFixerService.ts # GraphFixerService (typed-issue fixers)
    │   └── reporterService.ts   # Plain-text formatting (currently unused)
    ├── ui/
    │   ├── results.tsx          # Obsidian Modal hosting the React UI
    │   ├── graphView.ts         # Obsidian ItemView hosting the graph panel
    │   └── components/
    │       ├── ResultsView.tsx  # React: counts + grouped findings + fix buttons
    │       ├── FileGroup.tsx    # React: one file's issues
    │       ├── GraphPanel.tsx   # React: interactive Cytoscape graph view
    │       └── issueLabels.ts   # ISSUE_LABEL: kind → display string
    └── utils/
        ├── types.ts             # Shared domain types + IO contracts
        ├── parsing.ts           # parseCallouts + parseLinks
        └── helpers.ts           # basename, linkName, chainNames, unlink, …
```

## Architecture

```mermaid
flowchart LR
  Adapter[VaultIO adapter\n(Obsidian / fs)] -- read/write --> Index[VaultIndex]
  Index -- files + anchors + resolveFile --> Graph[LinkGraph\n(cytoscape.Core, headless)]
  Graph -- cy.bfs / cy.elements().aStar --> Rules
  Index -- targetKey, anchorExists --> Rules
  Rules --> Report[IssueReport]
  Report --> Fixer & Reporter & UI
```

`LinkGraph` owns a headless `cytoscape.Core` (`headless: true,
styleEnabled: false`). All graph traversal in `rules.ts` goes through
Cytoscape selectors and built-in algorithms — no custom adjacency list,
no hand-written DFS/BFS.

## Key data shapes (`src/utils/types.ts`)

- `WikiLink`: parsed `[[file#^anchor|display]]` with `raw`, `file`,
  `anchor`, `heading`, `display`, byte `index`, `line`.
- `CalloutContext`: `{ type, name, startLine, endLine, anchor, text,
  links, calloutLinks, proofLinks, proof? }`. `links` is the union;
  `calloutLinks` and `proofLinks` are the partitioned views the
  redundancy rule uses.
- `FileEntry`: `{ absPath, basename, contexts, allAnchors }`.
- `PathNode`: `{ abs, anchor, key }` — used in `RedundantIssue.path`.
- **Issues** (discriminated union): each rule produces its own type.
  - `BrokenFileIssue { kind: 'broken-file', file, ctx, link }`
  - `BrokenAnchorIssue { kind: 'broken-anchor', file, ctx, link }`
  - `DuplicateIssue { kind: 'duplicate', file, ctx, link, firstRaw }`
  - `RedundantIssue { kind: 'redundant', file, ctx, link, via, path }`
  - `Issue` = union of the four.
- `IssueReport { brokenFiles, brokenAnchors, duplicates, redundant }` —
  the structured scan output. Fixers consume the typed list they care
  about; there is no `Finding[]` flat list and no `kind`-tag filtering.
- IO contracts: `VaultReader { list(), read() }`, `VaultWriter
  { write() }`, `VaultIO` extends both.

## Indexing (`src/models/vaultIndex.ts`)

`VaultIndex.build(reader)` walks every `.md` outside `.obsidian`,
`.git`, `.trash`, `node_modules`, `Assets` (see `SKIP_DIR_RE` in
`constants.ts`), parses callouts, and fills:

- `byPath: Map<absPath, FileEntry>`
- `byBasename: Map<basename, absPath[]>`
- `byAnchor: Map<anchor, absPath[]>`

Lookups:
- `resolveFile(linkFile, fromAbs)` — basename match, then suffix match,
  then nearest-common-prefix against `fromAbs`.
- `anchorExists(absPath, anchor)`
- `resolveAnchor(absPath, anchor)` → `CalloutContext | null`
- `targetKey(link, fromAbs)` → `nodeKey(absPath, link.anchor) | null`

## Graph (`src/models/graph.ts`, `src/models/calloutNode.ts`)

`CalloutNode` is the domain object for a graph node — owns
`absPath`, `anchor`, `name`, optional `proof`, and a computed
`key = nodeKey(absPath, anchor)`. It exposes:

- `toCyData(id)` — projects into the Cytoscape element-data shape
  (single source of truth for what gets stored on the cy node).
- `toPathNode()` — projects into `PathNode` for `RedundantIssue.path`.

`LinkGraph` is a thin headless Cytoscape wrapper:

```ts
class LinkGraph {
  readonly cy: cytoscape.Core
  readonly maxDepth: number
  nodeFor(logicalKey: string): CalloutNode | null
  nodeIdFor(logicalKey: string | null): string | null
}
```

Build phase (in the constructor):

- One node per anchored callout. Cytoscape nodes are keyed by UUID
  internally; the logical key (`absPath::anchor`) is mapped to the UUID
  via `nodeIdByKey`, and to its `CalloutNode` via `nodeByKey`.
- One directed edge per resolved wikilink whose `targetKey` lands on an
  existing node. Self-loops and duplicate edges are skipped.
- Anchorless contexts and unresolved targets are intentionally not
  represented — the plugin only reasons about anchor-targeted links.

## Rules (`src/models/rules.ts`)

Each rule has its own typed `check` signature — no shared
`DiagnosticRule` strategy interface, because the three rules don't
agree on inputs or outputs in a way that abstraction would help.

- `BrokenLinksRule.check(ctx, file, index)` →
  `{ files: BrokenFileIssue[]; anchors: BrokenAnchorIssue[] }`. A link
  with a missing file short-circuits the anchor check, so the two lists
  are disjoint per link.
- `DuplicateRule.check(ctx, file, index)` → `DuplicateIssue[]`.
  Dedup key is `index.targetKey(link, fromAbs)`; `firstRaw` is the
  earlier raw wikilink for the same target.
- `RedundantRule.check(ctx, file, graph, index)` → `RedundantIssue[]`.
  Cytoscape-driven:
  - Working subgraph excludes the current callout's node so a self-link
    can't imply its siblings.
  - `cy.bfs` builds a per-source reachability set capped by `maxDepth`.
  - `sub.aStar` produces the concrete chain stored as `path: PathNode[]`
    (mapped through `graph.nodeFor(key).toPathNode()`).
  - `A↔B` symmetric pairs are exempted.
  - Body and proof links are evaluated separately; pairing is
    preceding-only.

`Diagnoser` composes the rules with per-rule toggles:

```ts
new Diagnoser({ brokenLinks: true, duplicate: true, redundant: true })
  .diagnose(index, graph)   // → IssueReport
```

## Services

- `services/scannerService.ts` — `ScannerService.scan() →
  { index, graph, issues }`. Stateless; each call rebuilds. Takes
  `{ maxDepth, diagnoser: DiagnoserConfig }`.
- `services/graphFixerService.ts` — typed fixers, no kind-routing:
  - `fixDuplicates(issues: DuplicateIssue[], index)` and
    `fixRedundant(issues: RedundantIssue[], index)` share a single
    private `applyEdits` that groups by file/ctx, computes each
    replacement (display text → callout title fallback), splices the
    rewritten context back into the file, and writes.
  - `repointBrokenAnchors(issues: BrokenAnchorIssue[], index)` —
    best-effort repoint using `index.byAnchor`; only acts when the
    anchor resolves uniquely.
  - `$$ … $$` display-math contexts are skipped (too easy to corrupt by
    naive string replacement).
- `services/reporterService.ts` — plain-text formatter over
  `IssueReport`, grouped by file → callout → issue, with a `brief`
  mode. Currently has no consumer in the plugin; kept around for
  potential CLI use.

## UI

- `ui/results.tsx` — `ResultsModal`, a thin Obsidian `Modal` that
  mounts a React tree (`ResultsView`) and tears it down on close.
- `ui/components/ResultsView.tsx` — counts per `Issue['kind']`, fix
  action buttons (each routes to the correctly-typed list on the
  `IssueReport`), and findings grouped by file.
- `ui/components/FileGroup.tsx` — one file's `Issue[]` rendered as a
  list of `(line, label, raw, displayName)` rows.
- `ui/components/issueLabels.ts` — `ISSUE_LABEL: Record<Issue['kind'], string>`.
- `ui/graphView.ts` + `ui/components/GraphPanel.tsx` — Obsidian
  `ItemView` hosting an interactive Cytoscape view of the link graph.
  Click a node → opens the file at the anchor. The panel reuses
  `ScannerService` (with all `DiagnoserConfig` flags off) just to build
  the index + graph.

## Plugin entry (`src/main.ts`)

Composition root: instantiates `ObsidianVaultAdapter`, builds a
`DiagnoserConfig` from settings, calls `ScannerService` for snapshots,
routes typed issue lists from `IssueReport` to the matching fixer
methods, registers commands and ribbon icons, and mounts the React UI
on demand.

## Build / verify

```bash
npx tsc --noEmit          # type-check
npm run build             # esbuild → main.js (production)
npm run dev               # esbuild watch
```

`esbuild.config.mjs` marks Obsidian, `react`, `react-dom`, all node
builtins, and `node:*` prefixed builtins as external.

## Recent migration history

1. **Initial monolith** — `scripts/verify-links.mjs`, since deleted.
2. **Plugin migration** — folded the script into a SOLID-style plugin
   with adapters, services, rules, and a React UI.
3. **Cytoscape migration** — `LinkGraph` became a thin headless
   `cytoscape.Core`. Rules consume Cytoscape directly via `cy.bfs`
   (reachability) and `sub.aStar` (evidence chains). `targetKey` moved
   off the graph onto `VaultIndex`.
4. **Visualization view** — `GraphView` + `GraphPanel` mount a live
   interactive Cytoscape view in an Obsidian leaf.
5. **CalloutNode + Issue redesign** *(current)* — reintroduced
   `CalloutNode` as the domain class for graph nodes (it now owns the
   cy-data and path-node projections). Replaced the flat
   `Finding[] + kind` routing with a discriminated `Issue` union and a
   structured `IssueReport`. Each rule returns its own typed list;
   fixers take only the type they handle. Inlined single-use helpers
   in the fixer (the old `buildXxxLinkEditPlan` / `writeCalloutLinkEditPlan`
   pipeline collapsed into one shared `applyEdits` method).

## Known caveats

- Cytoscape's `bfs` `visit` callback can't natively prune a subtree by
  depth, so the depth cap is enforced inside the visitor (`if
  (depth <= maxDepth) seen.add(...)`). For low-thousands-of-callouts
  vaults this is fine; very large graphs would walk past the cap.
- `aStar` doesn't natively cap path length; we enforce `maxDepth` after
  the fact: `result.path.nodes().length - 1 <= maxDepth`.
- `index.anchorExists` (not Cytoscape) remains the source of truth for
  broken-anchor checks, because loose `^anchor` lines that aren't part
  of any callout never get graph nodes.
- `ReporterService` is currently unreferenced; either wire it up or
  remove it.

## Planned architecture migration

The current layered structure (VaultIndex → LinkGraph → rules → ScannerService) will
be collapsed into a single `KnowledgeGraph` class that owns the full lifecycle from
vault scan to issue detection. This is not yet implemented.

### Motivation

- `CalloutContext` and `CalloutNode` encode the same domain object in two different
  shapes. `CalloutNode` should be the single source of truth.
- `VaultIndex` (file/anchor lookup tables) and `ScannerService` (orchestration) exist
  only to feed the graph; absorbed into `KnowledgeGraph.build()` there is no reason
  for them to be separate classes.
- Rules live in their own module but are tightly coupled to both index and graph
  internals. Expressed as methods on `KnowledgeGraph` they lose the indirection with
  no loss of testability.
- The current secondary index (`byAnchor`, `anchorExists`, `targetKey`) can be
  eliminated entirely by keying nodes on `uuidv5(anchor, NAMESPACE)`. Because anchor
  text is globally unique by construction (a duplicate anchor throws at build time),
  the node's UUID _is_ the lookup key — O(1), no map-of-lists needed.

### New domain classes

```ts
// UUID namespace — stable across builds
const NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

interface Proof {
  text: string;       // raw proof markdown body
  links: WikiLink[];  // wikilinks found inside the proof, for future feature use
}

class CalloutNode {
  readonly id: string;           // uuidv5(anchor, NAMESPACE) — Cytoscape node id
  readonly contentHash: string;  // uuidv5(title + body, NAMESPACE) — duplicate detection
  readonly absPath: string;
  readonly anchor: string;
  readonly name: string;
  readonly proof?: Proof;

  toCyData(): Record<string, unknown>;  // projects into the cy element-data shape
}

class WikiLink {
  // carries both the parsed wikilink fields (raw, file, anchor, display, line)
  // and the resolved edge endpoints for Cytoscape
  readonly sourceId: string;   // uuidv5(sourceAnchor, NAMESPACE)
  readonly targetId: string;   // uuidv5(targetAnchor, NAMESPACE)
  readonly raw: string;
  readonly anchor: string;
  readonly display?: string;
  readonly line: number;

  toCyElement(): cytoscape.ElementDefinition;
}
```

### `KnowledgeGraph`

```ts
class KnowledgeGraph {
  readonly nodes: Map<string, CalloutNode>;  // keyed by node.id (= uuidv5(anchor))
  readonly edges: Map<string, WikiLink>;     // keyed by edge id

  // Builds the full graph from vault files.
  // Throws if the same anchor string appears in more than one file — uniqueness is
  // a precondition, not a recoverable condition.
  static async build(io: VaultReader, maxDepth?: number): Promise<KnowledgeGraph>;

  // Issue-detection methods (replace rules.ts)
  findDuplicates(): DuplicateIssue[];
  findRedundancies(): RedundantIssue[];
  findBrokenLinks(): { files: BrokenFileIssue[]; anchors: BrokenAnchorIssue[] };

  // Returns nodes + edges as Cytoscape element definitions for the visual layer
  toElements(): cytoscape.ElementDefinition[];
}
```

### Key invariants

- **Anchor uniqueness**: `KnowledgeGraph.build()` throws immediately if two callouts
  share an anchor. This is enforced globally across the vault, not per-file.
- **No secondary index**: because `id = uuidv5(anchor, NAMESPACE)` is deterministic,
  any wikilink's target node id can be computed directly from the anchor string — no
  `byAnchor` map-of-lists and no `anchorExists` scan required.
- **No `PathNode`**: `RedundantIssue.path` will store `CalloutNode[]` directly (or
  just the id chain) rather than the intermediate `PathNode` projection.
- **`CalloutContext` removed**: all per-callout state (anchor, text, links, proof)
  lives on `CalloutNode`.

### Migration steps (rough order)

1. Introduce the new `WikiLink` class and `Proof` interface; keep existing code
   compiling by keeping the old `WikiLink` type alias until the switch-over.
2. Rewrite `CalloutNode` with `id` and `contentHash`; update `graph.ts` to use it.
3. Implement `KnowledgeGraph.build()` absorbing `VaultIndex` and `ScannerService`
   logic; add anchor-uniqueness guard.
4. Port `findDuplicates`, `findRedundancies`, `findBrokenLinks` from `rules.ts` to
   methods on `KnowledgeGraph`; delete `rules.ts` and `scannerService.ts`.
5. Update `GraphPanel` to call `KnowledgeGraph.build()` and `graph.findXxx()`
   directly; remove the `VaultIndex` import from the panel entirely.

## Next-up ideas (not yet started)

- Tests: pure rules + a small synthetic vault under
  `FsVaultAdapter` would cover most regressions.
- Per-rule UI toggles already exist for diagnostics; mirror that for
  fixes (currently global).
- Pre-fix git snapshot for safety (existed in an earlier iteration,
  not currently wired up).
