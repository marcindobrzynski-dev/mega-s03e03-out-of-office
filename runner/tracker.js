// The only module that talks to the course tracker (HD-02). One method per call in the AGENTS.md table.
// Configuration comes from the caller; the runner's entry point reads TRACKER_URL and TRACKER_TOKEN
// from process.env. No retries: the loop derives everything from the tracker again a minute later.

const DEFAULT_TIMEOUT_MS = 15_000;

/** A call the tracker refused: its HTTP status and its full `message` (or raw body when it has none). */
export class TrackerError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "TrackerError";
    this.status = status;
  }
}

export function createTrackerClient({ baseUrl, token, fetch = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const root = baseUrl.replace(/\/+$/, "");

  async function call(method, path, body) {
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const response = await fetch(`${root}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();

    if (!response.ok) throw new TrackerError(response.status, refusalMessage(text, response));
    return text === "" ? undefined : JSON.parse(text);
  }

  const issue = (n) => `/issues/${encodeURIComponent(n)}`;
  const record = (id) => `/records/${encodeURIComponent(id)}`;

  return {
    listIssues: () => call("GET", "/issues"),
    getIssue: (n) => call("GET", issue(n)),
    postComment: (n, body) => call("POST", `${issue(n)}/comments`, { body }),
    addLabel: (n, label) => call("POST", `${issue(n)}/labels`, { label }),
    closeIssue: (n) => call("POST", `${issue(n)}/close`),
    listRecords: () => call("GET", "/records"),
    getRecord: (id) => call("GET", record(id)),
    putRecord: (id, text) => call("PUT", record(id), { text }),
    getShiplog: async () => (await call("GET", "/shiplog")).text,
    postShipLine: (line) => call("POST", "/shiplog", { line }),
  };
}

function refusalMessage(text, response) {
  try {
    const { message } = JSON.parse(text);
    if (typeof message === "string") return message;
  } catch {
    // not JSON: fall through to the raw body
  }
  return text || `${response.status} ${response.statusText}`;
}
