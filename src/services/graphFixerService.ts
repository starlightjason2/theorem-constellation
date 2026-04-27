import { MARKDOWN_EXT } from '../constants';
import { VaultIndex } from '../models/vaultIndex';
import { unlink } from '../utils/helpers';
import { Finding, FindingKind, VaultIO } from '../utils/types';

export interface FixOutcome {
  summary: FixSummary;
}

export interface FixSummary {
  filesChanged: number;
  linksRemoved: number;
}

/**
 * Coordinates a fix run and executes fix logic inline.
 */
export class GraphFixerService {
  constructor(private readonly io: VaultIO) { }

  async applyFixes(
    findings: readonly Finding[],
    kinds: ReadonlySet<FindingKind>,
  ): Promise<FixOutcome> {
    const summary = await this.applyFixesInternal(findings, kinds);
    return { summary };
  }

  async repointBrokenAnchors(
    findings: readonly Finding[],
    index: VaultIndex,
  ): Promise<FixOutcome> {
    const summary = await this.repointBrokenAnchorsInternal(findings, index);
    return { summary };
  }

  /**
   * Applies fixes for a chosen subset of finding kinds. Each callout's text is
   * mutated in isolation, then spliced back into the file, so unrelated content
   * (whitespace, math fences, paragraph breaks) is preserved verbatim.
   */
  private async applyFixesInternal(
    findings: readonly Finding[],
    kinds: ReadonlySet<FindingKind> = new Set<FindingKind>(['redundant', 'duplicate']),
  ): Promise<FixSummary> {
    const byFile = new Map<string, Map<unknown, string[]>>();
    for (const f of findings) {
      if (!kinds.has(f.kind)) continue;
      const fileEdits = byFile.get(f.file.absPath) ?? new Map<unknown, string[]>();
      const ctxEdits = fileEdits.get(f.ctx) ?? [];
      ctxEdits.push(f.link.raw);
      fileEdits.set(f.ctx, ctxEdits);
      byFile.set(f.file.absPath, fileEdits);
    }

    let filesChanged = 0;
    let linksRemoved = 0;

    for (const [path, fileEdits] of byFile) {
      let text = await this.io.read(path);
      let dirty = false;

      for (const [ctxObj, raws] of fileEdits) {
        const ctx = ctxObj as { text: string };
        const before = ctx.text;
        let after = before;
        for (const raw of raws) {
          const replacement = unlink(raw);
          if (replacement === raw) continue;
          const idx = after.indexOf(raw);
          if (idx >= 0) {
            after = after.slice(0, idx) + replacement + after.slice(idx + raw.length);
            linksRemoved++;
          }
        }
        if (after !== before) {
          text = text.replace(before, after);
          ctx.text = after;
          dirty = true;
        }
      }

      if (dirty) {
        await this.io.write(path, text);
        filesChanged++;
      }
    }

    return { filesChanged, linksRemoved };
  }

  /**
   * Repoints `[[OldFile#^anchor]]` → `[[NewFile#^anchor]]` when exactly one
   * file in the vault defines that anchor. Ambiguous anchors are skipped.
   */
  private async repointBrokenAnchorsInternal(
    findings: readonly Finding[],
    index: VaultIndex,
  ): Promise<FixSummary> {
    const editsByFile = new Map<string, { oldRaw: string; newRaw: string }[]>();
    let linksRemoved = 0;

    for (const f of findings) {
      if (f.kind !== 'broken-anchor' || !f.link.anchor) continue;
      const candidates = index.byAnchor.get(f.link.anchor) ?? [];
      if (candidates.length !== 1) continue;
      const targetAbs = candidates[0];
      const slash = targetAbs.lastIndexOf('/');
      const fileName = slash >= 0 ? targetAbs.slice(slash + 1) : targetAbs;
      const newBase = fileName.endsWith(MARKDOWN_EXT)
        ? fileName.slice(0, -MARKDOWN_EXT.length)
        : fileName;
      const display = f.link.display ? `|${f.link.display}` : '';
      const newRaw = `[[${newBase}#^${f.link.anchor}${display}]]`;
      if (newRaw === f.link.raw) continue;
      const list = editsByFile.get(f.file.absPath) ?? [];
      list.push({ oldRaw: f.link.raw, newRaw });
      editsByFile.set(f.file.absPath, list);
    }

    let filesChanged = 0;
    for (const [path, edits] of editsByFile) {
      let text = await this.io.read(path);
      let applied = 0;
      for (const { oldRaw, newRaw } of edits) {
        const idx = text.indexOf(oldRaw);
        if (idx >= 0) {
          text = text.slice(0, idx) + newRaw + text.slice(idx + oldRaw.length);
          applied++;
        }
      }
      if (applied > 0) {
        await this.io.write(path, text);
        filesChanged++;
        linksRemoved += applied;
      }
    }

    return { filesChanged, linksRemoved };
  }
}
