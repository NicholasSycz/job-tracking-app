/** Compiled into both the private Express API and the standalone stdio bridge. */
import { z } from "zod";

const status = z.enum(["INTERESTED", "APPLIED", "CODING_CHALLENGE", "INTERVIEWING", "OFFER", "REJECTED", "GHOSTED"]);
const period = z.enum(["HOURLY", "MONTHLY", "YEARLY"]);
const text = (limit: number) => z.string().trim().min(1).max(limit).regex(/^[^\0]*$/);
const label = text(200);
const posting = z.url({ protocol: /^https$/ }).max(2000).regex(/^[^\0]*$/);
const identity = {
  company: label, role: label, location: label.nullish(),
  link: posting.nullish(), originalUrl: posting.nullish(),
  externalJobId: label.nullish(), source: text(50).nullish(),
};
export const opportunity = z.strictObject({
  ...identity, description: text(10000).nullish(), country: text(100).nullish(),
  employmentType: text(100).nullish(), workMode: z.enum(["remote", "hybrid", "on-site"]).nullish(),
  salary: text(150).nullish(), salaryMin: z.number().nonnegative().max(Number.MAX_SAFE_INTEGER).nullish(),
  salaryMax: z.number().nonnegative().max(Number.MAX_SAFE_INTEGER).nullish(), salaryCurrency: z.string().regex(/^[A-Z]{3}$/).nullish(),
  salaryPeriod: period.nullish(), postedOn: z.iso.date().nullish(),
  requiredQualifications: text(3000).nullish(), preferredQualifications: text(3000).nullish(),
  recommendedResume: text(300).nullish(), qualificationGaps: text(2000).nullish(),
  fitAssessment: text(2000).nullish(), researchNotes: text(3000).nullish(),
});
export type Opportunity = z.infer<typeof opportunity>;

const paging = {
  company: label.optional(), role: label.optional(), link: posting.optional(), status: status.optional(),
  includeArchived: z.boolean().optional(), offset: z.int().min(0).max(1000000).optional(),
  limit: z.int().min(1).max(50).optional(),
};
const requestId = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional();
export const inputs = {
  search_applications: z.strictObject({ ...paging, query: text(500).optional() }),
  list_applications: z.strictObject(paging),
  get_application: z.strictObject({ id: z.uuid() }),
  check_duplicate: z.strictObject(identity).partial(),
  add_application: z.strictObject({ job: opportunity, requestId }),
  // Incomplete candidates still get an indexed rejection from the API.
  add_applications: z.strictObject({ jobs: z.array(opportunity.partial()).min(1).max(10), requestId }),
};
// The API also accepts partial JSON imports. Validate each row independently.
export const bulkEnvelope = z.strictObject({ jobs: z.array(z.unknown()).min(1).max(10), requestId });
export type Tool = keyof typeof inputs;
export type Filters = z.infer<typeof inputs.search_applications>;

const summary = z.strictObject({ id: z.uuid(), company: z.string(), role: z.string(), status,
  location: z.string().nullable(), link: posting.nullable(), archived: z.boolean(), addedAt: z.iso.datetime() });
export type Summary = z.infer<typeof summary>;
const page = z.strictObject({ applications: z.array(summary), nextOffset: z.int().nullable() });
const match = z.strictObject({ id: z.string(), company: z.string(), role: z.string(), status,
  reason: z.string(), exact: z.boolean() });
export type Match = z.infer<typeof match>;
const outcome = z.strictObject({ index: z.int(), result: z.enum(["pending", "duplicate", "rejected", "created", "dismissed"]),
  reason: z.string().optional(), jobId: z.string().optional(), match: match.optional() });
export type Outcome = z.infer<typeof outcome>;
const batch = z.strictObject({ batchId: z.string(), reviewUrl: z.url({ protocol: /^https?$/ }).nullable(), expiresAt: z.iso.datetime(),
  items: z.array(outcome) });
export const outputs = {
  search_applications: page, list_applications: page,
  get_application: z.strictObject({ application: summary.extend({
    source: z.string().nullable(), externalJobId: z.string().nullable(), salary: z.string().nullable(),
    salaryMin: z.number().nullable(), salaryMax: z.number().nullable(),
    salaryCurrency: z.string().nullable(), salaryPeriod: period.nullable(),
  }) }),
  check_duplicate: z.strictObject({ match: match.nullable() }),
  add_application: batch, add_applications: batch,
};
