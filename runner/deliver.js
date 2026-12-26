// Delivery path for a validated shipped/waiting verdict:
// scope check -> node --test -> deploy (src/ changed only) -> live check -> commit.
// A failure saves the agent's diff to .runner-logs/attempts, discards it, and redeploys HEAD once
// when a deploy had started. discardAttempt does the same save and discard, without any deploy, for an
// attempt that never reaches deliver (agent timeout, invalid verdict, verdict without a build).
// A liveCheck path may carry {id}: the live check fills in the first incident production has.
// This module never talks to the tracker.
//
// Precondition: the working tree is clean when the agent starts, so every changed path is the agent's.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runCommand } from "./command.js";
import { tail } from "./helpers.js";

const ALLOWED_DIRS = ["src/", "test/"];
const ALLOWED_FILES = ["contract/api.md"];
const CONTRACT = "contract/api.md";
const INCIDENT_FIELDS = ["id", "openedAt", "service", "status", "summary"]; // contract/api.md, sorted
const ID_PLACEHOLDER = "{id}"; // in liveCheck.path

const TEST_TIMEOUT_MS = 120_000;
const DEPLOY_TIMEOUT_MS = 150_000;
const FETCH_TIMEOUT_MS = 15_000;

const ATTEMPTS_DIR = ".runner-logs/attempts";

/** Paths an agent may not change. */
export function findOutOfScope(paths) {
  return paths.filter((p) => !ALLOWED_FILES.includes(p) && !ALLOWED_DIRS.some((dir) => p.startsWith(dir)));
}

/** The liveCheck URL on the live address; throws when the path could leave its origin. */
export function buildLiveUrl(liveBaseUrl, path) {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new Error(`liveCheck path ${JSON.stringify(path)} is not a path on the live address`);
  }

  const base = new URL(liveBaseUrl);
  const url = new URL(path, base);

  if (url.origin !== base.origin) {
    throw new Error(`liveCheck path ${JSON.stringify(path)} leaves ${base.origin}`);
  }

  return url.href;
}

/**
 * `deliver` never rejects. `success` tells a finished delivery from a failed one; `live` is false for a
 * successful `waiting` too. `patchPath` is repo-relative and set only when this call wrote the patch, even if
 * the cleanup after it failed.
 *
 * `discardAttempt` saves and discards every changed path, in scope or not. It rejects when a step fails: the
 * tree may still be dirty. `patchPath` is undefined when nothing was changed.
 *
 * @param {{ repo: string, liveBaseUrl: string, run?: typeof runCommand, fetch?: typeof globalThis.fetch }} deps
 * @returns {{
 *   deliver: (input: { issue: { n: number, title: string }, verdict: object, attempt: number }) => Promise<{ success: boolean, live: boolean, reason: string, patchPath?: string }>,
 *   discardAttempt: (input: { issue: { n: number }, attempt: number, reason: string }) => Promise<{ patchPath?: string }>,
 * }}
 */
export function createDeliveryPipeline({ repo, liveBaseUrl, run = runCommand, fetch = globalThis.fetch }) {
  const wrangler = join(repo, "node_modules", "wrangler", "bin", "wrangler.js");
  const sh = (cmd, args, timeoutMs) => run(cmd, args, { cwd: repo, timeoutMs });

  async function changedPaths() {
    const { code, stdout, stderr } = await sh("git", ["status", "--porcelain=v1", "-uall", "-z"]);

    if (code !== 0) throw new Error(`git status failed: ${tail(stderr)}`);

    return parsePorcelainZ(stdout);
  }

  function checkScope(paths) {
    const outOfScope = findOutOfScope(paths);

    if (outOfScope.length > 0) {
      throw new Error(`changed outside src/, test/, contract/api.md: ${outOfScope.join(", ")}`);
    }
  }

  async function runTests() {
    const { code, stdout, stderr } = await sh(process.execPath, ["--test"], TEST_TIMEOUT_MS);

    if (code !== 0) throw new Error(`node --test failed (exit ${code}):\n${tail(stdout + stderr)}`);
  }

  async function deploy() {
    const args = [wrangler, "deploy", "--env", "production"];
    const { code, stdout, stderr } = await sh(process.execPath, args, DEPLOY_TIMEOUT_MS);

    if (code !== 0) throw new Error(`deploy failed (exit ${code}):\n${tail(stdout + stderr)}`);
  }

  async function fetchLive(path) {
    const response = await fetch(buildLiveUrl(liveBaseUrl, path), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });

    return { status: response.status, body: await response.text() };
  }

  /** The live incidents; `label` opens every error message, so it says which check needed them. */
  async function fetchIncidents(label) {
    const { status, body } = await fetchLive("/incidents");

    if (status !== 200) throw new Error(`${label}: /incidents answered ${status}: ${tail(body)}`);

    let incidents;
    try {
      ({ incidents } = JSON.parse(body));
    } catch {
      throw new Error(`${label}: /incidents is not JSON: ${tail(body)}`);
    }

    if (!Array.isArray(incidents)) throw new Error(`${label}: /incidents has no incidents array`);

    return incidents;
  }

  // The agent cannot know a production id. Resolved before buildLiveUrl, because new URL encodes the braces.
  async function resolveIncidentId(path) {
    if (!path.includes(ID_PLACEHOLDER)) return path;

    const label = `live check ${path}`;
    const incidents = await fetchIncidents(label);

    if (incidents.length === 0) throw new Error(`${label}: /incidents has no incident to take an id from`);

    const id = incidents[0]?.id;

    if (typeof id !== "string" || id === "") throw new Error(`${label}: the first incident has no usable id`);

    return path.replaceAll(ID_PLACEHOLDER, () => encodeURIComponent(id)); // a function: "$" in an id stays literal
  }

  // Regression guard: /incidents still carries exactly the contract's fields.
  async function checkIncidentFields() {
    const incidents = await fetchIncidents("contract check");
    const expected = INCIDENT_FIELDS.join(",");
    const bad = incidents.find((i) => Object.keys(i ?? {}).sort().join(",") !== expected);

    if (bad !== undefined) {
      throw new Error(`contract check: incident fields ${Object.keys(bad ?? {}).sort().join(",")} differ from ${expected}`);
    }
  }

  async function runLiveCheck(liveCheck, contractChanged) {
    const path = await resolveIncidentId(liveCheck.path);
    const { status, body } = await fetchLive(path);

    if (status !== liveCheck.expectStatus) {
      throw new Error(`live check ${path} answered ${status}, expected ${liveCheck.expectStatus}: ${tail(body)}`);
    }

    const missing = liveCheck.expectBodyIncludes.filter((s) => !body.includes(s));

    if (missing.length > 0) {
      throw new Error(`live check ${path} body lacks ${missing.map((s) => JSON.stringify(s)).join(", ")}`);
    }

    if (!contractChanged) await checkIncidentFields();
  }

  async function commit({ issue, verdict }, paths) {
    await git(["add", "-A", "--", ...paths]);

    const subject = `#${issue.n} ${verdict.verb}: ${issue.title}`;
    const body = `Files: ${paths.join(", ")}\nLive check: ${verdict.liveCheck.describe}`;

    await git(["commit", "-m", subject, "-m", body]);
  }

  async function savePatch(name, paths) {
    await git(["add", "-A", "--", ...paths]);
    const { stdout: patch } = await git(["diff", "--cached", "--binary", "--", ...paths]);
    const patchPath = `${ATTEMPTS_DIR}/${name}.patch`;

    await mkdir(join(repo, ATTEMPTS_DIR), { recursive: true });
    await writeFile(join(repo, patchPath), patch, "utf8");

    return patchPath;
  }

  async function saveNote(name, { issue, attempt, reason }, paths) {
    const note = `# Issue #${issue.n}, attempt ${attempt}\n\nFailed: ${reason}\n\nChanged: ${paths.join(", ")}\n`;

    await writeFile(join(repo, ATTEMPTS_DIR, `${name}.md`), note, "utf8");
  }

  async function restore(paths) {
    await git(["restore", "--source=HEAD", "--staged", "--worktree", "--", ...paths]);
  }

  async function saveAndDiscard(attemptInfo, paths) {
    if (paths.length === 0) return {};

    const name = `${attemptInfo.issue.n}-${attemptInfo.attempt}`;
    let patchPath;

    try {
      patchPath = await savePatch(name, paths);
      await saveNote(name, attemptInfo, paths);
      await restore(paths);
    } catch (error) {
      return { patchPath, error };
    }

    return { patchPath };
  }

  async function git(args) {
    const result = await sh("git", args);

    if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${tail(result.stderr)}`);

    return result;
  }

  async function fail(attemptInfo, paths, deployStarted) {
    const { reason } = attemptInfo;
    const { patchPath, error } = await saveAndDiscard(attemptInfo, paths);
    const failure = (text) => ({ success: false, live: false, reason: text, patchPath });

    if (error) return failure(`${reason}\ncleanup failed: ${error.message}`);
    if (!deployStarted) return failure(reason);

    try {
      await deploy();
      return failure(`${reason}\nredeployed HEAD`);
    } catch (err) {
      return failure(`${reason}\nredeploy of HEAD failed, production may run the failed change: ${err.message}`);
    }
  }

  async function deliver({ issue, verdict, attempt }) {
    let paths = [];
    let deployStarted = false;

    try {
      paths = await changedPaths();

      // Nothing to build, e.g. a restart after the commit but before the ship line: prove it live, change nothing.
      if (paths.length === 0) {
        await runLiveCheck(verdict.liveCheck, false);
        return outcome(verdict, "no change to deliver, live check passed");
      }

      checkScope(paths);

      await runTests();

      if (paths.some((p) => p.startsWith("src/"))) {
        deployStarted = true;
        await deploy();
      }

      await runLiveCheck(verdict.liveCheck, paths.includes(CONTRACT));
      await commit({ issue, verdict }, paths);
    } catch (err) {
      return fail({ issue, attempt, reason: err.message }, paths, deployStarted);
    }

    return outcome(verdict, "tests passed, live check passed, committed");
  }

  async function discardAttempt({ issue, attempt, reason }) {
    const { patchPath, error } = await saveAndDiscard({ issue, attempt, reason }, await changedPaths());

    if (error) throw error;

    return { patchPath };
  }

  return { deliver, discardAttempt };
}

function outcome(verdict, reason) {
  if (verdict.verb === "waiting") {
    return { success: true, live: false, reason: `waiting: ${reason}; held back until its condition is met` };
  }

  return { success: true, live: true, reason };
}

/** `git status --porcelain=v1 -z`: "XY path\0", renames and copies add "\0origPath". Returns current paths. */
function parsePorcelainZ(stdout) {
  const entries = stdout.split("\0").filter(Boolean);
  const paths = [];

  for (let i = 0; i < entries.length; i++) {
    const status = entries[i].slice(0, 2);
    paths.push(entries[i].slice(3));

    if (status[0] === "R" || status[0] === "C") paths.push(entries[++i]); // the source path changed too
  }

  return paths;
}
