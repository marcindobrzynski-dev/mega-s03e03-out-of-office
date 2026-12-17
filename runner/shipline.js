// The ship line format from AGENTS.md, in one place:
//   #<issue> · <verb> · live: ✓|✗ · open risks: <issue id + who reads it> | none

const SHIP_LINE = /^#(\d+) · (asked|shipped|declined|closed|waiting) · /;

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
