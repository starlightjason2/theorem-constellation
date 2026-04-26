import { Notice, Plugin } from 'obsidian';
import { ObsidianVaultAdapter } from './adapters/obsidianVaultAdapter';
import {
  BrokenLinksRule,
  DiagnosticRule,
  DuplicateRule,
  RedundantRule,
} from './rules';
import { Finding, FindingKind } from './types';
import { FixOutcome, FixService, GitBackupService } from './services/fix';
import { Naming } from './services/reporting';
import { ScanResult, ScanService } from './services/scan';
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

    this.addRibbonIcon('link', 'Theorem Constellation: scan vault', () => void this.scanAndShow());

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

  private rules(): DiagnosticRule[] {
    const out: DiagnosticRule[] = [];
    if (this.settings.enableBrokenLinks) out.push(new BrokenLinksRule());
    if (this.settings.enableDuplicate) out.push(new DuplicateRule());
    if (this.settings.enableRedundant) out.push(new RedundantRule());
    return out;
  }

  private adapter(): ObsidianVaultAdapter {
    return new ObsidianVaultAdapter(this.app);
  }

  private fixService(): FixService {
    const vaultRoot = this.vaultBasePath();
    const backup =
      this.settings.gitBackup && vaultRoot ? new GitBackupService(vaultRoot) : null;
    return new FixService(this.adapter(), backup);
  }

  private async snapshot(): Promise<ScanResult> {
    return new ScanService(this.adapter(), {
      maxDepth: this.settings.maxDepth,
      rules: this.rules(),
    }).scan();
  }

  private async scanAndShow(): Promise<void> {
    const notice = new Notice('Theorem Constellation: scanning…', 0);
    try {
      const snap = await this.snapshot();
      notice.hide();
      const naming = new Naming(snap.index);
      new ResultsModal(this.app, snap.findings, naming, {
        fixDuplicates: () => this.runFix(new Set(['duplicate']), snap),
        fixRedundant: () => this.runFix(new Set(['redundant']), snap),
        fixBroken: () => this.runRepoint(snap),
      }).open();
    } catch (err) {
      notice.hide();
      new Notice(`Theorem Constellation failed: ${(err as Error).message}`);
    }
  }

  private async runFix(kinds: ReadonlySet<FindingKind>, snap?: ScanResult): Promise<void> {
    const { findings } = snap ?? (await this.snapshot());
    const outcome = await this.fixService().applyFixes(findings, kinds);
    this.announce(outcome, 'fixed');
  }

  private async runRepoint(snap?: ScanResult): Promise<void> {
    const s = snap ?? (await this.snapshot());
    const outcome = await this.fixService().repointBrokenAnchors(s.findings, s.index);
    this.announce(outcome, 'repointed');
  }

  private announce(outcome: FixOutcome, verb: string): void {
    const { summary, backup } = outcome;
    const parts = [
      `Theorem Constellation: ${verb} ${summary.linksRemoved} link(s) in ${summary.filesChanged} file(s).`,
    ];
    if (backup && backup.status === 'committed') parts.push('Pre-fix git checkpoint created.');
    if (backup && backup.status === 'unavailable')
      parts.push(`Git checkpoint skipped: ${backup.message}`);
    new Notice(parts.join(' '));
  }

  private vaultBasePath(): string | null {
    const adapter = this.app.vault.adapter as { basePath?: string; getBasePath?: () => string };
    if (typeof adapter.getBasePath === 'function') return adapter.getBasePath();
    if (typeof adapter.basePath === 'string') return adapter.basePath;
    return null;
  }
}

export type { Finding };
