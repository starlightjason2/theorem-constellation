
// ===========================================================================
// CSS-variable bridge
// ===========================================================================
// Cytoscape's stylesheet API is JS-only — it doesn't read real CSS rules.
// Instead of hard-coding values here, we read CSS custom properties (declared
// on `.tc-graph-view` in styles.css) and forward them into cytoscape's
// style/layout objects. styles.css remains the single source of truth.

import cytoscape from "cytoscape";
import { App } from "obsidian";
import { readFrontmatter } from "./helpers";

/**
 * Read a CSS custom property off `host` (or its closest ancestor that defines
 * it). Falls back to the document body if `host` hasn't been mounted yet.
 */
export const cssVar = (host: Element | null, name: string, fallback = ''): string => {
    const computed = getComputedStyle(host ?? document.body);
    return computed.getPropertyValue(name).trim() || fallback;
};/** Read a CSS custom property and parse it as a number. */
export const cssNum = (host: Element | null, name: string, fallback: number): number => {
    const raw = cssVar(host, name);
    // Strip a trailing `px`/whitespace; numeric-looking tokens parse as floats.
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : fallback;
};
/**
 * Build the cytoscape stylesheet by translating CSS custom properties on the
 * graph view's root element into cytoscape's style spec. All visual values
 * come from styles.css; this function only does the JS↔CSS plumbing.
 */
export const buildCytoscapeStyles = (host: Element | null): cytoscape.StylesheetStyle[] => [
    // Nodes are invisible boxes used purely as layout anchors. The visible
    // content is a React/markdown overlay (`MarkdownNodeOverlay`) positioned
    // to match each node's rendered position. Sized via CSS vars so the COSE
    // layout reserves enough room for the markdown bubbles.
    {
        selector: 'node',
        style: {
            label: '',
            'background-opacity': 0,
            'border-opacity': 0,
            shape: 'round-rectangle',
            width: cssNum(host, '--tc-node-width', 240),
            height: cssNum(host, '--tc-node-height', 140),
        },
    },
    {
        selector: 'edge',
        style: {
            width: cssNum(host, '--tc-edge-width', 3),
            'line-color': cssVar(host, '--tc-edge-color'),
            'line-opacity': cssNum(host, '--tc-edge-opacity', 0.7),
            'target-arrow-color': cssVar(host, '--tc-edge-color'),
            'target-arrow-shape': 'triangle',
            'arrow-scale': cssNum(host, '--tc-edge-arrow-scale', 1.3),
            'curve-style': 'bezier',
            'control-point-step-size': cssNum(host, '--tc-edge-control-step', 60),
        },
    },
    {
        selector: 'edge:selected',
        style: {
            width: cssNum(host, '--tc-select-edge-width', 5),
            'line-color': cssVar(host, '--tc-select-color'),
            'line-opacity': 1,
            'target-arrow-color': cssVar(host, '--tc-select-color'),
        },
    },
];
// ===========================================================================
// Frontmatter-driven coloring
// ===========================================================================
// Minimal Bases integration: every callout inherits its source file's
// frontmatter via `app.metadataCache`. The user picks one property from
// the toolbar, and we hash each node's value into a stable HSL color.
/**
 * Deterministic HSL from any frontmatter value. Same input → same hue,
 * so a node tagged `module: classical` always lands on the same color
 * across renders, and across runs.
 */
export const hashToHsl = (value: unknown): string => {
    const s = String(value);
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    // Fixed saturation/lightness keeps the palette legible against the canvas.
    return `hsl(${h % 360}, 60%, 55%)`;
};
/**
 * For each cytoscape node, look up its source file's value of `property`
 * and stamp `data.color` accordingly. Passing `null` clears the coloring
 * (the `node[color]` style rule disengages and defaults take over).
 *
 * `cy.batch()` defers style re-evaluation so the whole graph repaints once
 * at the end instead of N times. The diagnostic log makes "I picked a
 * property and nothing happened" easy to triage — if `colored` is 0 or 1,
 * the property is empty on most files (data issue, not code issue).
 */
export const applyNodeColors = (
    cy: cytoscape.Core,
    app: App,
    property: string | null
): void => {
    let colored = 0;
    cy.batch(() => {
        cy.nodes().forEach((node) => {
            if (!property) {
                node.removeData('color');
                return;
            }
            const fm = readFrontmatter(app, node.data('abs') as string);
            const value = fm?.[property];
            if (!value) {
                node.removeData('color');
            } else {
                node.data('color', hashToHsl(value));
                colored++;
            }
        });
    });
    console.info(
        '[Theorem Constellation] colored',
        colored, '/', cy.nodes().length,
        'nodes by', property ?? '(none)',
    );
};

