import { CalloutContext, FileEntry, Finding, PathNode, WikiLink, nodeKey } from '../utils/types';
import { LinkGraph } from './graph';
import { VaultIndex } from '../models/vaultIndex';

// ---------------------------------------------------------------------------
// Rule strategy interface
// ---------------------------------------------------------------------------

/**
 * Strategy interface for a single diagnostic check. Implementations must be
 * stateless across calls so the Diagnoser can run them in any order. New
 * checks plug in by adding a class — no existing code is modified (OCP).
 */
export interface DiagnosticRule {
  readonly name: string;
  check(
    ctx: CalloutContext,
    file: FileEntry,
    graph: LinkGraph,
    index: VaultIndex,
  ): Finding[];
}

// ---------------------------------------------------------------------------
// Concrete rules
// ---------------------------------------------------------------------------

/**
 * Reports links whose file or anchor does not resolve. File errors short-
 * circuit anchor checks for the same link.
 */
export class BrokenLinksRule implements DiagnosticRule {
  readonly name = 'broken-links';

  check(ctx: CalloutContext, file: FileEntry, _graph: LinkGraph, index: VaultIndex): Finding[] {
    const out: Finding[] = [];
    for (const link of ctx.links) {
      const abs = index.resolveFile(link.file, file.absPath);
      if (!abs) {
        out.push({ file, ctx, kind: 'broken-file', link });
        continue;
      }
      if (link.anchor && !index.anchorExists(abs, link.anchor)) {
        out.push({ file, ctx, kind: 'broken-anchor', link });
      }
    }
    return out;
  }
}

/**
 * Same resolved target linked more than once inside one callout.
 * The first occurrence is the canonical link; later ones are flagged.
 */
export class DuplicateRule implements DiagnosticRule {
  readonly name = 'duplicate';

  check(ctx: CalloutContext, file: FileEntry, _graph: LinkGraph, index: VaultIndex): Finding[] {
    const out: Finding[] = [];
    const firstSeen = new Map<string, string>();
    for (const link of ctx.links) {
      const key = index.targetKey(link, file.absPath);
      if (!key) continue;
      const prevRaw = firstSeen.get(key);
      if (prevRaw !== undefined) {
        out.push({
          file,
          ctx,
          kind: 'duplicate',
          link,
          evidence: { firstRaw: prevRaw },
        });
      } else {
        firstSeen.set(key, link.raw);
      }
    }
    return out;
  }
}

/**
 * Flags links that an *earlier* link in the same context already reaches
 * transitively. Uses Cytoscape's BFS for reachability and aStar for the
 * concrete chain shown in evidence.
 *
 * Two safety valves:
 *  - The current callout's own node is excluded from the working subgraph
 *    so a self-link cannot imply its siblings via an artificial round-trip.
 *  - If A reaches B *and* B reaches A, neither is flagged: such pairs encode
 *    genuine duality, not redundancy.
 *
 * Body and proof links are evaluated separately:
 *  - Callout body links use only preceding body links as context.
 *  - Proof links use the entire callout body plus preceding proof links.
 */
export class RedundantRule implements DiagnosticRule {
  readonly name = 'redundant';

  check(ctx: CalloutContext, file: FileEntry, graph: LinkGraph, index: VaultIndex): Finding[] {
    const { cy, maxDepth } = graph;
    const blockedKey = nodeKey(file.absPath, ctx.anchor);
    const blocked = ctx.anchor ? cy.getElementById(blockedKey) : cy.collection();
    const sub = cy.elements().difference(blocked);

    const calloutLinks = ctx.calloutLinks;
    const proofLinks = ctx.proofLinks;
    const calloutKeys = calloutLinks.map((l) => index.targetKey(l, file.absPath));
    const proofKeys = proofLinks.map((l) => index.targetKey(l, file.absPath));

    const reachableCache = new Map<string, Set<string>>();
    const getReachable = (key: string | null): Set<string> => {
      if (!key) return new Set();
      const cached = reachableCache.get(key);
      if (cached) return cached;
      const root = sub.getElementById(key);
      const seen = new Set<string>();
      if (root.nonempty()) {
        sub.bfs({
          root,
          directed: true,
          visit: (v, _e, _u, _i, depth) => {
            if (depth > 0 && depth <= maxDepth) seen.add(v.id());
          },
        });
      }
      reachableCache.set(key, seen);
      return seen;
    };

    const out: Finding[] = [];

    const detect = (
      checkLinks: WikiLink[],
      checkKeys: (string | null)[],
      precedingLinks: WikiLink[],
      precedingKeys: (string | null)[],
    ): void => {
      const allLinks = precedingLinks.concat(checkLinks);
      const allKeys = precedingKeys.concat(checkKeys);
      const offset = precedingLinks.length;

      for (let i = 0; i < checkLinks.length; i++) {
        const myKey = checkKeys[i];
        if (!myKey) continue;
        const myIndex = offset + i;

        for (let j = 0; j < myIndex; j++) {
          const otherKey = allKeys[j];
          if (!otherKey || otherKey === myKey) continue;
          if (otherKey === blockedKey) continue;

          const reachableFromOther = getReachable(otherKey);
          if (!reachableFromOther.has(myKey)) continue;

          const reachableFromMine = getReachable(myKey);
          if (reachableFromMine.has(otherKey)) continue;

          const fromNode = sub.getElementById(otherKey);
          const toNode = sub.getElementById(myKey);
          if (fromNode.empty() || toNode.empty()) continue;

          const result = sub.aStar({
            root: fromNode,
            goal: toNode,
            directed: true,
            weight: () => 1,
          });
          if (!result.found) continue;
          const pathNodes = result.path.nodes();
          if (pathNodes.length <= 1 || pathNodes.length - 1 > maxDepth) continue;

          const path: PathNode[] = pathNodes.map((n) => ({
            abs: n.data('abs'),
            anchor: n.data('anchor'),
            key: n.id(),
          }));

          out.push({
            file,
            ctx,
            kind: 'redundant',
            link: checkLinks[i],
            evidence: { via: allLinks[j], path },
          });
          break;
        }
      }
    };

    detect(calloutLinks, calloutKeys, [], []);
    detect(proofLinks, proofKeys, calloutLinks, calloutKeys);

    return out;
  }
}

// ---------------------------------------------------------------------------
// Diagnoser
// ---------------------------------------------------------------------------

/**
 * Composes rules over the index. The set of rules is injected so callers can
 * subset them (e.g. UI checkbox), and tests can supply mocks.
 */
export class Diagnoser {
  constructor(private readonly rules: readonly DiagnosticRule[]) { }

  static withDefaults(): Diagnoser {
    return new Diagnoser([new BrokenLinksRule(), new DuplicateRule(), new RedundantRule()]);
  }

  diagnose(index: VaultIndex, graph: LinkGraph): Finding[] {
    const findings: Finding[] = [];
    for (const file of index.files()) {
      for (const ctx of file.contexts) {
        if (ctx.links.length === 0) continue;
        for (const rule of this.rules) {
          findings.push(...rule.check(ctx, file, graph, index));
        }
      }
    }
    return findings;
  }
}
