import cytoscape, { Core } from 'cytoscape';
import { DEFAULT_MAX_DEPTH, MARKDOWN_EXT, SKIP_DIR_RE } from '../constants';
import { parseCallouts } from '../utils/parsing';
import { basenameNoExt, commonPrefixLen, dirname } from '../utils/helpers';
import type { ParsedLink, VaultReader } from '../utils/types';
import type {
  BrokenAnchorIssue,
  BrokenFileIssue,
  DuplicateIssue,
  IssueReport,
  RedundantIssue,
} from '../utils/issues';
import { CalloutNode, anchorId } from './calloutNode';
import { WikiLink } from './wikiLink';

export interface DiagnoserConfig {
  brokenLinks: boolean;
  duplicate: boolean;
  redundant: boolean;
}

/**
 * The central domain object. Owns the full vault graph: parses files,
 * enforces global anchor uniqueness, builds the Cytoscape core, and exposes
 * typed issue-detection methods.
 *
 * Absorbs VaultIndex (file/anchor lookup), LinkGraph (cy core), and the
 * Diagnoser/rule classes from the previous architecture.
 */
export class KnowledgeGraph {
  readonly nodes: Map<string, CalloutNode>;
  readonly edges: WikiLink[];
  readonly cy: Core;
  readonly maxDepth: number;
  private readonly byBasename: Map<string, string[]>;
  private readonly fileAnchors: Map<string, Set<string>>;

  private constructor(
    nodes: Map<string, CalloutNode>,
    edges: WikiLink[],
    cy: Core,
    maxDepth: number,
    byBasename: Map<string, string[]>,
    fileAnchors: Map<string, Set<string>>,
  ) {
    this.nodes = nodes;
    this.edges = edges;
    this.cy = cy;
    this.maxDepth = maxDepth;
    this.byBasename = byBasename;
    this.fileAnchors = fileAnchors;
  }

  /**
   * Builds the full knowledge graph from the vault.
   * Throws if the same anchor string appears in more than one callout —
   * global anchor uniqueness is a precondition, not a recoverable condition.
   */
  static async build(
    reader: VaultReader,
    maxDepth: number = DEFAULT_MAX_DEPTH,
  ): Promise<KnowledgeGraph> {
    const paths = (await reader.list()).filter(
      (p) => p.endsWith(MARKDOWN_EXT) && !SKIP_DIR_RE.test(p),
    );

    const nodes = new Map<string, CalloutNode>();
    const byBasename = new Map<string, string[]>();
    const fileAnchors = new Map<string, Set<string>>();
    const duplicates: string[] = [];

    for (const absPath of paths) {
      const text = await reader.read(absPath);
      const { contexts, allAnchors } = parseCallouts(text);

      fileAnchors.set(absPath, allAnchors);
      const base = basenameNoExt(absPath);
      const bList = byBasename.get(base) ?? [];
      bList.push(absPath);
      byBasename.set(base, bList);

      for (const ctx of contexts) {
        if (!ctx.anchor) continue;
        const node = new CalloutNode(
          absPath,
          ctx.anchor,
          ctx.name || ctx.type,
          ctx.startLine,
          ctx.endLine,
          ctx.text,
          ctx.bodyLinks,
          ctx.proofLinks,
          ctx.proof,
        );
        if (nodes.has(node.id)) {
          const existing = nodes.get(node.id)!;
          duplicates.push(`  ^${ctx.anchor}  →  ${existing.absPath}  and  ${absPath}`);
        } else {
          nodes.set(node.id, node);
        }
      }
    }

    if (duplicates.length > 0) {
      const msg = `Duplicate anchors found (anchors must be globally unique):\n${duplicates.join('\n')}`;
      console.error('[Theorem Constellation]', msg);
      throw new Error(msg);
    }

    const cy = cytoscape({ headless: true, styleEnabled: false });
    const edges: WikiLink[] = [];

    for (const node of nodes.values()) {
      cy.add({ group: 'nodes', data: node.toCyData() });
    }

    const seenEdges = new Set<string>();
    for (const node of nodes.values()) {
      for (const link of node.allLinks) {
        if (!link.anchor) continue;
        const targetId = anchorId(link.anchor);
        if (targetId === node.id) continue;
        if (!nodes.has(targetId)) continue;
        const edgeKey = `${node.id}:${targetId}`;
        if (seenEdges.has(edgeKey)) continue;
        seenEdges.add(edgeKey);
        const wl = new WikiLink(node.id, targetId, link);
        edges.push(wl);
        cy.add(wl.toCyElement());
      }
    }

    return new KnowledgeGraph(nodes, edges, cy, maxDepth, byBasename, fileAnchors);
  }

  // ---------------------------------------------------------------------------
  // Diagnostics
  // ---------------------------------------------------------------------------

  diagnose(config: DiagnoserConfig): IssueReport {
    const report: IssueReport = {
      brokenFiles: [],
      brokenAnchors: [],
      duplicates: [],
      redundant: [],
    };
    if (config.brokenLinks) {
      const r = this.findBrokenLinks();
      report.brokenFiles = r.files;
      report.brokenAnchors = r.anchors;
    }
    if (config.duplicate) report.duplicates = this.findDuplicates();
    if (config.redundant) report.redundant = this.findRedundancies();
    return report;
  }

  findBrokenLinks(): { files: BrokenFileIssue[]; anchors: BrokenAnchorIssue[] } {
    const files: BrokenFileIssue[] = [];
    const anchors: BrokenAnchorIssue[] = [];
    for (const node of this.nodes.values()) {
      for (const link of node.allLinks) {
        const abs = this.resolveFile(link.file, node.absPath);
        if (!abs) {
          files.push({ kind: 'broken-file', node, link });
          continue;
        }
        if (link.anchor && !(this.fileAnchors.get(abs)?.has(link.anchor) ?? false)) {
          anchors.push({ kind: 'broken-anchor', node, link });
        }
      }
    }
    return { files, anchors };
  }

  findDuplicates(): DuplicateIssue[] {
    const out: DuplicateIssue[] = [];
    for (const node of this.nodes.values()) {
      const firstSeen = new Map<string, string>();
      for (const link of node.allLinks) {
        if (!link.anchor) continue;
        const tid = anchorId(link.anchor);
        const prevRaw = firstSeen.get(tid);
        if (prevRaw !== undefined) {
          out.push({ kind: 'duplicate', node, link, firstRaw: prevRaw });
        } else {
          firstSeen.set(tid, link.raw);
        }
      }
    }
    return out;
  }

  findRedundancies(): RedundantIssue[] {
    const out: RedundantIssue[] = [];
    const { cy, maxDepth, nodes } = this;

    for (const node of nodes.values()) {
      const blocked = cy.getElementById(node.id);
      const sub = cy.elements().difference(blocked);
      const reachableCache = new Map<string, Set<string>>();

      const getReachable = (id: string): Set<string> => {
        const cached = reachableCache.get(id);
        if (cached) return cached;
        const seen = new Set<string>();
        const root = sub.getElementById(id);
        if (!root.empty()) {
          sub.bfs({
            root,
            directed: true,
            visit: (v, _e, _u, _i, depth) => {
              if (depth <= 0 || depth > maxDepth) return;
              seen.add(v.id());
            },
          });
        }
        reachableCache.set(id, seen);
        return seen;
      };

      const detect = (
        checkLinks: ParsedLink[],
        checkIds: (string | null)[],
        priorLinks: ParsedLink[],
        priorIds: (string | null)[],
      ): void => {
        const allLinks = [...priorLinks, ...checkLinks];
        const allIds = [...priorIds, ...checkIds];
        const offset = priorLinks.length;

        for (let i = 0; i < checkLinks.length; i++) {
          const myId = checkIds[i];
          if (!myId || !nodes.has(myId)) continue;
          const myIndex = offset + i;

          for (let j = 0; j < myIndex; j++) {
            const otherId = allIds[j];
            if (!otherId || otherId === myId || otherId === node.id) continue;

            if (!getReachable(otherId).has(myId)) continue;
            if (getReachable(myId).has(otherId)) continue;

            const fromEl = sub.getElementById(otherId);
            const toEl = sub.getElementById(myId);
            if (fromEl.empty() || toEl.empty()) continue;

            const result = sub.aStar({
              root: fromEl,
              goal: toEl,
              directed: true,
              weight: () => 1,
            });
            if (!result.found) continue;
            const pathNodes = result.path.nodes();
            if (pathNodes.length <= 1 || pathNodes.length - 1 > maxDepth) continue;

            out.push({
              kind: 'redundant',
              node,
              link: checkLinks[i],
              via: allLinks[j],
              path: pathNodes.map((n) => nodes.get(n.id())!),
            });
            break;
          }
        }
      };

      const bodyIds = node.bodyLinks.map((l) => (l.anchor ? anchorId(l.anchor) : null));
      const proofIds = node.proofLinks.map((l) => (l.anchor ? anchorId(l.anchor) : null));
      detect(node.bodyLinks, bodyIds, [], []);
      detect(node.proofLinks, proofIds, node.bodyLinks, bodyIds);
    }

    return out;
  }

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  /**
   * Resolves a wikilink's file field to a vault-absolute path.
   * Falls back to nearest-common-prefix when basenames collide.
   */
  resolveFile(linkFile: string, fromAbs: string): string | null {
    if (!linkFile) return fromAbs;
    const base = basenameNoExt(linkFile);
    const candidates = this.byBasename.get(base);
    if (!candidates?.length) return null;
    if (candidates.length === 1) return candidates[0];

    const wantSuffix = linkFile.endsWith(MARKDOWN_EXT)
      ? linkFile
      : `${linkFile}${MARKDOWN_EXT}`;
    const suffixHits = candidates.filter(
      (p) => p.endsWith('/' + wantSuffix) || p === wantSuffix,
    );
    if (suffixHits.length === 1) return suffixHits[0];

    const fromDir = dirname(fromAbs);
    return [...candidates].sort(
      (a, b) => commonPrefixLen(b, fromDir) - commonPrefixLen(a, fromDir),
    )[0];
  }

  /** Human-readable display name for a parsed link (for reporters and UI). */
  displayName(link: ParsedLink): string {
    if (link.display) return link.display;
    if (link.anchor) {
      const target = this.nodes.get(anchorId(link.anchor));
      if (target?.name) return target.name;
    }
    return link.file || (link.anchor ? `#^${link.anchor}` : '?');
  }

  /** Returns all nodes + edges as Cytoscape element definitions. */
  toElements(): cytoscape.ElementDefinition[] {
    return this.cy.elements().jsons() as cytoscape.ElementDefinition[];
  }
}
