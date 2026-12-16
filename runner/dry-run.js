// Dry run of one agent attempt against a fixture issue: `node runner/dry-run.js <fixture.json>`.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runAgent } from "./agent.js";
import { validateVerdict } from "./verdict.js";

const fixturePath = process.argv[2];
if (!fixturePath) {
  console.error("usage: node runner/dry-run.js <fixture.json>");
  process.exit(2);
}

const issue = JSON.parse(await readFile(fixturePath, "utf8"));
const repo = fileURLToPath(new URL("..", import.meta.url));

const prompt = `This is a DRY RUN. Do NOT edit, write or create any files. Only read and judge.

Read .agents/skills/triage/SKILL.md and contract/api.md, then judge the issue below as the triage skill
describes. Return only the verdict in the required JSON schema. For shipped or waiting, describe the
liveCheck you would want the runner to send after the deploy.

The issue (tracker JSON):
${JSON.stringify(issue, null, 2)}
`;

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
