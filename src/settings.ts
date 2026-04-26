import { App, PluginSettingTab, Setting } from 'obsidian';
import type TheoremConstellationPlugin from './main';
import { DEFAULT_MAX_DEPTH, MAX_DEPTH_RANGE } from './constants';

export interface TheoremConstellationSettings {
  maxDepth: number;
  enableBrokenLinks: boolean;
  enableDuplicate: boolean;
  enableRedundant: boolean;
  gitBackup: boolean;
}

export const DEFAULT_SETTINGS: TheoremConstellationSettings = {
  maxDepth: DEFAULT_MAX_DEPTH,
  enableBrokenLinks: true,
  enableDuplicate: true,
  enableRedundant: true,
  gitBackup: false,
};

export class TheoremConstellationSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: TheoremConstellationPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl('h2', { text: 'Theorem Constellation' });

    new Setting(containerEl)
      .setName('Max graph depth')
      .setDesc('Cap on transitive-closure traversal when checking redundancy.')
      .addSlider((s) =>
        s
          .setLimits(MAX_DEPTH_RANGE.min, MAX_DEPTH_RANGE.max, MAX_DEPTH_RANGE.step)
          .setValue(this.plugin.settings.maxDepth)
          .setDynamicTooltip()
          .onChange(async (v) => {
            this.plugin.settings.maxDepth = v;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Detect broken links')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.enableBrokenLinks).onChange(async (v) => {
          this.plugin.settings.enableBrokenLinks = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('Detect duplicate links')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.enableDuplicate).onChange(async (v) => {
          this.plugin.settings.enableDuplicate = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('Detect redundant links')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.enableRedundant).onChange(async (v) => {
          this.plugin.settings.enableRedundant = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('Git checkpoint before fix')
      .setDesc('If the vault is a git repo, commit pending changes before applying fixes.')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.gitBackup).onChange(async (v) => {
          this.plugin.settings.gitBackup = v;
          await this.plugin.saveSettings();
        }),
      );
  }
}
