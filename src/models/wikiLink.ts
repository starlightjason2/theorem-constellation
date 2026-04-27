import type cytoscape from 'cytoscape';
import type { ParsedLink } from '../utils/types';

/**
 * A resolved directed edge in the knowledge graph. Carries the raw parsed
 * link data (for the fixer and reporter) alongside the resolved Cytoscape
 * endpoint IDs (uuidv5-based, deterministic from anchor strings).
 */
export class WikiLink {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly raw: string;
  readonly file: string;
  readonly anchor: string;
  readonly display: string | null;
  readonly line: number;

  constructor(sourceId: string, targetId: string, parsed: ParsedLink) {
    this.id = `${sourceId}:${targetId}`;
    this.sourceId = sourceId;
    this.targetId = targetId;
    this.raw = parsed.raw;
    this.file = parsed.file;
    this.anchor = parsed.anchor!;
    this.display = parsed.display;
    this.line = parsed.line;
  }

  toCyElement(): cytoscape.ElementDefinition {
    return {
      group: 'edges',
      data: { id: this.id, source: this.sourceId, target: this.targetId },
    };
  }
}
