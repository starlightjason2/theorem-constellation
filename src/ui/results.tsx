import { App, Modal } from 'obsidian';
import { createRoot, Root } from 'react-dom/client';
import { Finding } from '../utils/types';
import { VaultIndex } from '../models/vaultIndex';
import { ResultsActions, ResultsView } from './components/ResultsView';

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
    private readonly index: VaultIndex,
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
        index={this.index}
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
