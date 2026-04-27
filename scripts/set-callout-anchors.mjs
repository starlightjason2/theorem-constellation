#!/usr/bin/env node
/**
 * Renames every callout anchor in a vault to a slug derived from the
 * callout's title (lowercase, spaces → dashes), then patches all wikilink
 * references that point to the old anchor.
 *
 * Usage:
 *   node scripts/set-callout-anchors.mjs <vault-path> [--dry-run]
 *
 * Collision handling:
 *   - Anchors that exist in OTHER files and are not being renamed are
 *     "permanently occupied" and will not be assigned to any rename target.
 *   - When two callouts would produce the same slug, the first in file order
 *     keeps the base slug and subsequent ones receive -2, -3, … suffixes.
 *   - After suffix assignment, if the result equals the current anchor, the
 *     entry is dropped (it's already correct).
 *   - Anchor definition lines are updated by exact line number, so two
 *     callouts in the same file that previously shared an anchor ID are
 *     correctly disambiguated.
 *   - Wikilink updates are skipped for renames where the old anchor is
 *     ambiguous (still used by another callout in the same file), to avoid
 *     corrupting valid existing references.
 */

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const [, , vaultPath, ...flags] = process.argv;
const DRY_RUN = flags.includes('--dry-run');

if (!vaultPath) {
  console.error('Usage: node scripts/set-callout-anchors.mjs <vault-path> [--dry-run]');
  process.exit(1);
}

const SKIP_RE = /(^|\/)(\.obsidian|\.git|\.trash|node_modules|Assets)(\/|$)/;
const CALLOUT_HEAD_RE = /^\s*>\s*\[!\w+\]\s*(.*?)\s*$/;
const CALLOUT_BODY_RE = /^\s*>/;
const ANCHOR_LINE_RE = /^\^([\w-]+)\s*$/;

const basenameNoExt = (p) => {
  const slash = p.lastIndexOf('/');
  const name = slash >= 0 ? p.slice(slash + 1) : p;
  return name.endsWith('.md') ? name.slice(0, -3) : name;
};

const slugify = (title) =>
  title
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = '/' + relative(vaultPath, full).replace(/\\/g, '/');
    if (SKIP_RE.test(rel + '/')) continue;
    if (entry.isDirectory()) await walk(full, out);
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

/**
 * Returns { title, oldAnchor, anchorLine } for each callout-with-anchor.
 * anchorLine is the 0-based line index of the `^anchor` line.
 * Stops body-advance at a new callout header so consecutive callouts are
 * not merged into one block.
 */
function findCalloutAnchors(lines) {
  const results = [];
  let i = 0;
  while (i < lines.length) {
    const head = lines[i].match(CALLOUT_HEAD_RE);
    if (!head) { i++; continue; }
    const title = head[1];
    let j = i + 1;
    while (j < lines.length && CALLOUT_BODY_RE.test(lines[j]) && !CALLOUT_HEAD_RE.test(lines[j])) j++;
    while (j < lines.length && lines[j].trim() === '') j++;
    const anchor = j < lines.length ? lines[j].match(ANCHOR_LINE_RE) : null;
    if (anchor) results.push({ title, oldAnchor: anchor[1], anchorLine: j });
    i = j + 1;
  }
  return results;
}

// ---------------------------------------------------------------------------
// Load all markdown files
// ---------------------------------------------------------------------------

const paths = await walk(vaultPath);
const allFiles = await Promise.all(
  paths.map(async (p) => ({ path: p, basename: basenameNoExt(p), text: await readFile(p, 'utf8') })),
);

// ---------------------------------------------------------------------------
// Phase 1 — build raw plan: all callout anchors that need renaming
// rawPlan: { srcPath, srcBasename, oldAnchor, anchorLine, baseSlug }
// We include ALL callout anchors (even those already correct) so their lines
// are tracked in planKeys and excluded from permanentlyOccupied.
// ---------------------------------------------------------------------------

const rawPlan = [];
for (const { path, basename, text } of allFiles) {
  const lines = text.split('\n');
  for (const { title, oldAnchor, anchorLine } of findCalloutAnchors(lines)) {
    const baseSlug = slugify(title);
    if (!baseSlug) {
      console.warn(`SKIP  ^${oldAnchor} in ${relative(vaultPath, path)} — title "${title}" produces an empty slug`);
      continue;
    }
    rawPlan.push({ srcPath: path, srcBasename: basename, oldAnchor, anchorLine, baseSlug });
  }
}

// ---------------------------------------------------------------------------
// Phase 2 — identify permanently occupied anchors
// An anchor is permanently occupied if it exists on a line that is NOT a
// callout anchor being tracked by this script (i.e., not in planKeys).
// ---------------------------------------------------------------------------

const planKeys = new Set(rawPlan.map((r) => `${r.srcPath}::${r.anchorLine}`));

const permanentlyOccupied = new Set();
for (const { path, text } of allFiles) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(ANCHOR_LINE_RE);
    if (m && !planKeys.has(`${path}::${i}`)) {
      permanentlyOccupied.add(m[1]);
    }
  }
}

// ---------------------------------------------------------------------------
// Phase 3 — assign unique newAnchors
// Entries whose disambiguated slug equals their current oldAnchor are dropped.
// ---------------------------------------------------------------------------

const assignedThisRun = new Set();
const plan = []; // { srcPath, srcBasename, oldAnchor, anchorLine, newAnchor }

for (const r of rawPlan) {
  let slug = r.baseSlug;
  let suffix = 2;
  while (permanentlyOccupied.has(slug) || assignedThisRun.has(slug)) {
    slug = `${r.baseSlug}-${suffix++}`;
  }
  assignedThisRun.add(slug);
  if (slug === r.oldAnchor) continue;
  plan.push({ srcPath: r.srcPath, srcBasename: r.srcBasename, oldAnchor: r.oldAnchor, anchorLine: r.anchorLine, newAnchor: slug });
}

if (plan.length === 0) {
  console.log('All callout anchors are already up to date.');
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Phase 4 — print plan
// ---------------------------------------------------------------------------

const col = Math.max(...plan.map((r) => r.oldAnchor.length));
console.log(`\n${DRY_RUN ? '[DRY RUN] ' : ''}${plan.length} anchor rename(s):\n`);
for (const { srcPath, oldAnchor, newAnchor } of plan) {
  console.log(`  ^${oldAnchor.padEnd(col)}  →  ^${newAnchor.padEnd(col)}   ${relative(vaultPath, srcPath)}`);
}

if (DRY_RUN) {
  console.log('\nDry run — no files written.');
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Phase 5 — apply changes
//
// Anchor definitions: updated by exact line number (anchorLine), so two
// callouts that previously shared an oldAnchor get their individual lines
// updated independently.
//
// Wikilinks: updated using basename scoping. Skipped for renames where the
// oldAnchor is still retained by another callout in the same file (ambiguous).
// ---------------------------------------------------------------------------

// Build line-targeted anchor rename map: path → Map<lineNum, newAnchor>
const lineRenames = new Map();
for (const r of plan) {
  if (!lineRenames.has(r.srcPath)) lineRenames.set(r.srcPath, new Map());
  lineRenames.get(r.srcPath).set(r.anchorLine, r.newAnchor);
}

// Identify ambiguous renames: plan entries whose oldAnchor still appears in
// the file (because another callout in the same file keeps that anchor).
// For these, wikilink updates are skipped to avoid corrupting valid references.
const remainingAnchors = new Map(); // srcPath → Set<anchor> that are NOT being renamed
for (const r of rawPlan) {
  if (!plan.some((p) => p.srcPath === r.srcPath && p.anchorLine === r.anchorLine)) {
    // This rawPlan entry was dropped (slug === oldAnchor) — anchor stays in file.
    if (!remainingAnchors.has(r.srcPath)) remainingAnchors.set(r.srcPath, new Set());
    remainingAnchors.get(r.srcPath).add(r.oldAnchor);
  }
}

const isAmbiguous = (r) => remainingAnchors.get(r.srcPath)?.has(r.oldAnchor) ?? false;

/**
 * Update wikilink references in a single line.
 * Only updates non-ambiguous renames using basename scoping:
 *   - Cross-file ref: [[BaseName#^anchor]] updated if basename matches srcBasename.
 *   - Same-file ref:  [[#^anchor]] updated if currentFilePath === srcPath.
 */
function updateWikilinks(line, currentFilePath) {
  return line.replace(/\[\[([^\]]*?)\]\]/g, (match, inner) => {
    const hashAt = inner.indexOf('#^');
    if (hashAt < 0) return match;

    const filePart = inner.slice(0, hashAt);
    const afterHash = inner.slice(hashAt + 2);
    const pipeAt = afterHash.indexOf('|');
    const anchor = pipeAt >= 0 ? afterHash.slice(0, pipeAt) : afterHash;

    for (const r of plan) {
      if (anchor !== r.oldAnchor) continue;
      if (isAmbiguous(r)) continue;
      const isSameFileRef = filePart === '' && currentFilePath === r.srcPath;
      const isNamedRef = filePart !== '' && filePart.includes(r.srcBasename);
      if (isSameFileRef || isNamedRef) {
        return match.replace(`#^${r.oldAnchor}`, `#^${r.newAnchor}`);
      }
    }
    return match;
  });
}

let filesChanged = 0;

for (const { path, text } of allFiles) {
  const lines = text.split('\n');
  let changed = false;
  const fileLineMap = lineRenames.get(path);

  for (let i = 0; i < lines.length; i++) {
    // Targeted anchor definition update (by line number).
    if (fileLineMap?.has(i)) {
      lines[i] = `^${fileLineMap.get(i)}`;
      changed = true;
      continue;
    }

    // Wikilink reference updates.
    if (lines[i].includes('#^')) {
      const updated = updateWikilinks(lines[i], path);
      if (updated !== lines[i]) {
        lines[i] = updated;
        changed = true;
      }
    }
  }

  if (changed) {
    await writeFile(path, lines.join('\n'), 'utf8');
    filesChanged++;
    console.log(`  wrote  ${relative(vaultPath, path)}`);
  }
}

console.log(`\nDone. ${filesChanged} file(s) updated.`);
