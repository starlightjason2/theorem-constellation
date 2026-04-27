import { App, Modal } from 'obsidian';
import { createRoot, Root } from 'react-dom/client';
import type { IssueReport } from '../utils/issues';
import type { KnowledgeGraph } from '../models/knowledgeGraph';
import { ResultsActions, ResultsView } from './components/ResultsView';

export class ResultsModal extends Modal {
  private root: Root | null = null;

  constructor(
    app: App,
    private readonly issues: IssueReport,
    private readonly graph: KnowledgeGraph,
    private readonly actions: ResultsActions,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText('Theorem Constellation');
    this.root = createRoot(this.contentEl);
    this.root.render(
      <ResultsView
        issues={this.issues}
        graph={this.graph}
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
