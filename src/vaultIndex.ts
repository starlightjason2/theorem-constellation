import { CalloutContext, FileEntry, VaultReader, WikiLink, nodeKey } from './types';
import { MARKDOWN_EXT, SKIP_DIR_RE } from './constants';
import { parseCallouts } from './parsing';

function basenameNoExt(path: string): string {
  const slash = path.lastIndexOf('/');
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  return name.endsWith(MARKDOWN_EXT) ? name.slice(0, -MARKDOWN_EXT.length) : name;
}

function dirname(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(0, slash) : '';
}

function commonPrefixLen(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/**
 * Indexes every markdown file in the vault and exposes lookups used by the
 * graph and diagnostics layers. Pure data — no fs, no Obsidian.
 */
export class VaultIndex {
  readonly byPath = new Map<string, FileEntry>();
  readonly byBasename = new Map<string, string[]>();
  readonly byAnchor = new Map<string, string[]>();

  private constructor(private readonly reader: VaultReader) {}

  static async build(reader: VaultReader): Promise<VaultIndex> {
    const idx = new VaultIndex(reader);
    await idx.load();
    return idx;
  }

  files(): IterableIterator<FileEntry> {
    return this.byPath.values();
  }

  anchorExists(absPath: string, anchor: string): boolean {
    return Boolean(this.byPath.get(absPath)?.allAnchors.has(anchor));
  }

  resolveAnchor(absPath: string, anchor: string | null): CalloutContext | null {
    if (!anchor) return null;
    return this.byPath.get(absPath)?.contexts.find((c) => c.anchor === anchor) ?? null;
  }

  /** Resolve a wikilink to the canonical graph-node key for its target. */
  targetKey(link: WikiLink, fromAbs: string): string | null {
    const abs = this.resolveFile(link.file, fromAbs);
    return abs ? nodeKey(abs, link.anchor) : null;
  }

  /**
   * Resolves a wikilink's `file` (basename or partial path) to a vault path.
   * Falls back to nearest-common-prefix when basenames collide.
   */
  resolveFile(linkFile: string, fromAbs: string): string | null {
    if (!linkFile) return fromAbs;
    const base = basenameNoExt(linkFile);
    const candidates = this.byBasename.get(base);
    if (!candidates?.length) return null;
    if (candidates.length === 1) return candidates[0];

    const wantSuffix = linkFile.endsWith(MARKDOWN_EXT) ? linkFile : linkFile + MARKDOWN_EXT;
    const suffixHits = candidates.filter((p) => p.endsWith('/' + wantSuffix) || p === wantSuffix);
    if (suffixHits.length === 1) return suffixHits[0];

    const fromDir = dirname(fromAbs);
    return [...candidates].sort(
      (a, b) => commonPrefixLen(b, fromDir) - commonPrefixLen(a, fromDir),
    )[0];
  }

  private async load(): Promise<void> {
    const paths = (await this.reader.list()).filter(
      (p) => p.endsWith(MARKDOWN_EXT) && !SKIP_DIR_RE.test(p),
    );
    for (const path of paths) {
      const text = await this.reader.read(path);
      const { contexts, allAnchors } = parseCallouts(text);
      const entry: FileEntry = {
        absPath: path,
        basename: basenameNoExt(path),
        contexts,
        allAnchors,
      };
      this.byPath.set(path, entry);
      const list = this.byBasename.get(entry.basename) ?? [];
      list.push(path);
      this.byBasename.set(entry.basename, list);
    }
    for (const file of this.byPath.values()) {
      for (const anchor of file.allAnchors) {
        const list = this.byAnchor.get(anchor) ?? [];
        list.push(file.absPath);
        this.byAnchor.set(anchor, list);
      }
    }
  }
}
