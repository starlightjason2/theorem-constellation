import { chainNames } from '../utils/helpers';
import type { Issue, IssueReport } from '../utils/issues';
import type { KnowledgeGraph } from '../models/knowledgeGraph';

export interface ReportOptions {
  brief?: boolean;
}

/**
 * Renders an IssueReport as plain text grouped by file → callout → issue.
 * Pure over its inputs; the caller decides where the string goes.
 * Currently has no consumer in the plugin — kept for potential CLI use.
 */
export class ReporterService {
  constructor(private readonly graph: KnowledgeGraph) { }

  format = (report: IssueReport, opts: ReportOptions = {}): string => {
    const all: Issue[] = [
      ...report.brokenFiles,
      ...report.brokenAnchors,
      ...report.duplicates,
      ...report.redundant,
    ];
    if (all.length === 0) return 'No issues found.\n';

    const byFile = all.reduce((acc, i) => {
      const arr = acc.get(i.node.absPath) ?? [];
      arr.push(i);
      acc.set(i.node.absPath, arr);
      return acc;
    }, new Map<string, Issue[]>());

    const lines: string[] = [];
    [...byFile.entries()].sort().forEach(([path, items]) => {
      lines.push('', '='.repeat(40), `FILE: ${path}`, '='.repeat(40));
      const byNode = items.reduce((acc, i) => {
        const arr = acc.get(i.node) ?? [];
        arr.push(i);
        acc.set(i.node, arr);
        return acc;
      }, new Map(items.map((i) => [i.node, [] as Issue[]])));

      byNode.forEach((arr, node) => {
        const anchor = `^${node.anchor}`;
        lines.push('', `  CALLOUT: ${node.name}  [${node.anchor}]  ${anchor}  L${node.startLine + 1}`);
        arr.forEach((i) => lines.push(...this.formatOne(i, opts)));
      });
    });
    lines.push('', `${all.length} finding(s).`);
    return lines.join('\n') + '\n';
  };

  private readonly formatOne = (issue: Issue, opts: ReportOptions): string[] => {
    if (opts.brief) {
      return [`    L${issue.link.line + 1}  ${issue.kind.toUpperCase().padEnd(13)} ${issue.link.raw}`];
    }
    switch (issue.kind) {
      case 'broken-file':
        return [
          `    [BROKEN-FILE]    L${issue.link.line + 1}  ${issue.link.raw}`,
          `        target file does not exist anywhere in the vault`,
        ];
      case 'broken-anchor':
        return [
          `    [BROKEN-ANCHOR]  L${issue.link.line + 1}  ${issue.link.raw}`,
          `        anchor "^${issue.link.anchor}" not found in target file`,
        ];
      case 'duplicate':
        return [
          `    [DUPLICATE]      L${issue.link.line + 1}  "${this.graph.displayName(issue.link)}"`,
          `        link:           ${issue.link.raw}`,
          `        already linked: ${issue.firstRaw}`,
        ];
      case 'redundant': {
        const hops = Math.max(0, issue.path.length - 1);
        return [
          `    [REDUNDANT]      L${issue.link.line + 1}  "${this.graph.displayName(issue.link)}"`,
          `        link:           ${issue.link.raw}`,
          `        implied by:     ${issue.via.raw}  ("${this.graph.displayName(issue.via)}")`,
          `        chain (${hops} hop${hops === 1 ? '' : 's'}):  ${chainNames(issue.path)}`,
        ];
      }
    }
  };
}
