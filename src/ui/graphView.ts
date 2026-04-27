import { ItemView, WorkspaceLeaf } from 'obsidian';
import { createElement } from 'react';
import { createRoot, Root } from 'react-dom/client';
import type TheoremConstellationPlugin from '../main';
import { GraphPanel } from './components/GraphPanel';

export const VIEW_TYPE_GRAPH = 'theorem-constellation-graph';

export class GraphView extends ItemView {
  private root: Root | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: TheoremConstellationPlugin,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_GRAPH;
  }

  getDisplayText(): string {
    return 'Constellation';
  }

  getIcon(): string {
    return 'git-fork';
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.root = createRoot(this.contentEl);
    this.root.render(
      createElement(GraphPanel, {
        app: this.app,
        getMaxDepth: () => this.plugin.settings.maxDepth,
      }),
    );
  }

  async onClose(): Promise<void> {
    this.root?.unmount();
    this.root = null;
    this.contentEl.empty();
  }
}
