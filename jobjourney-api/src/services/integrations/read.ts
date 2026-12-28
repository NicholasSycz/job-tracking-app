import type { Prisma } from "@prisma/client";
import { prisma } from "../../db";
import { NotFoundError, ValidationError } from "../../utils/errors";
import type { Member } from "./access";
import type { Filters, Summary } from "./contract";
import { cleanUrl } from "./matching";

const summary = { id: true, company: true, role: true, location: true, status: true, link: true,
  archiveId: true, createdAt: true } as const;

function project<T extends Prisma.JobGetPayload<{ select: typeof summary }>>(row: T) {
  const { archiveId, createdAt, link, ...rest } = row;
  return { ...rest, archived: !!archiveId, addedAt: createdAt.toISOString(), link: link ? cleanUrl(link, true) : null };
}
const own = (m: Member) => ({ tenantId: m.tenantId, createdByUserId: m.userId });
export async function getApplication(m: Member, id: string) {
  const job = await prisma.job.findFirst({ where: { ...own(m), id },
    select: { ...summary, source: true, externalJobId: true, salary: true, salaryMin: true,
      salaryMax: true, salaryCurrency: true, salaryPeriod: true } });
  if (!job) throw new NotFoundError();
  return { application: project(job) };
}

const contains = (value: string) => ({ contains: value.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const });
export async function listApplications(m: Member, filters: Filters) {
  const { offset = 0, limit = 20, includeArchived, status, company, role, link, query } = filters;
  const url = link ? cleanUrl(link, true) : null;
  if (link && !url) throw new ValidationError("Enter a public listing URL.");
  const where = { ...own(m), ...(!includeArchived && { archiveId: null }), status,
    ...(company && { company: contains(company) }), ...(role && { role: contains(role) }) };
  const orderBy = [{ createdAt: "desc" }, { id: "desc" }] satisfies Prisma.JobOrderByWithRelationInput[];
  if (!link && !query) {
    const rows = await prisma.job.findMany({ where, orderBy, take: limit + 1, skip: offset, select: summary });
    return { applications: rows.slice(0, limit).map(project), nextOffset: rows.length > limit ? offset + limit : null };
  }

  // Searching raw stored URLs could disclose hidden parameters via a match.
  // Filter the same projection the caller can see, in bounded chunks.
  const needle = query?.toLowerCase();
  const applications: Summary[] = [];
  let matched = 0;
  let cursor: { id: string } | undefined;
  for (;;) {
    const rows = await prisma.job.findMany({ where, orderBy, select: summary, take: 100,
      ...(cursor && { cursor, skip: 1 }) });
    for (const row of rows) {
      const item = project(row);
      if (url && item.link !== url) continue;
      if (needle && ![item.company, item.role, item.link].some(value => value?.toLowerCase().includes(needle))) continue;
      if (matched++ < offset) continue;
      if (applications.length === limit) return { applications, nextOffset: offset + limit };
      applications.push(item);
    }
    if (rows.length < 100) return { applications, nextOffset: null };
    cursor = { id: rows[rows.length - 1].id };
  }
}
