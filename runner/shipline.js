// The ship line format from AGENTS.md, in one place:
//   #<issue> · <verb> · live: ✓|✗ · open risks: <issue id + who reads it> | none
import { VERBS } from "./verbs.js";

const SHIP_LINE = new RegExp(`^#(\\d+) · (${VERBS.join("|")}) · `);

// AGENTS.md defines one risk per line and no separator for several. "; " is our prediction of what the
// course parser splits on; a risk that contains ";" is rejected so a split can never be ambiguous.
const RISK_SEPARATOR = "; ";
const RISK = /^#\d+ [^;\r\n]+$/;

// Verbs that can never be live: ✓ — asked, declined and closed change nothing on the live address;
// waiting's change is deployed but held back until its condition is met (AGENTS.md).
const NEVER_LIVE = new Set(["asked", "declined", "closed", "waiting"]);

/**
 * Builds one ship line in the AGENTS.md format. Throws when the input does not fit it.
 * @param {{ n: number, verb: string, live: boolean, risks: string[] }} shipLine
 * @returns {string}
 */
export function formatShipLine({ n, verb, live, risks }) {
  if (!Number.isInteger(n) || n < 1) throw new Error(`ship line: n must be a positive integer, got ${JSON.stringify(n)}`);
  if (!VERBS.includes(verb)) throw new Error(`ship line: verb must be one of ${VERBS.join(", ")}, got ${JSON.stringify(verb)}`);
  if (typeof live !== "boolean") throw new Error(`ship line: live must be a boolean, got ${JSON.stringify(live)}`);
  if (live && NEVER_LIVE.has(verb)) throw new Error(`ship line: live cannot be true for verb ${verb}`);
  if (!Array.isArray(risks)) throw new Error(`ship line: risks must be an array, got ${JSON.stringify(risks)}`);
  for (const risk of risks) {
    if (typeof risk !== "string" || !RISK.test(risk)) {
      throw new Error(`ship line: each risk must be "#<issue> <reader>" without ";" or a line break, got ${JSON.stringify(risk)}`);
    }
  }

  const openRisks = risks.length === 0 ? "none" : risks.join(RISK_SEPARATOR);
  return `#${n} · ${verb} · live: ${live ? "✓" : "✗"} · open risks: ${openRisks}`;
}

const reportToStderr = (line) => console.error(`shiplog: skipped unparseable line: ${line}`);

/**
 * Reads the text of `GET /shiplog` into issue number -> verb of its newest line.
 * Never throws: an unparseable line is skipped and passed to `onInvalidLine`.
 * @param {string} text
 * @param {{ onInvalidLine?: (line: string) => void }} [options]
 * @returns {Map<number, string>}
 */
export function parseShiplog(text, { onInvalidLine = reportToStderr } = {}) {
  const verbsByIssue = new Map();

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line === "") continue;

    const match = SHIP_LINE.exec(line);
    if (match === null) {
      onInvalidLine(line);
      continue;
    }

    verbsByIssue.set(Number(match[1]), match[2]);
  }

  return verbsByIssue;
}
