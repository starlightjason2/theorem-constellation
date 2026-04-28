import { App, TFile } from "obsidian";
import type { WikiLink } from "../../utils/types";

/**
 * Read a file's parsed frontmatter from Obsidian's metadata cache.
 * Returns `null` for non-files, missing files, or files with no frontmatter.
 */
export const readFrontmatter = (
    app: App,
    vaultPath: string,
): Record<string, unknown> | null => {
    const file = app.vault.getAbstractFileByPath(vaultPath);
    if (!(file instanceof TFile)) return null;
    return app.metadataCache.getFileCache(file)?.frontmatter ?? null;
};


/**
 * Best-effort lookup of Obsidian's absolute vault path.
 *
 * Obsidian's adapter exposes the absolute base path on desktop platforms
 * either as a property (`basePath`) or a method (`getBasePath()`), but
 * neither shape is part of the formal API surface. We probe both and fall
 * back to `null` on mobile or any environment where the vault is virtual.
 *
 * Used by the panel to convert the absolute paths stored on `CalloutNode`
 * back into vault-relative paths for `app.vault.getAbstractFileByPath`.
 */

export const vaultBasePath = (app: App): string | null => {
    const adapter = app.vault.adapter as {
        basePath?: string;
        getBasePath?: () => string;
    };
    if (typeof adapter.getBasePath === 'function') return adapter.getBasePath();
    if (typeof adapter.basePath === 'string') return adapter.basePath;
    return null;
};/**
 * Count `$$` occurrences on a line. Used to track whether we're inside a
 * display-math fence — odd counts flip the math-open state.
 */
export const countMathToggles = (line: string): number => (line.match(/\$\$/g) ?? []).length;
export const isAnchored = (l: WikiLink): boolean => l.anchor !== null;
/** Total `\n` count in `text` up to (but not including) `charOffset`. */
export const lineNumberAt = (text: string, charOffset: number): number => (text.slice(0, charOffset).match(/\n/g) ?? []).length;

