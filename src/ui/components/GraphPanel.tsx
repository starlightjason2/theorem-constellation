import { App, TFile } from 'obsidian';
import cytoscape from 'cytoscape';
// @ts-expect-error — no upstream types for this extension
import cytoscapeDomNode from 'cytoscape-dom-node';
import * as React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot, Root } from 'react-dom/client';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
// SVG mode renders math as inline SVG at parse time — no global MathJax
// runtime needed in the page, no extra CSS to import.
import rehypeMathjax from 'rehype-mathjax/svg';
import { ObsidianVaultAdapter } from '../../adapters/obsidianVaultAdapter';
import { CalloutNode } from '../../models/calloutNode';
import { KnowledgeGraph } from '../../models/knowledgeGraph';
import { readFrontmatter, vaultBasePath } from '../utils/helpers';
import { applyNodeColors, buildCytoscapeStyles, cssNum } from '../utils/styling';

// Register the DOM-node extension once at module load. The extension lets
// each cy node use a real DOM element (with `data.dom = element`) as its
// visual — sized/positioned/scaled by cytoscape but rendered by us.
cytoscape.use(cytoscapeDomNode);

// remark/rehype plugin arrays declared at module scope so React doesn't
// rebuild new array identities on every render (avoids ReactMarkdown
// re-parsing math when nothing actually changed).
const REMARK_PLUGINS = [remarkMath];
const REHYPE_PLUGINS = [rehypeMathjax];

/**
 * One callout's card body. Collapsed by default — clicking the header
 * toggles the markdown body. Header gets `pointer-events: auto` (via CSS)
 * so the click registers; everything else inherits the parent card's
 * `pointer-events: none` so cy still receives pans/zooms underneath.
 *
 * Stripping rationale: react-markdown sees `> [!def] Title\n> body` as a
 * blockquote with literal `[!def]` text. We pull the type/title line out
 * (it becomes the header) and remove `> ` from the rest so the body
 * renders as plain markdown.
 */
const MarkdownCard = ({ node }: { node: CalloutNode }): React.ReactElement => {
  const [open, setOpen] = useState(false);
  const body = node.text
    .replace(/^>\s*\[!\w+\][^\n]*\n?/m, '')
    .replace(/^>\s?/gm, '');
  return (
    <>
      <button
        type="button"
        className="tc-md-node-header"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="tc-md-node-chevron">{open ? '▾' : '▸'}</span>
        {node.name || node.anchor}
      </button>
      {open && (
        <div className="tc-md-node-body">
          <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS}>
            {body}
          </ReactMarkdown>
        </div>
      )}
    </>
  );
};

// ===========================================================================
// GraphPanel
// ===========================================================================

export interface GraphPanelProps {
  app: App;
}

/**
 * The full Constellation view: a minimal status strip plus the cytoscape
 * canvas. Owns the graph build lifecycle and the cytoscape instance.
 */
export const GraphPanel = ({ app }: GraphPanelProps): React.ReactElement => {
  // ---- Refs ---------------------------------------------------------------
  // Root element of the view — the host for CSS custom properties.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Live cytoscape instance; destroyed and recreated on each (re)render.
  const cyRef = useRef<cytoscape.Core | null>(null);
  // Monotonic build token: stale async builds detect they've been superseded.
  const buildSeqRef = useRef(0);

  // ---- State --------------------------------------------------------------
  const [graph, setGraph] = useState<KnowledgeGraph | null>(null);
  const [info, setInfo] = useState('Loading…');
  const [refreshKey, setRefreshKey] = useState(0);
  // Frontmatter property used to color nodes (null = default coloring).
  const [colorBy, setColorBy] = useState<string | null>(null);
  // Distinct frontmatter keys discovered across all source files.
  const [propertyKeys, setPropertyKeys] = useState<string[]>([]);

  // ---- Tap → open file at anchor ------------------------------------------
  const handleNodeTap = useCallback(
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


  /**
   * Walk every node's source file and collect valid frontmatter keys
   */
  const discoverFrontmatterKeys = (graph: KnowledgeGraph, app: App): string[] => {
    const keysWithValues = new Set<string>();
    for (const node of graph.nodes.values()) {
      const fm = readFrontmatter(app, node.filePath);
      if (!fm) continue;
      for (const [key, value] of Object.entries(fm)) {
        if (key.startsWith('position')) continue; // Obsidian internal
        if (!value) continue;
        keysWithValues.add(key);
      }
    }
    return [...keysWithValues].sort();
  };



  // ---- Graph (re)build effect ---------------------------------------------
  useEffect(() => {
    const seq = ++buildSeqRef.current;
    setInfo('Scanning…');

    KnowledgeGraph.build(new ObsidianVaultAdapter(app))
      .then((kg) => {
        if (seq !== buildSeqRef.current) return; // superseded
        setGraph(kg);
        setPropertyKeys(discoverFrontmatterKeys(kg, app));
        setInfo(`${kg.nodes.size} nodes · ${kg.edges.length} edges`);
      })
      .catch((err: unknown) => {
        if (seq !== buildSeqRef.current) return;
        console.error('[Theorem Constellation] Graph build failed', { error: err });
        setInfo(`Error: ${(err as Error).message}`);
      });
  }, [app, refreshKey]);


  /**
   * COSE force-directed layout config, also driven by CSS variables so a theme
   * could tweak spacing without touching any JS.
   */
  const buildCytoscapeLayout = (host: Element | null): cytoscape.LayoutOptions => ({
    name: 'cose',
    animate: true,
    animationDuration: cssNum(host, '--tc-layout-animation-duration', 800),
    nodeRepulsion: cssNum(host, '--tc-layout-node-repulsion', 45000000),
    idealEdgeLength: cssNum(host, '--tc-layout-ideal-edge-length', 380),
    gravity: cssNum(host, '--tc-layout-gravity', 50),
    numIter: cssNum(host, '--tc-layout-iterations', 1500),
    edgeElasticity: cssNum(host, '--tc-layout-edge-elasticity', 120),
    nodeOverlap: cssNum(host, '--tc-layout-node-overlap', 30),
    fit: true,
    padding: cssNum(host, '--tc-layout-padding', 100),
  } as cytoscape.LayoutOptions);


  // ---- Cytoscape render effect --------------------------------------------
  // Builds the cy instance, mounts a React subtree (react-markdown) into a
  // <div> per callout, and hands those divs to `cytoscape-dom-node` as the
  // node visuals. The extension positions/scales each div with the graph
  // and reads its bounding box back into the layout — so a long callout
  // gets a bigger node, no overlap surprises.
  useEffect(() => {
    const container = containerRef.current;
    const host = rootRef.current;
    if (!container || !graph) return;

    cyRef.current?.destroy();

    // Build a DOM element per node up front, with React+markdown mounted.
    // Tracked so we can unmount the React roots on cleanup.
    const reactRoots: Root[] = [];
    const elements: cytoscape.ElementDefinition[] = [
      ...[...graph.nodes.values()].map((node) => {
        const div = document.createElement('div');
        div.className = 'tc-md-node';
        const root = createRoot(div);
        root.render(<MarkdownCard node={node} />);
        reactRoots.push(root);
        return {
          group: 'nodes' as const,
          data: { ...node.toCyData(), dom: div },
        };
      }),
      ...graph.edges.map((e) => e.toCyElement()),
    ];

    const cy = cytoscape({
      container,
      elements,
      style: buildCytoscapeStyles(host),
      layout: buildCytoscapeLayout(host),
      wheelSensitivity: cssNum(host, '--tc-wheel-sensitivity', 0.25),
      minZoom: cssNum(host, '--tc-min-zoom', 0.1),
      maxZoom: cssNum(host, '--tc-max-zoom', 3),
    });
    // Activate the extension after construction.
    (cy as unknown as { domNode: () => void }).domNode();

    cy.on('tap', 'node', (evt) => {
      const data = evt.target.data() as { abs: string; anchor: string };
      void handleNodeTap(data.abs, data.anchor);
    });
    cyRef.current = cy;

    return () => {
      cy.destroy();
      // Unmount React roots after cy.destroy() so any DOM removal it does
      // doesn't race with React's own unmount cleanup.
      reactRoots.forEach((r) => r.unmount());
      if (cyRef.current === cy) cyRef.current = null;
    };
  }, [graph, handleNodeTap]);

  // ---- Color update effect ------------------------------------------------
  // Runs after the cy effect (declaration order) so cyRef is guaranteed live
  // when `graph` changes. Also re-fires on `colorBy` selection change.
  useEffect(() => {
    if (cyRef.current) applyNodeColors(cyRef.current, app, colorBy);
  }, [graph, colorBy, app]);



  // ===========================================================================
  // Render
  // ===========================================================================

  return (
    <div className="tc-graph-view" ref={rootRef}>
      <div className="tc-toolbar">
        <span className="tc-info">{info}</span>
        {/* Color by frontmatter property — empty option clears coloring. */}
        <select
          className="tc-color-by"
          value={colorBy ?? ''}
          disabled={graph === null || propertyKeys.length === 0}
          onChange={(e) => setColorBy(e.target.value || null)}
          aria-label="Color nodes by frontmatter property"
        >
          <option value="">Color: none</option>
          {propertyKeys.map((key) => (
            <option key={key} value={key}>{key}</option>
          ))}
        </select>
        <button
          className="tc-refresh"
          disabled={graph === null}
          onClick={() => setRefreshKey((k) => k + 1)}
          aria-label="Refresh graph"
        >
          ↻
        </button>
      </div>

      <div className="tc-graph-container" ref={containerRef} />
    </div>
  );
};
