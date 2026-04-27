import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { MARKDOWN_EXT, SKIP_DIR_RE } from '../constants';
import { VaultIO } from '../utils/types';

/**
 * Node-fs implementation of VaultIO. Useful for headless tooling and tests.
 * Paths surfaced to the core are vault-relative (POSIX), matching what the
 * Obsidian adapter emits, so the rest of the plugin stays platform-agnostic.
 */
export class FsVaultAdapter implements VaultIO {
  constructor(private readonly root: string) { }

  async list(): Promise<string[]> {
    const out: string[] = [];
    await this.walk(this.root, out);
    return out.map((abs) => relative(this.root, abs).split(/[\\/]/g).join('/'));
  }

  async read(path: string): Promise<string> {
    return readFile(this.absolutize(path), 'utf8');
  }

  async write(path: string, content: string): Promise<void> {
    await writeFile(this.absolutize(path), content, 'utf8');
  }

  private absolutize(relPath: string): string {
    return join(this.root, relPath);
  }

  private async walk(dir: string, out: string[]): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const rel = relative(this.root, full).split(/[\\/]/g).join('/');
      if (SKIP_DIR_RE.test('/' + rel + '/')) continue;
      if (entry.isDirectory()) await this.walk(full, out);
      else if (entry.isFile() && entry.name.endsWith(MARKDOWN_EXT)) out.push(full);
    }
  }
}
