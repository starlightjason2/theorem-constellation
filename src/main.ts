import { Notice, Plugin, WorkspaceLeaf } from 'obsidian';
import { ObsidianVaultAdapter } from './adapters/obsidianVaultAdapter';
import { KnowledgeGraph } from './models/knowledgeGraph';
import { GraphView, VIEW_TYPE_GRAPH } from './ui/graphView';

/**
 * Theorem Constellation plugin entry point.
 *
 * The plugin is intentionally minimal: it registers a single view, one way
 * to open it, and two commands for redundancy detection. All UI lives in
 * `GraphPanel`; redundancy results are logged to the dev console with a
 * summary `Notice` shown to the user.
 */
export default class TheoremConstellationPlugin extends Plugin {
  /**
   * Cached graph snapshot, built once at plugin load and reused by every
   * command. Stays in memory whether or not the graph view is rendered, so
   * commands fire instantly instead of paying a vault re-parse on every run.
   */
  graph: KnowledgeGraph | null = null;

  async onload(): Promise<void> {
    this.registerView(VIEW_TYPE_GRAPH, (leaf: WorkspaceLeaf) => new GraphView(leaf, this));

    this.addRibbonIcon('network', 'Theorem Constellation: open graph view', () => {
      void this.activateGraphView();
    });

    this.addCommand({
      id: 'open-graph-view',
      name: 'Open graph view',
      callback: () => void this.activateGraphView(),
    });

    this.addCommand({
      id: 'find-redundancies-vault',
      name: 'Find redundant links (entire vault)',
      callback: () => void this.runRedundancyCheck(),
    });

    this.addCommand({
      id: 'find-redundancies-file',
      name: 'Find redundant links (current file)',
      // `checkCallback` lets the command vanish from the palette when no file
      // is open, instead of presenting an option that can't actually fire.
      checkCallback: (checking: boolean) => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        if (!checking) void this.runRedundancyCheck(file.path);
        return true;
      },
    });

    // Preload the graph in the background once Obsidian's workspace + metadata
    // cache are ready. Doesn't block onload — commands that fire before the
    // preload finishes will fall through to `getGraph()`'s on-demand build.
    this.app.workspace.onLayoutReady(() => {
      void this.preloadGraph();
    });
  }

  /**
   * Build the KnowledgeGraph and cache it on `this.graph`. Logs success
   * (with node/edge counts) or failure; never throws — preload errors are
   * surfaced lazily when a command first asks for the graph.
   */
  private async preloadGraph(): Promise<void> {
    try {
      this.graph = await KnowledgeGraph.build(new ObsidianVaultAdapter(this.app));
      console.info(
        `[Theorem Constellation] Preloaded graph: ${this.graph.nodes.size} nodes, ${this.graph.edges.length} edges`,
      );
    } catch (err) {
      console.error('[Theorem Constellation] Preload failed', err);
    }
  }

  /**
   * Return the cached graph if present; otherwise build it on demand and
   * cache the result for subsequent calls. Used by every command path.
   */
  private async getGraph(): Promise<KnowledgeGraph> {
    if (this.graph) return this.graph;
    this.graph = await KnowledgeGraph.build(new ObsidianVaultAdapter(this.app));
    return this.graph;
  }

  /** Reuse an existing graph leaf if one is open; otherwise create a new tab. */
  private async activateGraphView(): Promise<void> {
    const { workspace } = this.app;
    const existing = workspace.getLeavesOfType(VIEW_TYPE_GRAPH);
    const leaf = existing[0] ?? workspace.getLeaf('tab');
    await leaf.setViewState({ type: VIEW_TYPE_GRAPH, active: true });
    workspace.revealLeaf(leaf);
  }

  /**
   * Build the graph, run the redundancy check (whole vault if no `filePath`,
   * otherwise scoped to that file), and surface the result count via a
   * Notice. Per-redundancy details land in the dev console — the Notice
   * just tells the user how many were found.
   */
  private async runRedundancyCheck(filePath?: string): Promise<void> {
    const scope = filePath ? `"${filePath}"` : 'vault';
    new Notice(`Theorem Constellation: scanning ${scope}…`);
    try {
      const graph = await this.getGraph();
      const count = graph.findRedundancies(filePath).length;
      new Notice(
        `Theorem Constellation: ${count} redundant link${count === 1 ? '' : 's'} in ${scope}` +
        (count > 0 ? ' — see console for details' : ''),
      );
    } catch (err) {
      console.error('[Theorem Constellation] Redundancy check failed', err);
      new Notice(`Theorem Constellation: ${(err as Error).message}`);
    }
  }
}
