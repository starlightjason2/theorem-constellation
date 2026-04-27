import { App, TFile } from 'obsidian';
import cytoscape from 'cytoscape';
import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import { ObsidianVaultAdapter } from '../../adapters/obsidianVaultAdapter';
import { ScannerService } from '../../services/scannerService';

export interface GraphPanelProps {
  app: App;
  getMaxDepth: () => number;
}

const buildStyles = (): cytoscape.StylesheetStyle[] => {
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
        'font-size': 11,
        'text-wrap': 'wrap',
        'text-max-width': '80px',
        'text-valign': 'center',
        'text-halign': 'center',
        width: 40,
        height: 40,
      },
    },
    {
      selector: 'node[?proof]',
      style: {
        'background-color': '#5a9a6a',
      },
    },
    {
      selector: 'node:selected',
      style: {
        'border-width': 3,
        'border-color': '#f9c74f',
      },
    },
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
      style: {
        'line-color': '#f9c74f',
        'target-arrow-color': '#f9c74f',
        opacity: 1,
      },
    },
  ];
};

const vaultBasePath = (app: App): string | null => {
  const adapter = app.vault.adapter as {
    basePath?: string;
    getBasePath?: () => string;
  };
  if (typeof adapter.getBasePath === 'function') return adapter.getBasePath();
  if (typeof adapter.basePath === 'string') return adapter.basePath;
  return null;
};

export const GraphPanel = ({ app, getMaxDepth }: GraphPanelProps): React.ReactElement => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);
  const renderSeqRef = useRef(0);
  const [info, setInfo] = useState('Loading...');
  const [isLoading, setIsLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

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
      const { graph } = await new ScannerService(adapter, {
        maxDepth: getMaxDepth(),
        rules: [],
      }).scan();

      if (seq !== renderSeqRef.current) return;

      const elements = graph.cy.elements().jsons() as cytoscape.ElementDefinition[];
      const nodeCount = graph.cy.nodes().length;
      const edgeCount = graph.cy.edges().length;

      const cy = cytoscape({
        container,
        elements,
        style: buildStyles(),
        layout: {
          name: 'cose',
          animate: true,
          animationDuration: 600,
          nodeRepulsion: 400000,
          idealEdgeLength: 80,
          gravity: 80,
          numIter: 1000,
          fit: true,
          padding: 24,
        } as cytoscape.LayoutOptions,
      });

      cy.on('tap', 'node', (evt) => {
        const data = evt.target.data() as { abs: string; anchor: string };
        void navigateTo(data.abs, data.anchor);
      });

      if (seq !== renderSeqRef.current) {
        cy.destroy();
        return;
      }

      cyRef.current = cy;
      setInfo(`${nodeCount} nodes · ${edgeCount} edges`);
    } catch (err) {
      if (seq === renderSeqRef.current) {
        setInfo(`Error: ${(err as Error).message}`);
      }
    } finally {
      if (seq === renderSeqRef.current) setIsLoading(false);
    }
  }, [app, getMaxDepth, navigateTo]);

  useEffect(() => {
    void renderGraph();
    return () => {
      renderSeqRef.current++;
      cyRef.current?.destroy();
      cyRef.current = null;
    };
  }, [renderGraph, refreshKey]);

  return createElement(
    'div',
    { className: 'tc-graph-view' },
    createElement(
      'div',
      { className: 'tc-toolbar' },
      createElement('span', { className: 'tc-info' }, info),
      createElement(
        'button',
        { disabled: isLoading, onClick: () => setRefreshKey((k) => k + 1) },
        'Refresh',
      ),
    ),
    createElement('div', { className: 'tc-graph-container', ref: containerRef }),
  );
};
