import cytoscape, { Core, ElementDefinition } from 'cytoscape';
import { DEFAULT_MAX_DEPTH, MARKDOWN_EXT, SKIP_DIR_RE } from '../constants';
import { parseCallouts } from '../utils/parsing';
import type { VaultReader, WikiLink } from '../utils/types';
import { CalloutNode, anchorId } from './calloutNode';
import { GraphEdge } from './wikiLink';

/**
 * The central domain object. Owns the full vault graph: parses files,
 * enforces global anchor uniqueness, and builds a Cytoscape Core ready to
 * hand to the renderer.
 *
 * The constructor does all the synchronous building work — node collection,
 * edge derivation, cytoscape construction. The async `build` factory only
 * exists to wrap file I/O; it parses every markdown file and hands the
 * resulting `CalloutNode[]` to `new KnowledgeGraph(...)`.
 */
export class KnowledgeGraph {
  /** anchor-uuid → node lookup. Globally unique by construction. */
  readonly nodes: Map<string, CalloutNode>;
  /** All wikilink edges. Same data lives in `cy` for traversal. */
  readonly edges: GraphEdge[];
  /** Cytoscape core mirroring `nodes` + `edges`. */
  readonly cy: Core;
  /** Links collapsed during edge dedup (same source→target seen twice in one callout). */
  readonly duplicateLinks: WikiLink[] = [];

  /**
   * Build the entire graph synchronously from already-parsed callouts.
   * Field initializers run before this body, so `duplicateLinks` is a live
   * `[]` when `collectEdges` pushes into it.
   */
  constructor(parsedNodes: CalloutNode[]) {
    this.nodes = this.collectNodes(parsedNodes);
    this.edges = this.collectEdges();
    this.cy = cytoscape({
      headless: true,
      styleEnabled: false,
      elements: [
        ...[...this.nodes.values()].map((n) => ({ group: 'nodes' as const, data: n.toCyData() })),
        ...this.edges.map((e) => e.toCyElement()),
      ],
    });
  }

  /**
   * Async factory for the common case: read the vault, parse every markdown
   * file, then construct the graph. The constructor itself stays sync.
   */
  static async build(reader: VaultReader): Promise<KnowledgeGraph> {
    const paths = (await reader.list()).filter(
      (p) => p.endsWith(MARKDOWN_EXT) && !SKIP_DIR_RE.test(p),
    );
    const parsedNodes = await Promise.all(
      paths.map(async (filePath) => parseCallouts(await reader.read(filePath), filePath)),
    );
    return new KnowledgeGraph(parsedNodes.flat());
  }

  /**
   * Reduce parsed callouts into an `id → node` map, throwing if any anchor
   * appears in more than one callout. All collisions are collected first so
   * the user gets one grouped error instead of fix-rebuild-find-next loops.
   */
  private collectNodes(parsedNodes: CalloutNode[]): Map<string, CalloutNode> {
    const duplicateAnchorMsg: string[] = [];
    const nodes = parsedNodes.reduce((acc, node) => {
      const existing = acc.get(node.id);
      if (existing) {
        duplicateAnchorMsg.push(`  ^${node.anchor}  →  ${existing.filePath}  and  ${node.filePath}`);
      } else {
        acc.set(node.id, node);
      }
      return acc;
    }, new Map<string, CalloutNode>());

    if (duplicateAnchorMsg.length > 0) {
      const msg = `Duplicate anchors found (anchors must be globally unique):\n${duplicateAnchorMsg.join('\n')}`;
      console.error('[Theorem Constellation]', msg);
      throw new Error(msg);
    }
    return nodes;
  }

  /**
   * Walk every node's links and emit one `GraphEdge` per unique (source,
   * target) pair. Filters: anchorless links, self-loops, dangling refs,
   * and within-callout duplicates (recorded on `this.duplicateLinks`).
   */
  private collectEdges(): GraphEdge[] {
    const seenEdgeKeys = new Set<string>();

    return [...this.nodes.values()].flatMap((node) =>
      node.links.flatMap((link: WikiLink) => {
        // only links with an anchor can resolve to a graph node
        if (!link.anchor) {
          console.warn(`Skipping non-anchor link ${link.raw} in ${node.filePath} -> ${node.name}`);
          return [];
        }

        const targetId = anchorId(link.anchor);

        // drop self-loops
        if (targetId === node.id) return [];

        // drop dangling reference
        if (!this.nodes.has(targetId)) {
          console.warn(`Dropping dangling anchor ${link.anchor} in ${node.filePath} -> ${node.name}`);
          return [];
        }

        // drop duplicate references — record them on the graph for later inspection
        const edgeKey = `${node.id}->${targetId}`;
        if (seenEdgeKeys.has(edgeKey)) {
          this.duplicateLinks.push(link);
          console.warn(`Dropping duplicate link ${link.raw} in ${node.filePath} -> ${node.name}`);
          return [];
        }
        seenEdgeKeys.add(edgeKey);

        return [new GraphEdge(node.id, targetId)];
      }),
    );
  }

  /**
   * A link from `node` to T is redundant if an *earlier* link in the same
   * callout already reaches T via some path that doesn't pass through
   * `node` itself. Walks each candidate (i) against every prior link (j)
   * and asks A* whether such a path exists in the source-blocked subgraph.
   *
   * Returns the flagged links — a pure function of the graph state, no
   * side effects on the instance. Caller decides what to do with them.
   */
  findRedundancies(filePath?: string, maxDepth: number = DEFAULT_MAX_DEPTH): WikiLink[] {
    const redundantLinks: WikiLink[] = [];
    const allNodes = [...this.nodes.values()];
    const sourceNodes = filePath
      ? allNodes.filter((n) => n.filePath === filePath)
      : allNodes;

    for (const sourceNode of sourceNodes) {
      // Block this source so candidate paths can't trivially loop through it.
      const sourceBlockedGraph = this.cy.elements().difference(this.cy.$id(sourceNode.id));
      const linkTargetIds = sourceNode.links.map((link) =>
        link.anchor ? anchorId(link.anchor) : null,
      );

      for (let linkIdx = 0; linkIdx < linkTargetIds.length; linkIdx++) {
        const currentTargetId = linkTargetIds[linkIdx];
        if (
          !currentTargetId ||
          currentTargetId === sourceNode.id ||
          !this.nodes.has(currentTargetId)
        ) continue;

        for (let otherLinkIdx = 0; otherLinkIdx < linkIdx; otherLinkIdx++) {
          const earlierTargetId = linkTargetIds[otherLinkIdx];
          if (
            !earlierTargetId ||
            earlierTargetId === currentTargetId ||
            earlierTargetId === sourceNode.id
          ) continue;

          const pathResult = sourceBlockedGraph.aStar({
            root: sourceBlockedGraph.$id(earlierTargetId),
            goal: sourceBlockedGraph.$id(currentTargetId),
            directed: true,
            weight: () => 1,
          });

          // can't reach goal, no redundancy 
          if (pathResult.found) {
            const hops = pathResult.path.nodes().length - 1;
            if (hops >= 1 && hops <= maxDepth) {
              const currentLink = sourceNode.links[linkIdx];
              const earlierLink = sourceNode.links[otherLinkIdx];
              console.warn(
                `[Theorem Constellation] Redundant link in ${sourceNode.filePath} ` +
                `(${sourceNode.name || sourceNode.anchor}): ` +
                `${currentLink.display} already implied by ${earlierLink.display} (${hops} hop${hops === 1 ? '' : 's'})`,
              );
              redundantLinks.push(currentLink);
              break; // one prior implication is enough to flag
            }
          }
        }
      }
    }

    return redundantLinks;
  }

  /** Snapshot every node + edge as Cytoscape element definitions. */
  toElements(): ElementDefinition[] {
    return this.cy.elements().jsons() as ElementDefinition[];
  }
}
