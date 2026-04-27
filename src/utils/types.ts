/**
 * Core primitive types and the storage contract. No model or service imports
 * here — everything above this layer depends on this file, never the reverse.
 */

export interface ParsedLink {
  raw: string;
  file: string;
  anchor: string | null;
  heading: string | null;
  display: string | null;
  index: number;
  line: number;
}

export interface Proof {
  text: string;
  links: ParsedLink[];
}

// --- IO contract -----------------------------------------------------------

export interface VaultReader {
  list(): Promise<string[]>;
  read(path: string): Promise<string>;
}

export interface VaultWriter {
  write(path: string, content: string): Promise<void>;
}

export interface VaultIO extends VaultReader, VaultWriter { }
