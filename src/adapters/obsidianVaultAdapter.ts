import { App, TFile } from 'obsidian';
import { VaultIO } from '../utils/types';

/**
 * Concrete VaultIO that talks to Obsidian's Vault API. The core never imports
 * Obsidian; this is the only place that does (Dependency Inversion).
 */
export class ObsidianVaultAdapter implements VaultIO {
  constructor(private readonly app: App) { }

  async list(): Promise<string[]> {
    return this.app.vault.getMarkdownFiles().map((f) => f.path);
  }

  async read(path: string): Promise<string> {
    return this.app.vault.read(this.requireFile(path));
  }

  async write(path: string, content: string): Promise<void> {
    await this.app.vault.modify(this.requireFile(path), content);
  }

  private requireFile(path: string): TFile {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(`Markdown file not found: ${path}`);
    return file;
  }
}
