import { describe, expect, it } from 'vitest';
import { postingUrl } from '../src/content/sites';

describe('job posting links', () => {
  it.each([
    ['https://www.linkedin.com/jobs/view/developer-at-acme-8123/?trk=abc', 'linkedin', '8123', 'https://www.linkedin.com/jobs/view/8123/'],
    ['https://www.linkedin.com/jobs/collections/top/?currentJobId=42', 'linkedin', '42', 'https://www.linkedin.com/jobs/view/42/'],
    ['https://jp.indeed.com/jobs?from=msg&vjk=123abc', 'indeed', '123abc', 'https://jp.indeed.com/viewjob?jk=123abc'],
    ['https://www.glassdoor.com/Job/search.htm?jl=123&ref=x', 'glassdoor', '123', 'https://www.glassdoor.com/Job/search.htm?jl=123'],
    ['https://careers.example.org/jobs/3?id=12&token=test&utm_source=news#top', 'careers.example.org', undefined, 'https://careers.example.org/jobs/3?id=12'],
    ['https://boards.greenhouse.io/company/jobs/432?gh_src=123', 'Greenhouse', undefined, 'https://boards.greenhouse.io/company/jobs/432'],
  ])('keeps the posting identity in %s', (url, source, externalJobId, link) => {
    expect(postingUrl(new URL(url))).toEqual({ source, externalJobId, link, detail: true });
  });
  it.each(['https://www.linkedin.com/jobs/search/', 'https://www.indeed.com/jobs?q=dev', 'https://www.glassdoor.com/Job/search.htm'])(
    'does not offer a direct save on a results list %s', url => {
      expect(postingUrl(new URL(url)).detail).toBe(false);
    });
});
