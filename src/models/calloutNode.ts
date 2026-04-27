import { v5 as uuidv5 } from 'uuid';
import type { ParsedLink, Proof } from '../utils/types';

export const ANCHOR_UUID_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

/** Deterministic UUID for an anchor string — the graph node id. */
export const anchorId = (anchor: string): string =>
  uuidv5(anchor, ANCHOR_UUID_NAMESPACE);

/**
 * Domain object for a single anchored callout. Absorbs CalloutContext: owns
 * all per-callout data (text, links, proof) and knows how to project itself
 * into Cytoscape element data.
 *
 * id  = uuidv5(anchor, NAMESPACE)        — O(1) link resolution, no index needed
 * contentHash = uuidv5(name+text, NAMESPACE) — duplicate-callout detection
 */
export class CalloutNode {
  readonly id: string;
  readonly contentHash: string;
  readonly absPath: string;
  readonly anchor: string;
  readonly name: string;
  readonly startLine: number;
  readonly endLine: number;
  /** Full callout text (body + proof appended) — used by the fixer for splicing. */
  readonly text: string;
  readonly bodyLinks: ParsedLink[];
  readonly proofLinks: ParsedLink[];
  readonly allLinks: ParsedLink[];
  readonly proof?: Proof;

  constructor(
    absPath: string,
    anchor: string,
    name: string,
    startLine: number,
    endLine: number,
    text: string,
    bodyLinks: ParsedLink[],
    proofLinks: ParsedLink[],
    proof?: Proof,
  ) {
    this.absPath = absPath;
    this.anchor = anchor;
    this.name = name;
    this.startLine = startLine;
    this.endLine = endLine;
    this.text = text;
    this.bodyLinks = bodyLinks;
    this.proofLinks = proofLinks;
    this.allLinks = [...bodyLinks, ...proofLinks];
    this.proof = proof;
    this.id = anchorId(anchor);
    this.contentHash = uuidv5(name + text, ANCHOR_UUID_NAMESPACE);
  }

  toCyData(): Record<string, unknown> {
    const data: Record<string, unknown> = {
      id: this.id,
      abs: this.absPath,
      anchor: this.anchor,
      name: this.name,
    };
    if (this.proof) data.proof = true;
    return data;
  }
}
