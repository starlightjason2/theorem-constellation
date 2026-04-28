import type cytoscape from 'cytoscape';

/**
 * A resolved directed edge in the knowledge graph.
 *
 * Pure structural identity: `sourceId`, `targetId`, and a derived `id` for
 * cytoscape. The lexical detail of the originating wikilink (raw text,
 * display, line number, etc.) lives on the source `CalloutNode`'s
 * `links` / `proofLinks` arrays as `ParsedLink`s — that's the right
 * layer for "what the user typed". `WikiLink` answers the orthogonal
 * question of "what the graph resolved".
 *
 * Constructed only when the target anchor resolves to a known node, so
 * both endpoints are guaranteed to exist.
 */
export class GraphEdge {
  readonly id: string;

  constructor(
    public readonly sourceId: string,
    public readonly targetId: string,
  ) {
    this.id = `${sourceId}->${targetId}`;
  }

  toCyElement(): cytoscape.ElementDefinition {
    return {
      group: 'edges',
      data: { id: this.id, source: this.sourceId, target: this.targetId },
    };
  }
}
