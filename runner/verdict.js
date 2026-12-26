// The only boundary between the runner and the agent.
// The agent returns it as structured output; the runner validates it here before acting on it.
import * as z from "zod";
import { VERBS } from "./verbs.js";

const LiveCheckSchema = z
  .object({
    path: z
      .string()
      .refine((p) => p.startsWith("/"), { message: 'must start with "/"' })
      .describe(
        'Path on the live address, with query, no host. Starts with "/", e.g. "/incidents?since=2026-12-16". ' +
          '{id} is replaced with the id of an existing production incident, e.g. "/incidents/{id}"; use it instead of inventing an id.',
      ),
    expectStatus: z.number().int().describe("HTTP status the live answer must have, e.g. 200."),
    expectBodyIncludes: z
      .array(z.string())
      .describe("Substrings the live response body must contain."),
    describe: z.string().describe("One sentence: what this check proves."),
  })
  .describe("The request the runner sends to the live address after the deploy. Required for shipped and waiting.");

export const VerdictSchema = z
  .object({
    verb: z
      .enum(VERBS)
      .describe("What happens to the issue. Becomes the ship line verb."),
    comment: z
      .string()
      .describe("Issue comment for the requester: what you decided and why. For asked: numbered options, one per line, then your recommendation."),
    record: z
      .string()
      .optional()
      .describe("Full decision record text from decisions/TEMPLATE.md, with issue: and status set. Required for asked."),
    risks: z
      .array(z.string())
      .describe('Each affected reader as "#<issue> <reader>", e.g. "#4 status page". Empty when nobody is affected.'),
    liveCheck: LiveCheckSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.verb === "asked" && v.record === undefined) {
      ctx.addIssue({ code: "custom", path: ["record"], message: "required when verb is asked" });
    }
    if ((v.verb === "shipped" || v.verb === "waiting") && v.liveCheck === undefined) {
      ctx.addIssue({ code: "custom", path: ["liveCheck"], message: `required when verb is ${v.verb}` });
    }
  });

/** Never throws. Unknown keys are stripped from the returned verdict. */
export function validateVerdict(input) {
  const result = VerdictSchema.safeParse(input);
  if (result.success) return { ok: true, verdict: result.data };
  const errors = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
  return { ok: false, errors };
}

export function verdictJsonSchema() {
  const schema = z.toJSONSchema(VerdictSchema);
  delete schema.$schema;
  return schema;
}
