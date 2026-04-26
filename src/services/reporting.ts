import { Finding, PathNode, WikiLink } from '../types';
import { VaultIndex } from '../vaultIndex';

// ---------------------------------------------------------------------------
// Naming
// ---------------------------------------------------------------------------

/**
 * Turns abstract graph nodes and wikilinks into human-readable names.
 * Order of preference: explicit display text -> destination callout name ->
 * destination file basename. Used by both the text reporter and the React UI.
 */
export class Naming {
  constructor(private readonly index: VaultIndex) {}

  nodeName(abs: string, anchor: string | null): string {
    if (anchor) {
      const ctx = this.index.resolveAnchor(abs, anchor);
      if (ctx?.name) return ctx.name;
    }
    const file = this.index.byPath.get(abs);
    return file ? file.basename : '?';
  }

  linkName(link: WikiLink, fromAbs: string): string {
    if (link.display) return link.display;
    const abs = this.index.resolveFile(link.file, fromAbs);
    if (abs) return this.nodeName(abs, link.anchor);
    return link.file || (link.anchor ? `#^${link.anchor}` : '?');
  }

  chainNames(path: PathNode[]): string {
    return path.map((p) => this.nodeName(p.abs, p.anchor)).join(' -> ');
  }
}

// ---------------------------------------------------------------------------
// Reporter
// ---------------------------------------------------------------------------

export interface ReportOptions {
  brief?: boolean;
}

/**
 * Renders findings as a plain-text report. Pure function over its inputs;
 * the caller decides where the string goes (clipboard, console, file).
 */
export class Reporter {
  constructor(private readonly naming: Naming) {}

  format(findings: readonly Finding[], opts: ReportOptions = {}): string {
    if (findings.length === 0) return 'No issues found.\n';

    const byFile = new Map<string, Finding[]>();
    for (const f of findings) {
      const arr = byFile.get(f.file.absPath) ?? [];
      arr.push(f);
      byFile.set(f.file.absPath, arr);
    }

    const lines: string[] = [];
    for (const [path, items] of [...byFile.entries()].sort()) {
      lines.push('', '='.repeat(40), `FILE: ${path}`, '='.repeat(40));
      const byCtx = new Map<unknown, Finding[]>();
      for (const f of items) {
        const arr = byCtx.get(f.ctx) ?? [];
        arr.push(f);
        byCtx.set(f.ctx, arr);
      }
      for (const [ctxObj, arr] of byCtx) {
        const ctx = ctxObj as Finding['ctx'];
        lines.push('', `  CALLOUT: ${this.ctxLabel(ctx)}`);
        for (const f of arr) lines.push(...this.formatOne(f, opts));
      }
    }
    lines.push('', `${findings.length} finding(s).`);
    return lines.join('\n') + '\n';
  }

  private ctxLabel(ctx: Finding['ctx']): string {
    const name = ctx.name || ctx.type;
    const anchor = ctx.anchor ? `^${ctx.anchor}` : '(no anchor)';
    return `${name}  [${ctx.type}]  ${anchor}  L${ctx.startLine + 1}`;
  }

  private formatOne(f: Finding, opts: ReportOptions): string[] {
    const fromAbs = f.file.absPath;
    if (opts.brief) {
      const tag = f.kind.toUpperCase();
      return [`    L${f.link.line + 1}  ${tag.padEnd(13)} ${f.link.raw}`];
    }
    switch (f.kind) {
      case 'broken-file':
        return [
          `    [BROKEN-FILE]    L${f.link.line + 1}  ${f.link.raw}`,
          `        target file does not exist anywhere in the vault`,
        ];
      case 'broken-anchor':
        return [
          `    [BROKEN-ANCHOR]  L${f.link.line + 1}  ${f.link.raw}`,
          `        anchor "^${f.link.anchor}" not found in target file`,
        ];
      case 'duplicate':
        return [
          `    [DUPLICATE]      L${f.link.line + 1}  "${this.naming.linkName(f.link, fromAbs)}"`,
          `        link:           ${f.link.raw}`,
          `        already linked: ${f.evidence?.firstRaw ?? '?'}`,
        ];
      case 'redundant': {
        const via = f.evidence?.via;
        const path = f.evidence?.path ?? [];
        const hops = Math.max(0, path.length - 1);
        return [
          `    [REDUNDANT]      L${f.link.line + 1}  "${this.naming.linkName(f.link, fromAbs)}"`,
          `        link:           ${f.link.raw}`,
          `        implied by:     ${via?.raw ?? '?'}  ("${via ? this.naming.linkName(via, fromAbs) : '?'}")`,
          `        chain (${hops} hop${hops === 1 ? '' : 's'}):  ${this.naming.chainNames(path)}`,
        ];
      }
    }
  }
}
