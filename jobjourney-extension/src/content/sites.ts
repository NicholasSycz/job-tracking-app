// Keep the identifier in the link when the user selects a job in a search pane.
export function postingUrl(url: URL) {
  const host = url.hostname.replace(/^www\./, '');
  const query = url.searchParams;
  const path = url.pathname;
  const on = (domain: string) => host === domain || host.endsWith('.' + domain);
  let source = host;
  let id: string | undefined;
  let detail = false;
  let link: string | undefined;

  if (on('linkedin.com')) {
    source = 'linkedin';
    id = query.get('currentJobId') || path.match(/\/jobs\/view\/(?:[^/]+-)?(\d+)/)?.[1];
    if (id && /^\d+$/.test(id)) link = 'https://www.linkedin.com/jobs/view/' + id + '/';
    detail = !!link || path.startsWith('/jobs/view/');
  } else if (on('indeed.com') || on('indeed.co.jp')) {
    source = 'indeed';
    id = query.get('vjk') || query.get('jk') || undefined;
    if (id) link = url.origin + '/viewjob?jk=' + encodeURIComponent(id);
    detail = !!id || path === '/viewjob';
  } else if (on('glassdoor.com') || on('glassdoor.co.uk')) {
    source = 'glassdoor';
    id = query.get('jl') || query.get('jobListingId') || path.match(/[_-](\d{8,})\.htm/)?.[1];
    if (id) link = url.origin + path + '?jl=' + encodeURIComponent(id);
    detail = !!id || path.startsWith('/job-listing/');
  } else {
    if (on('greenhouse.io')) source = 'Greenhouse';
    if (on('lever.co')) source = 'Lever';
    if (on('ashbyhq.com')) source = 'Ashby';
    if (on('ycombinator.com')) source = 'ycombinator';
    if (on('weworkremotely.com')) source = 'weworkremotely';
    if (on('gaijinpot.com')) source = 'gaijinpot';
    if (on('gittap.jp')) source = 'gittap';
    if (on('japan-dev.com')) source = 'Japan Dev';
    if (on('tokyodev.com')) source = 'TokyoDev';
    detail = /\/(?:jobs?|remote-jobs|posting|careers)\/[^/]+/i.test(path)
      || (source === 'gaijinpot' && /\/view\//i.test(path))
      || (['Lever', 'Ashby'].includes(source) && /^\/[^/]+\/[^/]+\/?$/.test(path));
  }

  const clean = new URL(url);
  clean.username = clean.password = '';
  for (const name of [...clean.searchParams.keys()]) {
    if (/^(utm_.*|trk|trackingId|refId|ref|from|tk|advn|gclid|fbclid|gh_src|source|access_token|token|code|session|email)$/i.test(name)) {
      clean.searchParams.delete(name);
    }
  }
  if (!/^#(\/|!\/)/.test(clean.hash)) clean.hash = '';
  return { source, detail, link: link || clean.href, externalJobId: id };
}

type Fields = Partial<Record<'role' | 'company' | 'location' | 'description' | 'salary', string[]>>;

export const selectors: Record<string, Fields> = {
  linkedin: {
    role: ['.job-details-jobs-unified-top-card__job-title h1', '.job-details-jobs-unified-top-card__job-title', '.jobs-unified-top-card__job-title', '.topcard__title', '.jobs-search__job-details h1', '.job-view-layout h1', 'h1.t-24'],
    company: ['.job-details-jobs-unified-top-card__company-name', '.jobs-unified-top-card__company-name', '.topcard__org-name-link', '[class*="top-card"] a[href*="/company/"]', '[data-tracking-control-name="public_jobs_topcard-org-name"]'],
    location: ['.job-details-jobs-unified-top-card__primary-description-container .tvm__text', '.jobs-unified-top-card__bullet', '.topcard__flavor--bullet', '.job-details-jobs-unified-top-card__workplace-type'],
    salary: ['.salary-main-rail__data-body', '.compensation__salary', '.job-details-jobs-unified-top-card__job-insight--highlight'],
    description: ['#job-details', '.jobs-description__content', '.jobs-box__html-content', '.description__text'],
  },
  indeed: {
    role: ['[data-testid="jobsearch-JobInfoHeader-title"]', '[data-testid="simpleHeader-title"]', '.jobsearch-JobInfoHeader-title', 'h1.icl-u-xs-mb--xs'],
    company: ['[data-testid="inlineHeader-companyName"]', '.jobsearch-InlineCompanyRating-companyHeader a', '.jobsearch-CompanyInfoContainer a', '[data-testid="companyName"]', '[data-company-name]'],
    location: ['[data-testid="inlineHeader-companyLocation"]', '[data-testid="jobsearch-JobInfoHeader-companyLocation"]', '[data-testid="job-location"]', '.companyLocation'],
    salary: ['#salaryInfoAndJobType', '[data-testid="jobsearch-JobMetadataHeader-salaryLabel"]', '.salary-snippet-container'],
    description: ['#jobDescriptionText', '.jobsearch-jobDescriptionText', '[data-testid="jobDescriptionText"]'],
  },
  glassdoor: {
    role: ['[data-test="job-title"]', '[data-test="jobTitle"]', 'h1[class*="JobTitle"]'],
    company: ['[data-test="employer-name"]', '[data-test="employerName"]', '[class*="EmployerProfile"] a', '.employerName'],
    location: ['[data-test="location"]', '[data-test="emp-location"]', '.job-location'],
    salary: ['[data-test="detailSalary"]', '[data-test="salaryEstimate"]', '.salary-estimate'],
    description: ['[data-test="jobDescriptionContent"]', '[data-test="description"]', '[class*="JobDescription"]'],
  },
  Lever: {
    role: ['.posting-headline h2'],
    location: ['.posting-categories .location'],
    description: ['.posting-page .content', '.posting-page .section-wrapper.page-full-width'],
  },
  Greenhouse: {
    role: ['.app-title', '.job__title h1'],
    company: ['.company-name', '.job__company'],
    location: ['.job__location', '.location'],
    description: ['#content', '.job__description'],
  },
};
