import { App, TFile } from 'obsidian';
import { VaultReader } from '../utils/types';

/**
 * Read-only adapter onto Obsidian's Vault API. The core never imports
 * Obsidian; this is the only place that does (Dependency Inversion).
 */
export class ObsidianVaultAdapter implements VaultReader {
  constructor(private readonly app: App) {}

  async list(): Promise<string[]> {
    return this.app.vault.getMarkdownFiles().map((f) => f.path);
  }

  async read(path: string): Promise<string> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(`Markdown file not found: ${path}`);
    return this.app.vault.read(file);
  }
}
