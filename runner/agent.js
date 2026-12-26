import { runCommand } from "./command.js";
import { tail } from "./helpers.js";
import { verdictJsonSchema } from "./verdict.js";

const AGENT_TIMEOUT_MS = 600_000;

export function agentArgs() {
  return [
    "-p",
    "--model", "claude-opus-5-5",
    "--effort", "medium",
    "--output-format", "json",
    "--json-schema", JSON.stringify(verdictJsonSchema()),
    "--tools", "Read,Edit,Write,Glob,Grep,Skill",
    "--setting-sources", "project",
    "--permission-mode", "acceptEdits",
    "--strict-mcp-config",
    "--no-session-persistence",
  ];
}

/**
 * Resolves `{ verdict, raw }`; `verdict` is `raw.structured_output` and may be undefined
 * (e.g. `is_error: true`, `subtype: "error_max_structured_output_retries"` — left to the caller).
 * Rejects when claude exits non-zero (even with JSON on stdout), when stdout is not JSON,
 * or when `run` rejects (start failure, timeout).
 */
export async function runAgent(prompt, { cwd, timeoutMs = AGENT_TIMEOUT_MS, run = runCommand } = {}) {
  const { code, signal, stdout, stderr } = await run("claude", agentArgs(), { cwd, input: prompt, timeoutMs });

  let raw;
  let problem;

  if (code !== 0) {
    problem = `exited with ${code ?? signal}`;
  } else {
    try {
      raw = JSON.parse(stdout);
    } catch {
      problem = "stdout is not JSON";
    }
  }

  if (problem) throw new Error(`claude ${problem}\nstderr: ${tail(stderr)}\nstdout: ${tail(stdout)}`);

  return { verdict: raw.structured_output, raw };
}
