/**
 * Tunable configuration shared across the plugin.
 * Pure constants only; no logic.
 */

// --- Graph traversal -------------------------------------------------------

/** Hop cap for transitive-closure / redundancy detection. */
export const DEFAULT_MAX_DEPTH = 5;

// --- Vault filesystem ------------------------------------------------------

/** Markdown file extension used by `endsWith` / basename trimming. */
export const MARKDOWN_EXT = '.md';

/** Vault paths matching this pattern are skipped during indexing. */
export const SKIP_DIR_RE =
  /(^|\/)(\.obsidian|\.git|\.trash|node_modules|Assets)(\/|$)/;

// --- Proof-block markers ---------------------------------------------------

/**
 * Matches an entire `\begin{proof} @ [[#^anchor]] ... \end{proof}` block in
 * one regex (capturing the anchor name). The non-greedy `[\s\S]*?` spans
 * multiple lines without needing the `s` (dotall) flag.
 */
export const PROOF_BLOCK_RE =
  /`\\begin\{proof\}`\s*@\s*\[\[#\^([\w-]+)\]\][\s\S]*?`\\end\{proof\}`/g;
