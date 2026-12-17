import { test } from "node:test";
import assert from "node:assert/strict";
import { parseShiplog } from "../runner/shipline.js";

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
