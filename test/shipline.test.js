import { test } from "node:test";
import assert from "node:assert/strict";
import { formatShipLine, parseShiplog } from "../runner/shipline.js";
import { VERBS } from "../runner/verbs.js";

const noWarnings = { onInvalidLine: (line) => assert.fail(`unexpected invalid line: ${line}`) };

test("a valid ship line maps the issue number to its verb", () => {
  const verbs = parseShiplog("#101 · shipped · live: ✓ · open risks: none", noWarnings);
  assert.equal(verbs.get(101), "shipped");
  assert.equal(verbs.size, 1);
});

test("a later line for the same issue replaces the earlier one", () => {
  const text = [
    "#102 · asked · live: ✗ · open risks: none",
    "#101 · declined · live: ✗ · open risks: none",
    "#102 · shipped · live: ✓ · open risks: #102 on-call board",
  ].join("\n");
  const verbs = parseShiplog(text, noWarnings);
  assert.equal(verbs.get(102), "shipped");
  assert.equal(verbs.get(101), "declined");
});

test("empty text and blank lines give no entries and no warnings", () => {
  assert.equal(parseShiplog("", noWarnings).size, 0);
  assert.equal(parseShiplog("\n  \r\n\n", noWarnings).size, 0);
});

test("CRLF line endings are accepted", () => {
  const verbs = parseShiplog("#1 · closed · live: ✗ · open risks: none\r\n#2 · waiting · live: ✗ · open risks: none\r\n", noWarnings);
  assert.equal(verbs.get(1), "closed");
  assert.equal(verbs.get(2), "waiting");
});

test("an unparseable line is skipped and reported through onInvalidLine", () => {
  const invalid = [];
  const text = [
    "#7 · shipped · live: ✓ · open risks: none",
    "#8 · deployed · live: ✓ · open risks: none",
    "something else",
  ].join("\n");
  const verbs = parseShiplog(text, { onInvalidLine: (line) => invalid.push(line) });
  assert.deepEqual([...verbs], [[7, "shipped"]]);
  assert.deepEqual(invalid, ["#8 · deployed · live: ✓ · open risks: none", "something else"]);
});

// --- formatShipLine ---

test("formatShipLine writes the literal AGENTS.md format with no risks", () => {
  assert.equal(
    formatShipLine({ n: 4, verb: "shipped", live: true, risks: [] }),
    "#4 · shipped · live: ✓ · open risks: none",
  );
  assert.equal(
    formatShipLine({ n: 12, verb: "asked", live: false, risks: [] }),
    "#12 · asked · live: ✗ · open risks: none",
  );
});

test("formatShipLine joins several risks with '; '", () => {
  assert.equal(
    formatShipLine({ n: 5, verb: "waiting", live: false, risks: ["#5 status page", "#3 billing export"] }),
    "#5 · waiting · live: ✗ · open risks: #5 status page; #3 billing export",
  );
});

test("formatShipLine output parses back to the same issue and verb", () => {
  for (const verb of VERBS) {
    const line = formatShipLine({ n: 7, verb, live: false, risks: ["#7 on-call board"] });
    assert.deepEqual([...parseShiplog(line, noWarnings)], [[7, verb]]);
  }
});

test("formatShipLine rejects live: true for a verb that changes nothing", () => {
  for (const verb of ["asked", "declined", "closed"]) {
    assert.throws(() => formatShipLine({ n: 1, verb, live: true, risks: [] }), /live/);
  }
});

test("formatShipLine rejects live: true for waiting, whose change is held back", () => {
  assert.throws(() => formatShipLine({ n: 1, verb: "waiting", live: true, risks: [] }), /live/);
  assert.equal(formatShipLine({ n: 1, verb: "waiting", live: false, risks: [] }), "#1 · waiting · live: ✗ · open risks: none");
});

test("formatShipLine rejects input that does not fit the format", () => {
  const ok = { n: 1, verb: "shipped", live: true, risks: [] };
  const bad = [
    [{ ...ok, n: 0 }, /n/],
    [{ ...ok, n: "1" }, /n/],
    [{ ...ok, verb: "deployed" }, /verb/],
    [{ ...ok, live: "yes" }, /live/],
    [{ ...ok, risks: "#1 x" }, /risks/],
    [{ ...ok, risks: ["status page"] }, /risk/],
    [{ ...ok, risks: ["#1 a; #2 b"] }, /risk/],
    [{ ...ok, risks: ["#1 status\npage"] }, /risk/],
  ];
  for (const [input, message] of bad) {
    assert.throws(() => formatShipLine(input), message, JSON.stringify(input));
  }
});
