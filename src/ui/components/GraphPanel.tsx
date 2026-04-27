import { App, TFile } from 'obsidian';
import cytoscape from 'cytoscape';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ObsidianVaultAdapter } from '../../adapters/obsidianVaultAdapter';
import { FixChange, FixOutcome, GraphFixerService } from '../../services/graphFixerService';
import type { IssueReport } from '../../utils/issues';
import { TheoremConstellationSettings } from '../../settings';
import { KnowledgeGraph, DiagnoserConfig } from '../../models/knowledgeGraph';
import { labelForKind } from './issueLabels';
import { basenameNoExt } from '../../utils/helpers';
import type { Issue } from '../../utils/issues';

export interface GraphPanelProps {
  app: App;
  getSettings: () => TheoremConstellationSettings;
}

// ---------------------------------------------------------------------------
// Cytoscape styles
// ---------------------------------------------------------------------------

const buildCyStyles = (): cytoscape.StylesheetStyle[] => {
  const accent = getComputedStyle(document.body)
    .getPropertyValue('--interactive-accent')
    .trim() || '#7c6fcd';
  return [
    {
      selector: 'node',
      style: {
        label: 'data(name)',
        'background-color': accent,
        color: '#ffffff',
        shape: 'round-rectangle',
        'font-size': 15,
        'font-weight': 600,
        'text-wrap': 'wrap',
        'text-max-width': '260px',
        'text-valign': 'center',
        'text-halign': 'center',
        width: 'label',
        height: 'label',
        padding: '28px',
      },
    },
    { selector: 'node[?proof]', style: { 'background-color': '#5a9a6a' } },
    { selector: 'node:selected', style: { 'border-width': 3, 'border-color': '#f9c74f' } },
    {
      selector: 'edge',
      style: {
        width: 1.5,
        'line-color': '#888888',
        'target-arrow-color': '#888888',
        'target-arrow-shape': 'triangle',
        'curve-style': 'bezier',
        opacity: 0.7,
      },
    },
    {
      selector: 'edge:selected',
      style: { 'line-color': '#f9c74f', 'target-arrow-color': '#f9c74f', opacity: 1 },
    },
  ];
};

// ---------------------------------------------------------------------------
// Report sub-components
// ---------------------------------------------------------------------------

const ScanReport = ({
  issues,
  onClose,
}: {
  issues: IssueReport;
  onClose: () => void;
}): React.ReactElement => {
  const all: Issue[] = [
    ...issues.brokenFiles,
    ...issues.brokenAnchors,
    ...issues.duplicates,
    ...issues.redundant,
  ];
  const byFile = all.reduce((acc, i) => {
    const arr = acc.get(i.node.absPath) ?? [];
    arr.push(i);
    acc.set(i.node.absPath, arr);
    return acc;
  }, new Map<string, Issue[]>());

  return (
    <div className="tc-report">
      <div className="tc-report-header">
        <span className="tc-report-title">
          Scan: {all.length} issue{all.length !== 1 ? 's' : ''}
          {all.length > 0 && (
            <> — {issues.brokenFiles.length} broken file,{' '}
            {issues.brokenAnchors.length} broken anchor,{' '}
            {issues.duplicates.length} duplicate,{' '}
            {issues.redundant.length} redundant</>
          )}
        </span>
        <button className="tc-report-close" onClick={onClose}>✕</button>
      </div>
      {all.length === 0 ? (
        <p className="tc-report-empty">No issues found.</p>
      ) : (
        <div className="tc-report-body">
          {[...byFile.entries()].sort().map(([path, items]) => (
            <div key={path} className="tc-report-file">
              <div className="tc-report-filename">{basenameNoExt(path)}</div>
              <ul className="tc-report-list">
                {items.map((i, k) => (
                  <li key={k}>
                    <span className="tc-report-line">L{i.link.line + 1}</span>
                    <span className="tc-report-kind">{labelForKind(i.kind)}</span>
                    <code className="tc-report-raw">{i.link.raw}</code>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const FixReport = ({
  verb,
  outcome,
  onClose,
}: {
  verb: string;
  outcome: FixOutcome;
  onClose: () => void;
}): React.ReactElement => {
  const { summary, changes } = outcome;
  const byFile = changes.reduce((acc, c) => {
    const arr = acc.get(c.filePath) ?? [];
    arr.push(c);
    acc.set(c.filePath, arr);
    return acc;
  }, new Map<string, FixChange[]>());

  return (
    <div className="tc-report">
      <div className="tc-report-header">
        <span className="tc-report-title">
          {verb}: {summary.linksRemoved} link{summary.linksRemoved !== 1 ? 's' : ''} in{' '}
          {summary.filesChanged} file{summary.filesChanged !== 1 ? 's' : ''}
        </span>
        <button className="tc-report-close" onClick={onClose}>✕</button>
      </div>
      {changes.length === 0 ? (
        <p className="tc-report-empty">Nothing to fix.</p>
      ) : (
        <div className="tc-report-body">
          {[...byFile.entries()].sort().map(([path, items]) => (
            <div key={path} className="tc-report-file">
              <div className="tc-report-filename">{basenameNoExt(path)}</div>
              <ul className="tc-report-list">
                {items.map((c, k) => (
                  <li key={k}>
                    <span className="tc-report-line">L{c.line}</span>
                    <span className="tc-report-kind">{labelForKind(c.kind)}</span>
                    <code className="tc-report-raw">{c.oldRaw}</code>
                    <span className="tc-report-arrow">→</span>
                    <code className="tc-report-raw">{c.newRaw}</code>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Report state discriminated union
// ---------------------------------------------------------------------------

type ReportState =
  | { type: 'scan'; issues: IssueReport }
  | { type: 'fix'; verb: string; outcome: FixOutcome };

// ---------------------------------------------------------------------------
// Vault base path helper
// ---------------------------------------------------------------------------

const vaultBasePath = (app: App): string | null => {
  const adapter = app.vault.adapter as { basePath?: string; getBasePath?: () => string };
  if (typeof adapter.getBasePath === 'function') return adapter.getBasePath();
  if (typeof adapter.basePath === 'string') return adapter.basePath;
  return null;
};

// ---------------------------------------------------------------------------
// GraphPanel
// ---------------------------------------------------------------------------

export const GraphPanel = ({ app, getSettings }: GraphPanelProps): React.ReactElement => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);
  const renderSeqRef = useRef(0);
  const lastGraphRef = useRef<KnowledgeGraph | null>(null);

  const [info, setInfo] = useState('Loading...');
  const [isLoading, setIsLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [commandLoading, setCommandLoading] = useState<string | null>(null);
  const [report, setReport] = useState<ReportState | null>(null);

  useEffect(() => {
    const dismiss = () => setContextMenu(null);
    document.addEventListener('click', dismiss);
    return () => document.removeEventListener('click', dismiss);
  }, []);

  const navigateTo = useCallback(
    async (absPath: string, anchor: string): Promise<void> => {
      const basePath = vaultBasePath(app);
      const relPath = basePath ? absPath.slice(basePath.length + 1) : absPath;
      const file = app.vault.getAbstractFileByPath(relPath);
      if (!(file instanceof TFile)) return;
      const leaf = app.workspace.getMostRecentLeaf() ?? app.workspace.getLeaf('tab');
      await leaf.openFile(file, { eState: { subpath: `#^${anchor}` } });
    },
    [app],
  );

  const renderGraph = useCallback(async (): Promise<void> => {
    const container = containerRef.current;
    if (!container) return;
    const seq = ++renderSeqRef.current;
    setInfo('Scanning...');
    setIsLoading(true);
    cyRef.current?.destroy();
    cyRef.current = null;

    try {
      const adapter = new ObsidianVaultAdapter(app);
      const graph = await KnowledgeGraph.build(adapter, getSettings().maxDepth);

      if (seq !== renderSeqRef.current) return;

      lastGraphRef.current = graph;
      const elements = graph.toElements();
      const nodeCount = graph.nodes.size;
      const edgeCount = graph.edges.length;

      const cy = cytoscape({
        container,
        elements,
        style: buildCyStyles(),
        layout: {
          name: 'cose',
          animate: true,
          animationDuration: 600,
          nodeRepulsion: 2000000,
          idealEdgeLength: 240,
          gravity: 80,
          numIter: 1000,
          fit: true,
          padding: 80,
        } as cytoscape.LayoutOptions,
      });

      cy.on('tap', 'node', (evt) => {
        const data = evt.target.data() as { abs: string; anchor: string };
        void navigateTo(data.abs, data.anchor);
      });

      if (seq !== renderSeqRef.current) { cy.destroy(); return; }

      cyRef.current = cy;
      setInfo(`${nodeCount} nodes · ${edgeCount} edges`);
    } catch (err) {
      if (seq === renderSeqRef.current) {
        console.error('[Theorem Constellation] Graph render failed', { error: err });
        setInfo(`Error: ${(err as Error).message}`);
      }
    } finally {
      if (seq === renderSeqRef.current) setIsLoading(false);
    }
  }, [app, getSettings, navigateTo]);

  useEffect(() => {
    void renderGraph();
    return () => {
      renderSeqRef.current++;
      cyRef.current?.destroy();
      cyRef.current = null;
      lastGraphRef.current = null;
    };
  }, [renderGraph, refreshKey]);

  // ---------------------------------------------------------------------------
  // Command runners
  // ---------------------------------------------------------------------------

  const getOrBuildGraph = async (): Promise<KnowledgeGraph> => {
    if (lastGraphRef.current) return lastGraphRef.current;
    const adapter = new ObsidianVaultAdapter(app);
    const graph = await KnowledgeGraph.build(adapter, getSettings().maxDepth);
    lastGraphRef.current = graph;
    return graph;
  };

  const diagConfig = (): DiagnoserConfig => {
    const s = getSettings();
    return {
      brokenLinks: s.enableBrokenLinks,
      duplicate: s.enableDuplicate,
      redundant: s.enableRedundant,
    };
  };

  const runCommand = async (label: string, fn: () => Promise<void>): Promise<void> => {
    setContextMenu(null);
    setCommandLoading(label);
    try {
      await fn();
    } catch (err) {
      console.error('[Theorem Constellation] Command failed', { label, error: err });
      setInfo(`Error: ${(err as Error).message}`);
    } finally {
      setCommandLoading(null);
    }
  };

  const handleScan = () =>
    runCommand('Scanning', async () => {
      const graph = await getOrBuildGraph();
      const issues = graph.diagnose(diagConfig());
      setReport({ type: 'scan', issues });
    });

  const handleFix = (
    verb: string,
    label: string,
    pick: (graph: KnowledgeGraph) => Promise<FixOutcome>,
  ) =>
    runCommand(label, async () => {
      const graph = await getOrBuildGraph();
      const outcome = await pick(graph);
      lastGraphRef.current = null;
      setReport({ type: 'fix', verb, outcome });
      setRefreshKey((k) => k + 1);
    });

  const fixer = () => new GraphFixerService(new ObsidianVaultAdapter(app));
  const busy = isLoading || commandLoading !== null;

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="tc-graph-view">
      <div className="tc-toolbar">
        <span className="tc-info">{commandLoading ?? info}</span>
        <button disabled={busy} onClick={() => setRefreshKey((k) => k + 1)}>Refresh</button>
      </div>

      <div
        className="tc-graph-container"
        ref={containerRef}
        onContextMenu={(e) => { e.preventDefault(); setContextMenu({ x: e.clientX, y: e.clientY }); }}
      />

      {contextMenu && (
        <ul
          className="tc-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {[
            { label: 'Scan vault', action: handleScan },
            {
              label: 'Fix duplicates',
              action: () => handleFix('Fixed duplicates', 'Fixing duplicates', (graph) => {
                const issues = graph.diagnose({ brokenLinks: false, duplicate: true, redundant: false });
                return fixer().fixDuplicates(issues.duplicates, graph);
              }),
            },
            {
              label: 'Fix redundant',
              action: () => handleFix('Fixed redundant', 'Fixing redundant', (graph) => {
                const issues = graph.diagnose({ brokenLinks: false, duplicate: false, redundant: true });
                return fixer().fixRedundant(issues.redundant, graph);
              }),
            },
            {
              label: 'Repoint broken anchors',
              action: () => handleFix('Repointed anchors', 'Repointing anchors', (graph) => {
                const issues = graph.diagnose({ brokenLinks: true, duplicate: false, redundant: false });
                return fixer().repointBrokenAnchors(issues.brokenAnchors, graph);
              }),
            },
          ].map(({ label, action }) => (
            <li key={label}>
              <button disabled={busy} onClick={() => void action()}>{label}</button>
            </li>
          ))}
        </ul>
      )}

      {report && (
        report.type === 'scan'
          ? <ScanReport issues={report.issues} onClose={() => setReport(null)} />
          : <FixReport verb={report.verb} outcome={report.outcome} onClose={() => setReport(null)} />
      )}
    </div>
  );
};
