import { Notice, Plugin, WorkspaceLeaf } from 'obsidian';
import { ObsidianVaultAdapter } from './adapters/obsidianVaultAdapter';
import { GraphView, VIEW_TYPE_GRAPH } from './ui/graphView';
import {
  BrokenLinksRule,
  DiagnosticRule,
  DuplicateRule,
  RedundantRule,
} from './models/rules';
import { Finding, FindingKind } from './utils/types';
import { FixOutcome, GraphFixerService } from './services/graphFixerService';
import { ScanResult, ScannerService } from './services/scannerService';
import {
  DEFAULT_SETTINGS,
  TheoremConstellationSettings,
  TheoremConstellationSettingTab,
} from './settings';
import { ResultsModal } from './ui/results';

/**
 * Composition root. Wires the io adapter, services, and UI together; holds
 * no business logic itself.
 */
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
      callback: () => void this.runFix(new Set<FindingKind>(['duplicate'])),
    });
    this.addCommand({
      id: 'fix-redundant',
      name: 'Fix redundant wikilinks',
      callback: () => void this.runFix(new Set<FindingKind>(['redundant'])),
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

  private readonly rules = (): DiagnosticRule[] => {
    const out: DiagnosticRule[] = [];
    if (this.settings.enableBrokenLinks) out.push(new BrokenLinksRule());
    if (this.settings.enableDuplicate) out.push(new DuplicateRule());
    if (this.settings.enableRedundant) out.push(new RedundantRule());
    return out;
  };

  private readonly adapter = (): ObsidianVaultAdapter => {
    return new ObsidianVaultAdapter(this.app);
  };

  private readonly fixService = (): GraphFixerService => {
    return new GraphFixerService(this.adapter());
  };

  private readonly snapshot = async (): Promise<ScanResult> => {
    return new ScannerService(this.adapter(), {
      maxDepth: this.settings.maxDepth,
      rules: this.rules(),
    }).scan();
  };

  private readonly scanAndShow = async (): Promise<void> => {
    const notice = new Notice('Theorem Constellation: scanning…', 0);
    try {
      const snap = await this.snapshot();
      notice.hide();
      new ResultsModal(this.app, snap.findings, snap.index, {
        fixDuplicates: () => this.runFix(new Set(['duplicate']), snap),
        fixRedundant: () => this.runFix(new Set(['redundant']), snap),
        fixBroken: () => this.runRepoint(snap),
      }).open();
    } catch (err) {
      notice.hide();
      new Notice(`Theorem Constellation failed: ${(err as Error).message}`);
    }
  };

  private readonly runFix = async (
    kinds: ReadonlySet<FindingKind>,
    snap?: ScanResult,
  ): Promise<void> => {
    const { findings } = snap ?? (await this.snapshot());
    const outcome = await this.fixService().applyFixes(findings, kinds);
    this.announce(outcome, 'fixed');
  };

  private readonly runRepoint = async (snap?: ScanResult): Promise<void> => {
    const s = snap ?? (await this.snapshot());
    const outcome = await this.fixService().repointBrokenAnchors(s.findings, s.index);
    this.announce(outcome, 'repointed');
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

export type { Finding };
