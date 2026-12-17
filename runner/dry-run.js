// Dry run of one agent attempt against a fixture issue: `node runner/dry-run.js <fixture.json>`.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runAgent } from "./agent.js";
import { buildAgentPrompt } from "./prompt.js";
import { validateVerdict } from "./verdict.js";

const fixturePath = process.argv[2];
if (!fixturePath) {
  console.error("usage: node runner/dry-run.js <fixture.json>");
  process.exit(2);
}

// A fixture is either `{ issue, records }` or a bare issue (then no records).
const fixture = JSON.parse(await readFile(fixturePath, "utf8"));
const context = "issue" in fixture ? fixture : { issue: fixture, records: [] };
const repo = fileURLToPath(new URL("..", import.meta.url));

const DRY_RUN_HEADER = `This is a DRY RUN. Do NOT edit, write or create any files. Only read and judge.`;
const prompt = `${DRY_RUN_HEADER}\n\n${buildAgentPrompt(context)}`;

const { verdict, raw } = await runAgent(prompt, { cwd: repo });
console.log("subtype:", raw.subtype);
console.log("is_error:", raw.is_error);
console.log("structured_output:", JSON.stringify(verdict, null, 2));

const result = validateVerdict(verdict);
if (result.ok) {
  console.log("validateVerdict: ok");
} else {
  console.log("validateVerdict: not ok");
  for (const e of result.errors) console.log("  -", e);
  process.exit(1);
}
