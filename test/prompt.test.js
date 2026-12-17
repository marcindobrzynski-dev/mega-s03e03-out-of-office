import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { buildAgentPrompt, TRIAGE_SKILL } from "../runner/prompt.js";
import { agentArgs } from "../runner/agent.js";

const repo = new URL("..", import.meta.url);
const fixture = JSON.parse(await readFile(new URL("fixtures/issue-answered.json", import.meta.url), "utf8"));
const prompt = buildAgentPrompt(fixture);

const between = (open, close) => prompt.slice(prompt.indexOf(open), prompt.indexOf(close));

test("the prompt carries the issue and its whole thread inside <issue>", () => {
  const issuePart = between("<issue>", "</issue>");
  assert.deepEqual(JSON.parse(issuePart.slice("<issue>".length)), fixture.issue);
  assert.ok(issuePart.includes("/answer 2"));
});

test("the prompt carries every record as id, status and text inside <records>", () => {
  const recordsPart = between("<records>", "</records>");
  const records = JSON.parse(recordsPart.slice("<records>".length));
  assert.deepEqual(
    records,
    fixture.records.map(({ id, status, text }) => ({ id, status, text })),
  );
});

test("the prompt names the triage skill and the skill exists, also through .claude/skills", async () => {
  assert.ok(prompt.includes(`\`${TRIAGE_SKILL}\` skill`));
  for (const root of [".agents/skills", ".claude/skills"]) {
    const skill = new URL(`${root}/${TRIAGE_SKILL}/SKILL.md`, repo);
    assert.ok((await stat(skill)).isFile(), `${root}/${TRIAGE_SKILL}/SKILL.md`);
  }
});

test("the agent can load project skills and only project settings", () => {
  const args = agentArgs();
  assert.ok(args[args.indexOf("--tools") + 1].split(",").includes("Skill"));
  assert.equal(args[args.indexOf("--setting-sources") + 1], "project");
});
