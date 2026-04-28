/**
 * Core primitive types and the storage contract.
 * No model imports here — everything above this layer depends on this file,
 * never the reverse.
 */

/** A parsed wikilink: `[[file#^anchor|display]]` decomposed into parts. */
export interface WikiLink {
  /** Original `[[ ... ]]` text including brackets. */
  raw: string;
  /** File part before any `#`. Empty string for same-file refs. */
  file: string;
  /** `^anchor` part if present (without the leading `^`), else null. */
  anchor: string | null;
  /** `#Heading` part if present (no leading `^`), else null. */
  heading: string | null;
  /** Right side of `|` if present, else null. */
  display: string | null;
  /** Character offset within the parsed chunk. */
  index: number;
  /** 0-based line number relative to the chunk's `baseLine`. */
  line: number;
}

/**
 * Read-only access to the vault. Production uses `ObsidianVaultAdapter`;
 * tests can inject any implementation.
 */
export interface VaultReader {
  list(): Promise<string[]>;
  read(path: string): Promise<string>;
}
