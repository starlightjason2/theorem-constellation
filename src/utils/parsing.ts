import type { ParsedLink, Proof } from './types';
import { PROOF_END_RE, PROOF_START_RE } from '../constants';

// ---------------------------------------------------------------------------
// Wikilinks
// ---------------------------------------------------------------------------

const WIKILINK_RE = /\[\[([^\[\]]+?)\]\]/g;

/** Extracts wikilinks from a markdown chunk. */
export const parseLinks = (text: string, baseLine = 0): ParsedLink[] => {
  const out: ParsedLink[] = [];
  for (const m of text.matchAll(WIKILINK_RE)) {
    const start = m.index ?? 0;
    if (start > 0 && text[start - 1] === '!') continue;

    const inner = m[1];
    const pipeAt = inner.indexOf('|');
    const targetPart = pipeAt >= 0 ? inner.slice(0, pipeAt) : inner;
    const display = pipeAt >= 0 ? inner.slice(pipeAt + 1) : null;

    const hashAt = targetPart.indexOf('#');
    const file = (hashAt >= 0 ? targetPart.slice(0, hashAt) : targetPart).trim();

    let anchor: string | null = null;
    let heading: string | null = null;
    if (hashAt >= 0) {
      const tail = targetPart.slice(hashAt + 1).trim();
      if (tail.startsWith('^')) anchor = tail.slice(1);
      else heading = tail;
    }

    let line = baseLine;
    for (let i = 0; i < start; i++) if (text[i] === '\n') line++;

    out.push({ raw: m[0], file, anchor, heading, display, index: start, line });
  }
  return out;
};

// ---------------------------------------------------------------------------
// Callouts (with proof-block merging)
// ---------------------------------------------------------------------------

const CALLOUT_HEAD_RE = /^\s*>\s*\[!(\w+)\]\s*(.*)$/;
const CALLOUT_LINE_RE = /^\s*>/;
const ANCHOR_LINE_RE = /^\^([\w-]+)\s*$/;
const ANCHOR_ANY_RE = /^\s*(?:>\s*)?\^([\w-]+)\s*$/;

const isAnchored = (l: ParsedLink): boolean => l.anchor !== null;

interface PendingProof {
  anchor: string;
  text: string;
}

const countMathToggles = (line: string): number => {
  let n = 0;
  for (let i = 0; i < line.length - 1; i++) {
    if (line[i] === '$' && line[i + 1] === '$') { n++; i++; }
  }
  return n;
};

/** A parsed callout extracted from a single markdown file. */
export interface ParsedCallout {
  type: string;
  name: string;
  startLine: number;
  endLine: number;
  anchor: string | null;
  /** Full text: body + proof appended (used by the fixer for splice-based replacement). */
  text: string;
  bodyLinks: ParsedLink[];
  proofLinks: ParsedLink[];
  allLinks: ParsedLink[];
  proof?: Proof;
}

export interface ParseResult {
  contexts: ParsedCallout[];
  allAnchors: Set<string>;
}

/**
 * Splits a markdown file into callout contexts. Proof blocks are attached to
 * the callout they prove (matched by ^anchor). Display-math fences inside a
 * callout are treated as part of the callout body even when un-prefixed.
 */
export const parseCallouts = (text: string): ParseResult => {
  const lines = text.split('\n');
  const contexts: ParsedCallout[] = [];
  const proofs: PendingProof[] = [];
  const allAnchors = new Set<string>();
  let active: ParsedCallout | null = null;
  let mathOpen = false;
  let proofOpen: PendingProof | null = null;

  for (const line of lines) {
    const m = line.match(ANCHOR_ANY_RE);
    if (m) allAnchors.add(m[1]);
  }

  const closeActive = (endLine: number): void => {
    if (!active) return;
    active.endLine = endLine;
    let j = endLine + 1;
    while (j < lines.length && lines[j].trim() === '') j++;
    const anchorMatch = j < lines.length ? lines[j].match(ANCHOR_LINE_RE) : null;
    if (anchorMatch) active.anchor = anchorMatch[1];
    active.bodyLinks = parseLinks(active.text, active.startLine).filter(isAnchored);
    active.allLinks = [...active.bodyLinks];
    contexts.push(active);
    active = null;
    mathOpen = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (proofOpen) {
      proofOpen.text += line + '\n';
      if (PROOF_END_RE.test(line)) {
        proofs.push(proofOpen);
        proofOpen = null;
      }
      continue;
    }

    const proofStart = line.match(PROOF_START_RE);
    if (proofStart) {
      closeActive(i - 1);
      proofOpen = { anchor: proofStart[1], text: line + '\n' };
      if (PROOF_END_RE.test(line)) {
        proofs.push(proofOpen);
        proofOpen = null;
      }
      continue;
    }

    const head = !mathOpen ? line.match(CALLOUT_HEAD_RE) : null;
    if (head) {
      closeActive(i - 1);
      active = {
        type: head[1],
        name: head[2].trim(),
        startLine: i,
        endLine: i,
        anchor: null,
        text: line + '\n',
        bodyLinks: [],
        proofLinks: [],
        allLinks: [],
      };
      if (countMathToggles(line) % 2 === 1) mathOpen = true;
    } else if (active && (CALLOUT_LINE_RE.test(line) || mathOpen)) {
      active.text += line + '\n';
      if (countMathToggles(line) % 2 === 1) mathOpen = !mathOpen;
    } else if (active) {
      closeActive(i - 1);
    }
  }
  closeActive(lines.length - 1);

  const byAnchor = new Map<string, ParsedCallout>();
  for (const ctx of contexts) if (ctx.anchor) byAnchor.set(ctx.anchor, ctx);

  for (const proof of proofs) {
    const parent = byAnchor.get(proof.anchor);
    if (!parent) continue;
    const proofBaseLine = parent.startLine + parent.text.split('\n').length - 1;
    const proofLinks = parseLinks(proof.text, proofBaseLine).filter(isAnchored);
    parent.text += proof.text;
    parent.proof = { text: proof.text, links: proofLinks };
    parent.proofLinks = proofLinks;
    parent.allLinks = [...parent.bodyLinks, ...proofLinks];
  }

  return { contexts, allAnchors };
};
