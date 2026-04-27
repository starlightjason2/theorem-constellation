import { basenameNoExt } from '../utils/helpers';
import type { BrokenAnchorIssue, DuplicateIssue, RedundantIssue } from '../utils/issues';
import type { VaultIO } from '../utils/types';
import { anchorId } from '../models/calloutNode';
import type { CalloutNode } from '../models/calloutNode';
import type { KnowledgeGraph } from '../models/knowledgeGraph';

export interface FixSummary {
  filesChanged: number;
  linksRemoved: number;
}

export interface FixChange {
  filePath: string;
  line: number;
  kind: 'duplicate' | 'redundant' | 'broken-anchor';
  oldRaw: string;
  newRaw: string;
}

export interface FixOutcome {
  summary: FixSummary;
  changes: FixChange[];
}

export class GraphFixerService {
  constructor(private readonly io: VaultIO) { }

  async fixDuplicates(
    issues: readonly DuplicateIssue[],
    graph: KnowledgeGraph,
  ): Promise<FixOutcome> {
    return this.applyEdits(issues, graph);
  }

  async fixRedundant(
    issues: readonly RedundantIssue[],
    graph: KnowledgeGraph,
  ): Promise<FixOutcome> {
    return this.applyEdits(issues, graph);
  }

  async repointBrokenAnchors(
    issues: readonly BrokenAnchorIssue[],
    graph: KnowledgeGraph,
  ): Promise<FixOutcome> {
    const editsByFile = new Map<
      string,
      { oldRaw: string; newRaw: string; line: number }[]
    >();

    for (const issue of issues) {
      if (!issue.link.anchor) continue;
      const targetNode = graph.nodes.get(anchorId(issue.link.anchor));
      if (!targetNode) continue;
      const newBase = basenameNoExt(targetNode.absPath);
      const display = issue.link.display ? `|${issue.link.display}` : '';
      const newRaw = `[[${newBase}#^${issue.link.anchor}${display}]]`;
      if (newRaw === issue.link.raw) continue;
      const list = editsByFile.get(issue.node.absPath) ?? [];
      list.push({ oldRaw: issue.link.raw, newRaw, line: issue.link.line });
      editsByFile.set(issue.node.absPath, list);
    }

    let filesChanged = 0;
    let linksRemoved = 0;
    const changes: FixChange[] = [];

    for (const [path, edits] of editsByFile) {
      let text = await this.io.read(path);
      let applied = 0;
      for (const { oldRaw, newRaw, line } of edits) {
        const idx = text.indexOf(oldRaw);
        if (idx < 0) continue;
        text = text.slice(0, idx) + newRaw + text.slice(idx + oldRaw.length);
        applied++;
        changes.push({ filePath: path, line: line + 1, kind: 'broken-anchor', oldRaw, newRaw });
        console.info('[Theorem Constellation] Applied broken-anchor repoint', {
          file: path, line: line + 1, oldRaw, newRaw,
        });
      }
      if (applied > 0) {
        await this.io.write(path, text);
        filesChanged++;
        linksRemoved += applied;
      }
    }
    return { summary: { filesChanged, linksRemoved }, changes };
  }

  /**
   * Shared engine for duplicate + redundant fixes. Groups edits by file then
   * by node, computes each replacement (display text → callout title fallback),
   * splices the rewritten node text back into the file, and writes.
   */
  private async applyEdits(
    issues: readonly (DuplicateIssue | RedundantIssue)[],
    graph: KnowledgeGraph,
  ): Promise<FixOutcome> {
    type Edit = { issue: DuplicateIssue | RedundantIssue; replacement: string };
    const byFile = new Map<string, Map<CalloutNode, Edit[]>>();

    for (const issue of issues) {
      let replacement: string;
      if (issue.link.display) {
        replacement = issue.link.display;
      } else {
        if (!issue.link.anchor) {
          throw new Error(
            `Cannot resolve replacement for anchorless link: ${issue.link.raw} in ${issue.node.absPath}`,
          );
        }
        const target = graph.nodes.get(anchorId(issue.link.anchor));
        if (!target) {
          throw new Error(
            `Could not resolve callout title for link replacement: ${issue.link.raw} in ${issue.node.absPath}`,
          );
        }
        if (!target.name?.trim()) {
          throw new Error(
            `Resolved callout has no title for replacement: ${issue.link.raw} in ${issue.node.absPath}`,
          );
        }
        replacement = target.name;
      }
      const fileEdits = byFile.get(issue.node.absPath) ?? new Map<CalloutNode, Edit[]>();
      const nodeEdits = fileEdits.get(issue.node) ?? [];
      nodeEdits.push({ issue, replacement });
      fileEdits.set(issue.node, nodeEdits);
      byFile.set(issue.node.absPath, fileEdits);
    }

    let filesChanged = 0;
    let linksRemoved = 0;
    const changes: FixChange[] = [];

    for (const [path, fileEdits] of byFile) {
      let text = await this.io.read(path);
      let dirty = false;
      // Track the current (post-edit) text per node so chained edits splice correctly.
      const nodeText = new Map<CalloutNode, string>();

      for (const [node, edits] of fileEdits) {
        const before = nodeText.get(node) ?? node.text;
        if (before.includes('$$')) {
          // Display-math contexts are too easy to corrupt by naive string
          // replacement; skip and let the user fix manually.
          console.warn('[Theorem Constellation] Skipping auto-fix in display-math context', {
            file: path, anchor: node.anchor, startLine: node.startLine + 1,
          });
          continue;
        }
        let after = before;
        let linksRemovedInNode = 0;
        for (const { issue, replacement } of edits) {
          if (replacement === issue.link.raw) continue;
          const idx = after.indexOf(issue.link.raw);
          if (idx < 0) continue;
          after = after.slice(0, idx) + replacement + after.slice(idx + issue.link.raw.length);
          linksRemovedInNode++;
          changes.push({
            filePath: path,
            line: issue.link.line + 1,
            kind: issue.kind,
            oldRaw: issue.link.raw,
            newRaw: replacement,
          });
          console.info('[Theorem Constellation] Applied fix replacement', {
            file: path, line: issue.link.line + 1, kind: issue.kind,
            oldRaw: issue.link.raw, replacement,
          });
        }
        if (after === before) continue;

        // Splice the rewritten node text back into the file. Walk newlines up
        // to node.startLine to anchor the search, then fall back on an
        // unanchored indexOf if the text drifted.
        let expectedStart = 0;
        if (node.startLine > 0) {
          let cursor = 0;
          let line = 0;
          while (line < node.startLine) {
            const nl = text.indexOf('\n', cursor);
            if (nl < 0) { cursor = text.length; break; }
            cursor = nl + 1;
            line++;
          }
          expectedStart = cursor;
        }
        let at = text.indexOf(before, expectedStart);
        if (at < 0 && expectedStart > 0) at = text.lastIndexOf(before, expectedStart);
        if (at < 0) at = text.indexOf(before);
        if (at < 0) {
          console.warn('[Theorem Constellation] Context splice failed; skipping fix', {
            file: path, anchor: node.anchor, startLine: node.startLine + 1,
          });
          continue;
        }
        text = text.slice(0, at) + after + text.slice(at + before.length);
        nodeText.set(node, after);
        linksRemoved += linksRemovedInNode;
        dirty = true;
      }

      if (dirty) {
        await this.io.write(path, text);
        filesChanged++;
      }
    }

    return { summary: { filesChanged, linksRemoved }, changes };
  }
}
