/**
 * One-off: fill the structured salary fields from each job's free-text salary.
 * Only touches jobs that have text but no structured salary yet, so it is safe
 * to re-run. Prints what it would do; pass --apply to write.
 *
 *   node dist/scripts/backfillSalaries.js           # preview
 *   node dist/scripts/backfillSalaries.js --apply   # write
 */
import { prisma } from "../db";
import { parseSalaryText } from "../utils/salary";

async function main() {
  const apply = process.argv.includes("--apply");

  const jobs = await prisma.job.findMany({
    where: { salary: { not: null }, salaryMin: null },
    select: { id: true, salary: true },
  });

  let parsed = 0;
  const unparsed: string[] = [];
  for (const job of jobs) {
    const structured = parseSalaryText(job.salary);
    if (!structured) {
      if (job.salary?.trim()) unparsed.push(job.salary);
      continue;
    }
    parsed++;
    const range = `${structured.salaryMin}${structured.salaryMax ? `-${structured.salaryMax}` : ""}`;
    console.log(`${JSON.stringify(job.salary)} -> ${structured.salaryCurrency} ${range} ${structured.salaryPeriod}`);
    if (apply) {
      await prisma.job.update({ where: { id: job.id }, data: structured });
    }
  }

  console.log(`\n${apply ? "Updated" : "Would update"} ${parsed} of ${jobs.length} jobs.`);
  if (unparsed.length) console.log(`Left as text only: ${unparsed.map((s) => JSON.stringify(s)).join(", ")}`);
  if (!apply) console.log("Preview only. Re-run with --apply to write.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
