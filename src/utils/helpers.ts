import { MARKDOWN_EXT } from '../constants';
import type { CalloutNode } from '../models/calloutNode';

export const basenameNoExt = (path: string): string => {
  const slash = path.lastIndexOf('/');
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  return name.endsWith(MARKDOWN_EXT) ? name.slice(0, -MARKDOWN_EXT.length) : name;
};

export const dirname = (path: string): string => {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(0, slash) : '';
};

export const commonPrefixLen = (a: string, b: string): number => {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
};

export const chainNames = (path: CalloutNode[]): string =>
  path.map((n) => n.name).join(' -> ');

/**
 * Strips a wikilink down to its readable display text:
 *   [[X#^a|Display]] -> Display
 *   [[X|Display]]    -> Display
 *   [[X#^a]]         -> X
 *   [[X]]            -> X
 *   [[#^a]]          -> kept verbatim (no safe fallback)
 */
export const unlink = (raw: string): string => {
  const inner = raw.slice(2, -2);
  const pipeAt = inner.indexOf('|');
  if (pipeAt >= 0) return inner.slice(pipeAt + 1);
  const hashAt = inner.indexOf('#');
  if (hashAt >= 0) {
    const filePart = inner.slice(0, hashAt).trim();
    return filePart ? filePart : raw;
  }
  return inner.trim() || raw;
};
