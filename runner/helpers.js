// Small helpers shared by runner modules.

const TAIL = 2000;

/** The last `TAIL` characters of `text`, with a leading "…" when it was cut. Keeps error messages short. */
export function tail(text) {
  return text.length > TAIL ? `…${text.slice(-TAIL)}` : text;
}
