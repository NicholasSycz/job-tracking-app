import type { ScrapedJobData } from '../shared/types';
import { postingUrl, selectors } from './sites';
import { microdataDetails, structuredPosting } from './structured';
import { labeledDetails } from './labels';
import { readSalary, salaryInDescription } from './salary';

function field(scope: ParentNode, candidates: string[]) {
  for (const selector of candidates) {
    const element = scope.querySelector<HTMLElement>(selector);
    if (!element) continue;
    const value = (element.getAttribute('content') || element.innerText || element.textContent)?.trim();
    if (value) return value;
  }
  return '';
}

const singleLine = (value: string, limit: number) => value.replace(/\s+/g, ' ').trim().slice(0, limit);

export interface Capture {
  job: ScrapedJobData;
  message?: string;
}

export function readJob(): Capture {
  const { link, source, externalJobId, detail } = postingUrl(new URL(location.href));
  const job: ScrapedJobData = {
    role: '', company: '', link: link.length <= 500 ? link : '',
    source: singleLine(source, 50), externalJobId: externalJobId?.slice(0, 200),
  };
  const structured = structuredPosting(link, externalJobId);
  const pane = document.querySelector('.jobs-search__job-details, .jobs-details, #jobsearch-ViewjobPaneWrapper, [data-test="job-details"], [class*="JobDetails_jobDetailsContainer"]');
  const microdata = document.querySelectorAll('[itemtype$="/JobPosting"]');
  const scope = pane || microdata[0] || document;
  const board = selectors[source] || {};
  const splitView = ['linkedin', 'indeed', 'glassdoor'].includes(source);
  if ((!pane && (structured.ambiguous || microdata.length > 1)) || (splitView && !detail && !pane && !structured.role)) {
    return { job, message: 'Open an individual posting or enter its details here.' };
  }

  const meta = (name: string) => field(document, ['meta[property="' + name + '"]']);
  const heading = meta('og:title') || document.title;
  const description = field(scope, [...(board.description || []), '[itemprop="description"]', '[data-testid="job-description"]', '.job-description', '#job-description', '#jobDescription']);
  const area = scope.querySelector<HTMLElement>('main, [role="main"]') || (scope instanceof HTMLElement ? scope : document.body);
  const labels = labeledDetails(area, structured.description || '');
  const micro = microdataDetails(scope);
  const role = field(scope, [...(board.role || []), '[itemprop="title"]', '[data-testid="job-title"]', '.job-title'])
    || labels.role || field(scope, ['main h1', 'h1']);
  const jobHeading = /^(?:Job Application for )?(.+?) (?:at|@) (.+?)(?: \||$)/i;
  const titled = role.match(jobHeading) || heading.match(jobHeading);
  const employer = field(scope, [...(board.company || []), '[itemprop="hiringOrganization"] [itemprop="name"]', '[itemprop="hiringOrganization"]', '[data-testid="company-name"]', '.company-name', '.job-company'])
    || labels.company || '';
  const hasJobDetails = detail || !!structured.role || !!description || !!titled || !!employer || !!microdata.length;
  const preferPage = !!pane;
  const pick = (page: string, schema?: string) => preferPage ? page || schema || '' : schema || page;
  let company = pick(employer, structured.company) || titled?.[2] || '';
  let title = pick(role, structured.role) || titled?.[1] || '';

  if (source === 'Lever' && !company && heading.endsWith(' - ' + title)) {
    company = heading.slice(0, -title.length - 3);
  }
  if (!company && hasJobDetails && source === location.hostname.replace(/^www\./, '')) {
    company = meta('og:site_name');
  }
  if (titled && (title === heading || title.match(jobHeading))) title = titled[1];
  const place = micro.location || field(scope, [...(board.location || []), '[itemprop="jobLocation"]', '.job-location', '[data-testid="job-location"]', '[data-testid="location"]'])
    || labels.location || '';
  const pay = micro.salary || field(scope, [...(board.salary || []), '[data-testid="salary"]', '[data-testid="job-salary"]', '.job-salary', '.salary-range', '.salary']);
  job.company = singleLine(company.replace(/^at\s+/i, ''), 200);
  job.role = hasJobDetails && !/^(sign in|join now|jobs?|search results|job search|careers)$/i.test(title) ? singleLine(title, 200) : '';
  job.location = singleLine(pick(place, structured.location), 200);
  job.description = (pick(description, structured.description) || (hasJobDetails && meta('og:description')) || '')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim().slice(0, 10000);
  const listed = /[0-9０-９]/.test(pay) ? pay : labels.salary || '';
  const salary = pick(listed, structured.salary) || salaryInDescription(job.description)
    || (hasJobDetails ? salaryInDescription(area.innerText.slice(0, 20000)) : '');
  Object.assign(job, readSalary(salary));

  if (!job.link) return { job, message: 'The posting URL is too long. Add a shorter link.' };
  if (!job.role || !job.company) return { job, message: 'Fill in the missing job details to save.' };
  return { job };
}
