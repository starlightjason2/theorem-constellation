/**
 * Tunable configuration shared across the plugin. Anything you might want
 * to tweak from one place — depth caps, skip patterns, git messages,
 * proof-block markers — lives here. Pure constants only; no logic.
 */

// --- Graph traversal -------------------------------------------------------

/** Default cap on transitive-closure traversal when checking redundancy. */
export const DEFAULT_MAX_DEPTH = 8;

/** Allowed range for the maxDepth slider in settings. */
export const MAX_DEPTH_RANGE = { min: 2, max: 20, step: 1 } as const;

// --- Vault filesystem ------------------------------------------------------

/** Markdown file extension used by `endsWith` / basename trimming. */
export const MARKDOWN_EXT = '.md';

/** Vault paths that match this pattern are skipped during indexing. */
export const SKIP_DIR_RE =
  /(^|\/)(\.obsidian|\.git|\.trash|node_modules|Assets)(\/|$)/;

// --- Git checkpoint --------------------------------------------------------

/** Commit message used for the pre-fix git checkpoint. */
export const GIT_CHECKPOINT_MESSAGE =
  'chore: checkpoint before theorem-constellation fix';

// --- Proof-block markers ---------------------------------------------------

/** Detects the start of a `\begin{proof}` block tied to an anchor. */
export const PROOF_START_RE =
  /`\\begin\{proof\}`\s*@\s*\[\[#\^([\w-]+)\]\]/;

/** Detects the closing `\end{proof}` line of a proof block. */
export const PROOF_END_RE = /`\\end\{proof\}`/;
