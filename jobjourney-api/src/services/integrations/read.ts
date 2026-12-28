import type { Prisma } from "@prisma/client";
import { prisma } from "../../db";
import { NotFoundError } from "../../utils/errors";
import type { Member } from "./access";
import type { Filters } from "./contract";
import { cleanUrl } from "./matching";

const summary = { id: true, company: true, role: true, location: true, status: true, link: true,
  archiveId: true, createdAt: true } as const;

function project<T extends Prisma.JobGetPayload<{ select: typeof summary }>>(row: T) {
  const { archiveId, createdAt, link, ...rest } = row;
  return { ...rest, archived: !!archiveId, addedAt: createdAt.toISOString(), link: link && cleanUrl(link) };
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
  const rows = await prisma.job.findMany({
    where: { ...own(m), ...(!includeArchived && { archiveId: null }), status,
      ...(company && { company: contains(company) }), ...(role && { role: contains(role) }),
      ...(link && { link: contains(link) }),
      ...(query && { OR: [{ company: contains(query) }, { role: contains(query) }, { link: contains(query) }] }) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1, skip: offset, select: summary,
  });
  return { applications: rows.slice(0, limit).map(project), nextOffset: rows.length > limit ? offset + limit : null };
}
