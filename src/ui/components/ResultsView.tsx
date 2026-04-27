import * as React from 'react';
import { useMemo, useState } from 'react';
import { VaultIndex } from '../../models/vaultIndex';
import { Finding, FindingKind } from '../../utils/types';
import { FileGroup } from './FileGroup';
import { KIND_LABEL } from './findingLabels';

export interface ResultsActions {
  fixDuplicates(): Promise<void>;
  fixRedundant(): Promise<void>;
  fixBroken(): Promise<void>;
}

export interface ResultsViewProps {
  findings: readonly Finding[];
  index: VaultIndex;
  actions: ResultsActions;
  onClose: () => void;
}

export const ResultsView = ({
  findings,
  index,
  actions,
  onClose,
}: ResultsViewProps): React.ReactElement => {
  const [busy, setBusy] = useState<string | null>(null);

  const counts = useMemo<Record<FindingKind, number>>(() => {
    const c: Record<FindingKind, number> = {
      'broken-file': 0,
      'broken-anchor': 0,
      duplicate: 0,
      redundant: 0,
    };
    for (const f of findings) c[f.kind]++;
    return c;
  }, [findings]);

  const grouped = useMemo<[string, Finding[]][]>(() => {
    const map = new Map<string, Finding[]>();
    for (const f of findings) {
      const arr = map.get(f.file.absPath) ?? [];
      arr.push(f);
      map.set(f.file.absPath, arr);
    }
    return [...map.entries()].sort();
  }, [findings]);

  const run = async (label: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(label);
    try {
      await fn();
      onClose();
    } finally {
      setBusy(null);
    }
  };

  return findings.length === 0 ?
    <p>No issues found.</p> :
    (
      <div className="tc-root">
        <ul className="tc-summary">
          {(Object.keys(counts) as FindingKind[]).map((k) => (
            <li key={k}>
              {KIND_LABEL[k]}: {counts[k]}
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
            <FileGroup key={path} path={path} findings={items} index={index} />
          ))}
        </div>
      </div>
    );
};
