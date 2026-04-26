# Theorem Constellation — Context Dump

A snapshot of the plugin's purpose, architecture, conventions, and recent
migrations, exported so a future agent (or human) can pick up where the
last session ended.

## What this plugin does

Theorem Constellation scans an Obsidian vault for malformed or redundant
wikilinks and (optionally) fixes them. It enforces the conventions in
`co.md` at the repo root:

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

## Repo layout (relevant pieces)

```
School/
├── co.md                         # Notebase conventions (source of truth)
├── plugin/
│   ├── manifest.json             # Obsidian plugin manifest
│   ├── package.json              # Cytoscape, React, esbuild, Obsidian types
│   ├── tsconfig.json
│   ├── esbuild.config.mjs        # bundles, marks `node:*` builtins external
│   ├── main.js                   # built artifact (~600 KB w/ Cytoscape)
│   └── src/
│       ├── main.ts               # Plugin composition root
│       ├── settings.ts           # Settings model + tab (incl. gitBackup)
│       ├── types.ts              # Shared domain types + IO contracts
│       ├── parsing.ts            # parseCallouts + parseLinks
│       ├── vaultIndex.ts         # VaultIndex (files, anchors, resolveFile, targetKey)
│       ├── graph.ts              # LinkGraph (headless cytoscape.Core)
│       ├── rules.ts              # DiagnosticRule, BrokenLinks/Duplicate/Redundant, Diagnoser
│       ├── fixer.ts              # Mutators that rewrite link runs in markdown
│       ├── adapters/
│       │   ├── obsidianVaultAdapter.ts   # VaultIO over Obsidian's Vault API
│       │   └── fsVaultAdapter.ts         # VaultIO over node:fs (CLI/tests)
│       ├── services/
│       │   ├── scan.ts                   # ScanService (index + graph + diagnose)
│       │   ├── fix.ts                    # FixService + git pre-fix backup
│       │   └── reporting.ts              # Naming + Reporter (text output)
│       └── ui/
│           └── results.tsx               # React functional UI for results
```

## Architecture (post-Cytoscape migration)

```mermaid
flowchart LR
  Adapter[VaultIO adapter\n(Obsidian / fs)] -- read/write --> Index[VaultIndex]
  Index -- files + anchors + resolveFile --> Graph[LinkGraph\n(cytoscape.Core, headless)]
  Graph -- cy.bfs / cy.elements().aStar --> Rules
  Index -- targetKey, anchorExists --> Rules
  Rules --> Findings
  Findings --> Reporter & Fixer & UI
```

`LinkGraph` owns a headless `cytoscape.Core` (`headless: true,
styleEnabled: false`). All graph traversal in `rules.ts` goes through
Cytoscape selectors and built-in algorithms — there is no custom
adjacency list, no hand-written DFS/BFS.

## Key data shapes (`src/types.ts`)

- `WikiLink`: parsed `[[file#^anchor|display]]` with `raw`, `file`,
  `anchor`, `heading`, `display`, byte `index`, `line`.
- `CalloutContext`: `{ type, name, startLine, endLine, anchor, text,
  links, calloutLinks, proofLinks }`. `links` is the union; the rules
  pair body vs. proof when checking redundancy.
- `FileEntry`: `{ absPath, basename, contexts, allAnchors }`.
- `PathNode`: `{ abs, anchor, key }`. Graph node keys are
  `nodeKey(absPath, anchor) === \`${absPath}::${anchor ?? ''}\``.
- `Finding`: `{ file, ctx, kind, link, evidence? }` where `kind ∈
  'broken-file' | 'broken-anchor' | 'duplicate' | 'redundant'`.
- IO contracts: `VaultReader { list(), read() }`, `VaultWriter
  { write() }`, `VaultIO = both`.

## Indexing (`src/vaultIndex.ts`)

`VaultIndex.build(reader)` walks every `.md` outside `.obsidian`,
`.git`, `.trash`, `node_modules`, `Assets`, parses callouts, and fills:

- `byPath: Map<absPath, FileEntry>`
- `byBasename: Map<basename, absPath[]>`
- `byAnchor: Map<anchor, absPath[]>`

Lookups:
- `resolveFile(linkFile, fromAbs)` — basename match, then suffix match,
  then nearest-common-prefix against `fromAbs`.
- `anchorExists(absPath, anchor)`
- `resolveAnchor(absPath, anchor)` → `CalloutContext | null`
- `targetKey(link, fromAbs)` → `nodeKey(absPath, link.anchor) | null`

## Graph (`src/graph.ts`)

Headless Cytoscape wrapper. Public surface is intentionally tiny:

```ts
class LinkGraph {
  readonly cy: cytoscape.Core
  readonly maxDepth: number
  nodeAt(absPath: string, anchor: string | null): NodeSingular | null
}
```

Build phase (in the constructor):

- One node per callout: `data: { id: nodeKey(abs, anchor), abs, anchor, name }`.
- One synthetic file node per file with `anchor: null` so links that
  omit anchors still have a target.
- One directed edge per resolved wikilink, deduped by
  `(source, target)` via a `Set`. Self-loops skipped. Edges added from
  both the callout's own node *and* the synthetic file node, so
  `[[Foo]]` and `[[Foo#^bar]]` both contribute correctly.

## Rules (`src/rules.ts`)

`DiagnosticRule` interface keeps `(ctx, file, graph, index)` for
uniformity even though `BrokenLinksRule` and `DuplicateRule` no longer
need the graph.

- `BrokenLinksRule` — `index.resolveFile` for `broken-file`,
  `index.anchorExists` for `broken-anchor`.
- `DuplicateRule` — `index.targetKey(link, fromAbs)` is the dedup key.
- `RedundantRule` — Cytoscape-driven:
  ```ts
  const blocked = ctx.anchor ? cy.getElementById(blockedKey) : cy.collection()
  const sub = cy.elements().difference(blocked)

  // Reachability cache per source key
  sub.bfs({
    root,
    directed: true,
    visit: (v, _e, _u, _i, depth) => {
      if (depth > 0 && depth <= maxDepth) seen.add(v.id())
    },
  })

  // Concrete chain for evidence
  const result = sub.aStar({ root, goal, directed: true, weight: () => 1 })
  if (result.found && pathNodes.length - 1 <= maxDepth) { /* report */ }
  ```
  Body and proof are evaluated separately; pairing is preceding-only;
  `A↔B` symmetric exemption preserved.

`Diagnoser.withDefaults()` composes `BrokenLinksRule`, `DuplicateRule`,
`RedundantRule` and runs them per `(file, ctx)`.

## Services

- `services/scan.ts` — `ScanService.scan() → { index, graph, findings }`.
  Stateless; each call rebuilds. Takes `{ maxDepth, rules }`.
- `services/fix.ts` — `FixService` + git pre-fix backup.
  - Before any write, `ensurePreFixCommit()` runs `git add -A && git
    commit -m "theorem-constellation: pre-fix snapshot"` from the vault root
    so accidental rewrites are recoverable.
  - Granular toggles for `--fix-duplicates` and `--fix-redundant`.
  - Delegates the actual mutation to `fixer.ts`.
- `services/reporting.ts` — `Naming` (display-text > callout name >
  basename) and `Reporter` (plain-text grouped by file → callout →
  finding, with `--brief` mode).

## Fixer (`src/fixer.ts`)

- `unlink(link)` → replacement string. For links *with* explicit display
  text, returns the display text. For anchor-only links like
  `[[#^abc]]`, returns the **original raw wikilink** to avoid blanking
  the line and collapsing whitespace. `applyFixes()` skips replacements
  whose `replacement === raw`.
- `repointBrokenAnchors()` — best-effort fix-up using the index's
  `byAnchor` map.

## UI (`src/ui/results.tsx`)

React functional component (mounted via `ReactDOM.createRoot`). Shows
findings grouped by file, lets the user run fixes from the modal, and
talks to the services via dependency injection from `main.ts`.

## Plugin entry (`src/main.ts`)

Composition root: instantiates `ObsidianVaultAdapter`, `ScanService`,
`FixService`, `Naming`/`Reporter`, registers commands, and mounts the
React UI on demand.

## Build / verify

```bash
cd plugin
npx tsc --noEmit          # type-check
npm run build             # esbuild → main.js (production)
npm run dev               # esbuild watch
```

`esbuild.config.mjs` marks Obsidian, `react`, `react-dom`, all node
builtins, and `node:*` prefixed builtins as external. After the
Cytoscape migration, `main.js` is ~600 KB (was ~150 KB pre-migration).

`ReadLints` over `plugin/src` should be clean.

## Recent migration history

1. **Initial monolith** — `scripts/verify-links.mjs`, since deleted.
2. **OO refactor** — Introduced `Callout` graph nodes, depth-limited
   reachability, redundancy with self-reference exclusion and
   symmetry exemption; preceding-only pairing; body/proof split.
3. **Fix safety** — Auto git pre-fix commit; `unlink` preserves
   anchor-only links; targeted manual recovery for files corrupted by
   earlier `--fix` runs.
4. **Plugin migration** — Folded the script into a SOLID-style plugin
   under `plugin/src/`, with adapters, services, rules, and a React
   UI. All TypeScript files use `lowercaseCamelCase`.
5. **Tree trimming** — Collapsed `core/` subfolders into flat files
   (`types.ts`, `parsing.ts`, `vaultIndex.ts`, `graph.ts`, `rules.ts`,
   `fixer.ts`); merged services and the UI files.
6. **Cytoscape migration** *(current)* — `LinkGraph` is now a thin
   headless `cytoscape.Core`. `rules.ts` consumes Cytoscape directly
   via `cy.bfs` (reachability) and `sub.aStar` (evidence chains).
   `targetKey` moved off the graph onto `VaultIndex`. Removed
   `CalloutNode` class, `TargetNode` type, custom `reachableFrom` and
   `shortestPath`.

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

## Next-up ideas (not yet started)

- Visualization view: optionally render the Cytoscape graph (the engine
  is already loaded; we just don't mount it). Reasonable next step now
  that the graph layer is `cy`-native.
- Per-rule UI toggles already exist for fixes; mirror that for scans
  (skip redundancy on huge vaults to save time).
- Tests: pure rules + a small synthetic vault under
  `services/scan.ts`'s `FsVaultAdapter` would cover most regressions.
