import type { CalloutNode } from '../models/calloutNode';
import type { ParsedLink } from './types';

interface IssueBase {
  node: CalloutNode;
  link: ParsedLink;
}

export interface BrokenFileIssue extends IssueBase {
  kind: 'broken-file';
}

export interface BrokenAnchorIssue extends IssueBase {
  kind: 'broken-anchor';
}

export interface DuplicateIssue extends IssueBase {
  kind: 'duplicate';
  /** Raw text of the prior link in the same callout that this duplicates. */
  firstRaw: string;
}

export interface RedundantIssue extends IssueBase {
  kind: 'redundant';
  /** The earlier link that already implies this one. */
  via: ParsedLink;
  /** Concrete chain through the graph from via's target to this link's target. */
  path: CalloutNode[];
}

export type Issue =
  | BrokenFileIssue
  | BrokenAnchorIssue
  | DuplicateIssue
  | RedundantIssue;

export interface IssueReport {
  brokenFiles: BrokenFileIssue[];
  brokenAnchors: BrokenAnchorIssue[];
  duplicates: DuplicateIssue[];
  redundant: RedundantIssue[];
}
