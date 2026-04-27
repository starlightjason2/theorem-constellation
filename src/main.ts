import { Notice, Plugin, WorkspaceLeaf } from 'obsidian';
import { ObsidianVaultAdapter } from './adapters/obsidianVaultAdapter';
import { GraphView, VIEW_TYPE_GRAPH } from './ui/graphView';
import { DiagnoserConfig, KnowledgeGraph } from './models/knowledgeGraph';
import { FixOutcome, GraphFixerService } from './services/graphFixerService';
import type { IssueReport } from './utils/issues';
import {
  DEFAULT_SETTINGS,
  TheoremConstellationSettings,
  TheoremConstellationSettingTab,
} from './settings';
import { ResultsModal } from './ui/results';

const logPluginError = (scope: string, err: unknown): void => {
  console.error(`[Theorem Constellation] ${scope}`, err);
};

export default class TheoremConstellationPlugin extends Plugin {
  settings: TheoremConstellationSettings = DEFAULT_SETTINGS;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.addSettingTab(new TheoremConstellationSettingTab(this.app, this));

    this.registerView(VIEW_TYPE_GRAPH, (leaf: WorkspaceLeaf) => new GraphView(leaf, this));

    this.addRibbonIcon('network', 'Theorem Constellation: open graph view', () => void this.activateGraphView());
    this.addRibbonIcon('link', 'Theorem Constellation: scan vault', () => void this.scanAndShow());

    this.addCommand({
      id: 'open-graph-view',
      name: 'Open graph view',
      callback: () => void this.activateGraphView(),
    });
    this.addCommand({
      id: 'scan-vault',
      name: 'Scan vault for wikilink issues',
      callback: () => void this.scanAndShow(),
    });
    this.addCommand({
      id: 'fix-duplicates',
      name: 'Fix duplicate wikilinks',
      callback: () => void this.runFixDuplicates(),
    });
    this.addCommand({
      id: 'fix-redundant',
      name: 'Fix redundant wikilinks',
      callback: () => void this.runFixRedundant(),
    });
    this.addCommand({
      id: 'repoint-broken-anchors',
      name: 'Repoint broken anchors',
      callback: () => void this.runRepoint(),
    });
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  private readonly diagnoserConfig = (): DiagnoserConfig => ({
    brokenLinks: this.settings.enableBrokenLinks,
    duplicate: this.settings.enableDuplicate,
    redundant: this.settings.enableRedundant,
  });

  private readonly adapter = (): ObsidianVaultAdapter =>
    new ObsidianVaultAdapter(this.app);

  private readonly fixService = (): GraphFixerService =>
    new GraphFixerService(this.adapter());

  private readonly buildGraph = async (): Promise<KnowledgeGraph> =>
    KnowledgeGraph.build(this.adapter(), this.settings.maxDepth);

  private readonly snapshot = async (): Promise<{ graph: KnowledgeGraph; issues: IssueReport }> => {
    const graph = await this.buildGraph();
    const issues = graph.diagnose(this.diagnoserConfig());
    return { graph, issues };
  };

  private readonly scanAndShow = async (): Promise<void> => {
    const notice = new Notice('Theorem Constellation: scanning…', 0);
    try {
      const { graph, issues } = await this.snapshot();
      notice.hide();
      new ResultsModal(this.app, issues, graph, {
        fixDuplicates: () => this.runFixDuplicates({ graph, issues }),
        fixRedundant: () => this.runFixRedundant({ graph, issues }),
        fixBroken: () => this.runRepoint({ graph, issues }),
      }).open();
    } catch (err) {
      notice.hide();
      logPluginError('scanAndShow failed', err);
      new Notice(`Theorem Constellation failed: ${(err as Error).message}`);
    }
  };

  private readonly runFixDuplicates = async (
    snap?: { graph: KnowledgeGraph; issues: IssueReport },
  ): Promise<void> => {
    try {
      const { graph, issues } = snap ?? await this.snapshot();
      const outcome = await this.fixService().fixDuplicates(issues.duplicates, graph);
      this.announce(outcome, 'fixed');
    } catch (err) {
      logPluginError('runFixDuplicates failed', err);
      new Notice(`Theorem Constellation failed to apply fix: ${(err as Error).message}`);
    }
  };

  private readonly runFixRedundant = async (
    snap?: { graph: KnowledgeGraph; issues: IssueReport },
  ): Promise<void> => {
    try {
      const { graph, issues } = snap ?? await this.snapshot();
      const outcome = await this.fixService().fixRedundant(issues.redundant, graph);
      this.announce(outcome, 'fixed');
    } catch (err) {
      logPluginError('runFixRedundant failed', err);
      new Notice(`Theorem Constellation failed to apply fix: ${(err as Error).message}`);
    }
  };

  private readonly runRepoint = async (
    snap?: { graph: KnowledgeGraph; issues: IssueReport },
  ): Promise<void> => {
    try {
      const { graph, issues } = snap ?? await this.snapshot();
      const outcome = await this.fixService().repointBrokenAnchors(issues.brokenAnchors, graph);
      this.announce(outcome, 'repointed');
    } catch (err) {
      logPluginError('runRepoint failed', err);
      new Notice(`Theorem Constellation failed to repoint anchors: ${(err as Error).message}`);
    }
  };

  private readonly announce = (outcome: FixOutcome, verb: string): void => {
    const { summary } = outcome;
    new Notice(
      `Theorem Constellation: ${verb} ${summary.linksRemoved} link(s) in ${summary.filesChanged} file(s).`,
    );
  };

  private readonly activateGraphView = async (): Promise<void> => {
    const { workspace } = this.app;
    const leaves = workspace.getLeavesOfType(VIEW_TYPE_GRAPH);
    const leaf = leaves.length > 0 ? leaves[0] : workspace.getLeaf('tab');
    await leaf.setViewState({ type: VIEW_TYPE_GRAPH, active: true });
    workspace.revealLeaf(leaf);
  };
}
