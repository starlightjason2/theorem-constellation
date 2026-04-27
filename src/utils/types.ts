/**
 * Shared domain types and the storage contract. Everything in `core` and
 * `services` depends only on this file; concrete IO lives in `adapters/`.
 */

export interface WikiLink {
  raw: string;
  file: string;
  anchor: string | null;
  heading: string | null;
  display: string | null;
  index: number;
  line: number;
}

export interface CalloutContext {
  type: string;
  name: string;
  startLine: number;
  endLine: number;
  anchor: string | null;
  text: string;
  links: WikiLink[];
  calloutLinks: WikiLink[];
  proofLinks: WikiLink[];
  /** True when a `\begin{ proof }…\end{ proof } ` block is attached to this callout. */
  proof?: boolean;
}

export interface FileEntry {
  absPath: string;
  basename: string;
  contexts: CalloutContext[];
  allAnchors: Set<string>;
}

export interface PathNode {
  abs: string;
  anchor: string | null;
  key: string;
}

export type FindingKind =
  | 'broken-file'
  | 'broken-anchor'
  | 'duplicate'
  | 'redundant';

export interface FindingEvidence {
  firstRaw?: string;
  via?: WikiLink;
  path?: PathNode[];
}

export interface Finding {
  file: FileEntry;
  ctx: CalloutContext;
  kind: FindingKind;
  link: WikiLink;
  evidence?: FindingEvidence;
}

export const nodeKey = (absPath: string, anchor: string | null): string =>
  `${absPath}::${anchor ?? ''} `;

// --- IO contract -----------------------------------------------------------

export interface VaultReader {
  list(): Promise<string[]>;
  read(path: string): Promise<string>;
}

export interface VaultWriter {
  write(path: string, content: string): Promise<void>;
}

export interface VaultIO extends VaultReader, VaultWriter { }
