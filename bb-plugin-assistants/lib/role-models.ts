import { z } from "zod";

export const roleLabels = {
  oracle: "Oracle", complex: "Complex", workhorse: "Workhorse", qa: "QA & computer use",
  first: "Reviewer 1", second: "Reviewer 2", shape: "Shape", comment: "Comment",
};
export type Role = keyof typeof roleLabels;
export const roles = Object.keys(roleLabels) as Role[];

export const choice = z.object({
  providerId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/),
  model: z.string().min(1).max(256).regex(/^[^\s|\x00-\x1f]+$/),
  reasoningLevel: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),
  serviceTier: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/).optional(),
}).strict();

const role = z.enum(roles as [Role, ...Role[]]);
export const roleChoices = z.record(role, choice);
export const modelSettings = z.object({
  revision: z.number().int().nonnegative(),
  defaults: roleChoices,
  overrides: z.record(z.string().regex(/^[^:\s]+:[^/\\]+$/), z.partialRecord(role, choice)),
}).strict();

export type ModelSettings = z.infer<typeof modelSettings>;
export type Choice = z.infer<typeof choice>;

export function choicesFor(settings: ModelSettings, identity: string | null) {
  return { ...settings.defaults, ...(identity && settings.overrides[identity]) };
}
