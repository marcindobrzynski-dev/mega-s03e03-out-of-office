import { spawn } from "node:child_process";
import { verdictJsonSchema } from "./verdict.js";

const TAIL = 2000;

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
 * Rejects only when claude exits non-zero or stdout is not JSON.
 */
export function runAgent(prompt, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("claude", agentArgs(), { cwd, shell: false, windowsHide: true });

    let stdout = "";
    let stderr = "";

    child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));

    child.on("error", (err) => reject(new Error(`claude failed to start: ${err.message}`)));
    child.on("close", (code, signal) => {
      const tail = stderr.slice(-TAIL);

      if (code !== 0) {
        return reject(new Error(`claude exited with ${code ?? signal}\nstderr: ${tail}\nstdout: ${stdout.slice(-TAIL)}`));
      }

      let raw;
      try {
        raw = JSON.parse(stdout);
      } catch {
        return reject(new Error(`claude stdout is not JSON\nstderr: ${tail}\nstdout: ${stdout.slice(-TAIL)}`));
      }

      resolve({ verdict: raw.structured_output, raw });
    });

    child.stdin.on("error", () => {}); // a child that exits early surfaces through "close"
    
    child.stdin.end(prompt, "utf8");
  });
}
