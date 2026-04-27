import * as React from 'react';
import { useMemo, useState } from 'react';
import type { KnowledgeGraph } from '../../models/knowledgeGraph';
import type { Issue, IssueReport } from '../../utils/issues';
import { FileGroup } from './FileGroup';
import { labelForKind } from './issueLabels';

export interface ResultsActions {
  fixDuplicates(): Promise<void>;
  fixRedundant(): Promise<void>;
  fixBroken(): Promise<void>;
}

export interface ResultsViewProps {
  issues: IssueReport;
  graph: KnowledgeGraph;
  actions: ResultsActions;
  onClose: () => void;
}

export const ResultsView = ({
  issues,
  graph,
  actions,
  onClose,
}: ResultsViewProps): React.ReactElement => {
  const [busy, setBusy] = useState<string | null>(null);

  const counts: Record<Issue['kind'], number> = {
    'broken-file': issues.brokenFiles.length,
    'broken-anchor': issues.brokenAnchors.length,
    duplicate: issues.duplicates.length,
    redundant: issues.redundant.length,
  };
  const total = Object.values(counts).reduce((s, n) => s + n, 0);

  const grouped = useMemo<[string, Issue[]][]>(() => {
    const all: Issue[] = [
      ...issues.brokenFiles,
      ...issues.brokenAnchors,
      ...issues.duplicates,
      ...issues.redundant,
    ];
    const map = all.reduce((acc, i) => {
      const arr = acc.get(i.node.absPath) ?? [];
      arr.push(i);
      acc.set(i.node.absPath, arr);
      return acc;
    }, new Map<string, Issue[]>());
    return [...map.entries()].sort();
  }, [issues]);

  const run = async (label: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(label);
    try {
      await fn();
      onClose();
    } catch (err) {
      console.error('[Theorem Constellation] Results action failed', { action: label, error: err });
    } finally {
      setBusy(null);
    }
  };

  return total === 0 ?
    <p>No issues found.</p> :
    (
      <div className="tc-root">
        <ul className="tc-summary">
          {(Object.keys(counts) as Issue['kind'][]).map((k) => (
            <li key={k}>
              {labelForKind(k)}: {counts[k]}
            </li>
          ))}
        </ul>

        <div className="tc-actions">
          <button disabled={busy !== null} onClick={() => run('duplicates', actions.fixDuplicates)}>
            {busy === 'duplicates' ? 'Fixing…' : 'Fix duplicates'}
          </button>
          <button disabled={busy !== null} onClick={() => run('redundant', actions.fixRedundant)}>
            {busy === 'redundant' ? 'Fixing…' : 'Fix redundant'}
          </button>
          <button disabled={busy !== null} onClick={() => run('broken', actions.fixBroken)}>
            {busy === 'broken' ? 'Repointing…' : 'Repoint broken anchors'}
          </button>
        </div>

        <div className="tc-findings">
          {grouped.map(([path, items]) => (
            <FileGroup key={path} path={path} issues={items} graph={graph} />
          ))}
        </div>
      </div>
    );
};
