type Item = Record<string, unknown>;
const isObject = (value: unknown): value is Item => !!value && typeof value === 'object' && !Array.isArray(value);
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [value];
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

function postings(value: unknown, depth = 0): Item[] {
  if (!value || depth > 8) return [];
  if (Array.isArray(value)) return value.flatMap(v => postings(v, depth + 1));
  if (!isObject(value)) return [];
  if (array(value['@type']).some(t => /(^|\/)JobPosting$/i.test(text(t)))) return [value];
  return ['@graph', 'mainEntity', 'itemListElement', 'item'].flatMap(key => postings(value[key], depth + 1));
}

function locationOf(value: unknown) {
  if (!isObject(value)) return text(value);
  const address = value.address ?? value;
  if (!isObject(address)) return text(address);
  const country = address.addressCountry;
  const parts = [address.addressLocality, address.addressRegion, isObject(country) ? country.name : country];
  return [...new Set(parts.map(text).filter(Boolean))].join(', ') || text(value.name);
}

function salaryOf(salary: unknown, currency: unknown) {
  if (Array.isArray(salary)) salary = salary[0];
  if (!isObject(salary)) {
    if (salary == null || salary === '') return '';
    const raw = typeof salary === 'number' ? String(salary) : text(salary);
    return [text(currency), raw].filter(Boolean).join(' ');
  }
  const value = isObject(salary.value) ? salary.value : salary;
  const range = [value.minValue, value.maxValue].filter(v => v != null);
  if (!range.length && value.value != null) range.push(value.value);
  const amounts = range.map(amount => typeof amount === 'number'
    ? amount.toLocaleString('en-US', { maximumFractionDigits: 10 }) : text(amount)).filter(Boolean);
  if (!amounts.length) return text(salary.name);
  const units: Record<string, string> = { HUR: 'hour', MON: 'month', ANN: 'year', DAY: 'day', WEE: 'week' };
  const code = text(value.unitCode || salary.unitCode).toUpperCase();
  const unit = text(value.unitText || salary.unitText).toLowerCase() || units[code] || code;
  return [text(salary.currency || value.currency || currency), amounts.join(' – ')].filter(Boolean).join(' ') + (unit ? ' / ' + unit : '');
}

// Schema.org microdata may store every part of the address and compensation
// in separate meta tags, with no visible text on the parent element.
export function microdataDetails(scope: ParentNode) {
  function prop(item: ParentNode, name: string) {
    const node = item.querySelector<HTMLElement>('[itemprop="' + name + '"]');
    return node?.getAttribute('content') || node?.innerText?.trim() || undefined;
  }
  const place = scope.querySelector('[itemprop="jobLocation"]');
  const pay = scope.querySelector('[itemprop="baseSalary"]');
  return {
    location: place && locationOf({
      addressLocality: prop(place, 'addressLocality'),
      addressRegion: prop(place, 'addressRegion'),
      addressCountry: prop(place, 'addressCountry'),
    }),
    salary: pay && salaryOf({
      currency: prop(pay, 'currency'),
      minValue: prop(pay, 'minValue'), maxValue: prop(pay, 'maxValue'),
      value: prop(pay, 'value') || prop(scope, 'baseSalary'),
      unitText: prop(pay, 'unitText'), unitCode: prop(pay, 'unitCode'),
    }, prop(scope, 'salaryCurrency')),
  };
}

function plainDescription(html: string) {
  // Strip tags before decoding entities. Never insert posting HTML into the page.
  const lines = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(?:p|li|div|h\d)>/gi, '\n').replace(/<[^>]*>/g, '');
  return new DOMParser().parseFromString(lines.replace(/</g, '&lt;'), 'text/html').body.textContent?.trim();
}

export function structuredPosting(link: string, id?: string) {
  const jobs: Item[] = [];
  for (const script of document.querySelectorAll('script[type="application/ld+json" i]')) {
    try { jobs.push(...postings(JSON.parse(script.textContent || ''))); }
    catch { /* A malformed block need not hide a valid one elsewhere. */ }
  }
  const matching = jobs.filter(job => {
    const url = text(job.url) || text(job['@id']);
    if (!url) return false;
    try {
      const candidate = new URL(url, link);
      const target = new URL(link);
      if (id) return candidate.pathname.split('/').includes(id) || [...candidate.searchParams.values()].includes(id);
      return candidate.origin === target.origin && candidate.pathname === target.pathname &&
        (!candidate.search || candidate.search === target.search);
    } catch { return false; }
  });
  const job = matching.length === 1 ? matching[0] : jobs.length === 1 ? jobs[0] : null;
  if (!job) return { ambiguous: jobs.length > 1 };
  const employer = array(job.hiringOrganization)[0];
  const places = array(job.jobLocation).map(locationOf).filter(Boolean);
  if (/TELECOMMUTE|REMOTE/i.test(text(job.jobLocationType))) places.unshift('Remote');
  return {
    ambiguous: false,
    company: isObject(employer) ? text(employer.name) : text(employer),
    role: text(job.title) || text(job.name),
    location: [...new Set(places)].join(' · '),
    description: plainDescription(text(job.description)),
    salary: salaryOf(job.baseSalary, job.salaryCurrency),
  };
}
