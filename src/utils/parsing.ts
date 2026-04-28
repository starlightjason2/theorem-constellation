import { CalloutNode } from '../models/calloutNode';
import type { WikiLink } from './types';
import type { Proof } from '../models/calloutNode';
import { PROOF_BLOCK_RE } from '../constants';
import { isAnchored, lineNumberAt } from '../ui/utils/helpers';

// ===========================================================================
// Wikilinks
// ===========================================================================

/**
 * Matches `[[...]]` non-greedily, capturing whatever's between the brackets.
 * Refuses any nested `[` or `]` so that `[[a]] [[b]]` parses as two links
 * rather than one.
 */
const WIKILINK_RE = /\[\[([^\[\]]+?)\]\]/g;

/**
 * Extract every wikilink from a markdown chunk into a flat `WikiLink[]`.
 *
 * `baseLine` lets callers re-anchor the line numbers when feeding in a
 * substring that starts partway through a file (e.g. proof blocks).
 *
 * Image embeds (`![[file]]`) are excluded — detected via the character
 * preceding the `[[`.
 */
export const parseLinks = (text: string, baseLine = 0): WikiLink[] =>
  Array.from(text.matchAll(WIKILINK_RE)).flatMap((m): WikiLink[] => {
    const start = m.index ?? 0;

    // Skip embeds; we only want plain wikilinks.
    if (start > 0 && text[start - 1] === '!') return [];

    const inner = m[1];
    const pipeAt = inner.indexOf('|');
    const targetPart = pipeAt >= 0 ? inner.slice(0, pipeAt) : inner;
    const display = pipeAt >= 0 ? inner.slice(pipeAt + 1) : null;

    const hashAt = targetPart.indexOf('#');
    const file = (hashAt >= 0 ? targetPart.slice(0, hashAt) : targetPart).trim();

    // Distinguish `#^anchor` (block ref) from `#Heading` (heading ref).
    const tail = hashAt >= 0 ? targetPart.slice(hashAt + 1).trim() : null;
    const anchor = tail?.startsWith('^') ? tail.slice(1) : null;
    const heading = tail && !tail.startsWith('^') ? tail : null;

    const lineOffset = (text.slice(0, start).match(/\n/g) ?? []).length;

    return [{
      raw: m[0], file, anchor, heading, display,
      index: start,
      line: baseLine + lineOffset,
    }];
  });

// ===========================================================================
// Proof blocks
// ===========================================================================

/**
 * Look up the `\begin{proof} @ [[#^anchor]] ... \end{proof}` block (if any)
 * in `fileText` whose anchor matches `anchor`. Returns the parsed Proof —
 * raw text plus its own resolved wikilinks — or `null` if no such block
 * exists.
 *
 * Called from `parseCallouts` at the moment a callout is *resolved* (its
 * `^anchor` has just been discovered): we ask "does any proof block claim
 * this anchor?" and attach the result. There's at most one matching proof
 * per anchor since anchors are globally unique.
 */
export const parseProof = (fileText: string, anchor: string): Proof | null => {
  for (const m of fileText.matchAll(PROOF_BLOCK_RE)) {
    if (m[1] !== anchor) continue;
    const startChar = m.index!;
    // Trailing '\n' so the proof text always ends at a line boundary.
    const text = m[0] + '\n';
    // Use the actual proof start line so each WikiLink.line points at the
    // real position in the source file.
    const links = parseLinks(text, lineNumberAt(fileText, startChar)).filter(isAnchored);
    return { text, links };
  }
  return null;
};

// ===========================================================================
// Callouts
// ===========================================================================

/** A line that opens a callout: `> [!type] Optional Title`. */
const CALLOUT_HEAD_RE = /^\s*>\s*\[!(\w+)\]\s*(.*)$/;
/** A bare anchor line: `^my-anchor`. */
const ANCHOR_LINE_RE = /^\^([\w-]+)\s*$/;

/**
 * Split a markdown file into `CalloutNode`s.
 *
 * The closing rule is dead simple: a callout closes the moment we see a
 * **blank line followed immediately by an `^anchor` line**. Everything
 * between the `> [!type]` header and that blank-then-anchor pair is the
 * callout body, regardless of `>` prefix, math fences, or anything else.
 *
 * Anchorless callouts (no blank+anchor pair found before EOF or before the
 * next callout header) are silently dropped — they can't be graph nodes.
 *
 * Proof blocks are attached lazily via `parseProof` at the instant a
 * callout resolves; they don't need any special handling in the walk.
 */
export const parseCallouts = (text: string, absPath: string): CalloutNode[] => {
  const lines = text.split('\n');
  const nodes: CalloutNode[] = [];

  /** Mutable scratch for the in-progress callout. */
  type Active = {
    type: string;
    name: string;
    startLine: number;
    text: string;
  };
  let active: Active | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // (1) Close: blank line, and the next line is an anchor.
    if (active && line.trim() === '') {
      const anchorMatch = lines[i + 1]?.match(ANCHOR_LINE_RE);
      if (anchorMatch) {
        const anchor = anchorMatch[1];
        const links = parseLinks(active.text, active.startLine).filter(isAnchored);
        const proof = parseProof(text, anchor);

        nodes.push(new CalloutNode(
          absPath, anchor, active.name || active.type,
          active.startLine, i - 1, active.text,
          links, proof ?? undefined,
        ));

        active = null;
        i++; // also consume the anchor line so the outer loop skips it
        continue;
      }
    }

    // (2) Open: a `> [!type] Title` line starts a fresh callout. If one
    //     was already open without a clean close, it's dropped (no anchor).
    const head = line.match(CALLOUT_HEAD_RE);
    if (head) {
      active = {
        type: head[1],
        name: head[2].trim(),
        startLine: i,
        text: line + '\n',
      };
      continue;
    }

    // (3) Continue: any line while a callout is active is body text.
    if (active) active.text += line + '\n';
  }

  return nodes;
};
