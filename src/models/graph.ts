import cytoscape, { Core, NodeSingular } from 'cytoscape';
import { DEFAULT_MAX_DEPTH } from '../constants';
import { nodeKey } from '../utils/types';
import { VaultIndex } from './vaultIndex';

/**
 * Headless Cytoscape graph of the vault's anchor-based wikilink network.
 * Only callouts (anchored contexts) become graph nodes — cross-file or
 * file-level links without anchors are intentionally excluded; this plugin
 * only reasons about anchor-targeted relationships.
 *
 * Each node carries `{ abs, anchor, name, proof? }` data. The `cy` core is
 * exposed publicly so consumers can use Cytoscape's selectors and built-in
 * algorithms (bfs, aStar, dijkstra, …) directly.
 */
export class LinkGraph {
  readonly cy: Core;
  readonly maxDepth: number;

  constructor(index: VaultIndex, maxDepth: number = DEFAULT_MAX_DEPTH) {
    this.cy = cytoscape({ headless: true, styleEnabled: false });
    this.maxDepth = maxDepth;
    this.build(index);
  }

  /** Get the Cytoscape node for a callout's (file, anchor), or null if absent. */
  nodeAt(absPath: string, anchor: string): NodeSingular | null {
    const node = this.cy.getElementById(nodeKey(absPath, anchor));
    return node.empty() ? null : (node as NodeSingular);
  }

  private build(index: VaultIndex): void {
    for (const file of index.files()) {
      for (const ctx of file.contexts) {
        if (!ctx.anchor) continue;
        const data: Record<string, unknown> = {
          id: nodeKey(file.absPath, ctx.anchor),
          abs: file.absPath,
          anchor: ctx.anchor,
          name: ctx.name || ctx.type,
        };
        if (ctx.proof) data.proof = true;
        this.cy.add({ group: 'nodes', data });
      }
    }

    const seenEdges = new Set<string>();
    for (const file of index.files()) {
      for (const ctx of file.contexts) {
        if (!ctx.anchor) continue;
        const sourceId = nodeKey(file.absPath, ctx.anchor);
        for (const link of ctx.links) {
          const targetId = index.targetKey(link, file.absPath);
          if (!targetId || targetId === sourceId) continue;
          if (this.cy.getElementById(targetId).empty()) continue;
          const edgeKey = `${sourceId}\u0000${targetId}`;
          if (seenEdges.has(edgeKey)) continue;
          seenEdges.add(edgeKey);
          this.cy.add({
            group: 'edges',
            data: { source: sourceId, target: targetId },
          });
        }
      }
    }
  }
}
