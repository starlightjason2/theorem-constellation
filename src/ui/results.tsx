import { App, Modal } from 'obsidian';
import * as React from 'react';
import { useMemo, useState } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Finding, FindingKind } from '../types';
import { Naming } from '../services/reporting';

const KIND_LABEL: Record<FindingKind, string> = {
  'broken-file': 'Broken file',
  'broken-anchor': 'Broken anchor',
  duplicate: 'Duplicate',
  redundant: 'Redundant',
};

export interface ResultsActions {
  fixDuplicates(): Promise<void>;
  fixRedundant(): Promise<void>;
  fixBroken(): Promise<void>;
}

// ---------------------------------------------------------------------------
// React view
// ---------------------------------------------------------------------------

interface ResultsViewProps {
  findings: readonly Finding[];
  naming: Naming;
  actions: ResultsActions;
  onClose: () => void;
}

function ResultsView({
  findings,
  naming,
  actions,
  onClose,
}: ResultsViewProps): React.ReactElement {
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

  if (findings.length === 0) return <p>No issues found.</p>;

  return (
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
          <FileGroup key={path} path={path} findings={items} naming={naming} />
        ))}
      </div>
    </div>
  );
}

interface FileGroupProps {
  path: string;
  findings: Finding[];
  naming: Naming;
}

function FileGroup({ path, findings, naming }: FileGroupProps): React.ReactElement {
  return (
    <div className="tc-file">
      <strong>{path}</strong>
      <ul>
        {findings.map((f, i) => (
          <li key={i}>
            <span className="tc-line">L{f.link.line + 1}</span>{' '}
            <span className="tc-kind">{KIND_LABEL[f.kind]}</span>{' '}
            <code>{f.link.raw}</code>{' '}
            <span className="tc-name">"{naming.linkName(f.link, f.file.absPath)}"</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Obsidian modal wrapper
// ---------------------------------------------------------------------------

/**
 * Thin Obsidian Modal that mounts a React tree and tears it down on close.
 * All presentation lives in ResultsView; this class only owns React lifecycle
 * so the rest of the plugin can stay React-free.
 */
export class ResultsModal extends Modal {
  private root: Root | null = null;

  constructor(
    app: App,
    private readonly findings: readonly Finding[],
    private readonly naming: Naming,
    private readonly actions: ResultsActions,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText('Theorem Constellation');
    this.root = createRoot(this.contentEl);
    this.root.render(
      <ResultsView
        findings={this.findings}
        naming={this.naming}
        actions={this.actions}
        onClose={() => this.close()}
      />,
    );
  }

  onClose(): void {
    this.root?.unmount();
    this.root = null;
    this.contentEl.empty();
  }
}
