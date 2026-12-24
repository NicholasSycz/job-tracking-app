type Details = Partial<Record<'company' | 'role' | 'location' | 'salary', string>>;

const labels: Record<keyof Details, RegExp> = {
  company: /^(?:company(?: name)?|employer|organization|会社名|企業名|勤務先)$/i,
  role: /^(?:job title|position|role|職種|募集職種|ポジション|求人名)$/i,
  location: /^(?:(?:job |work )?locations?|勤務地|勤務場所|就業場所)$/i,
  salary: /^(?:(?:annual |base |hourly |monthly )?(?:salary|compensation|pay|wage)(?: range)?|給与|報酬|想定年収|年収|年俸|月給|時給)$/i,
};

export function labeledDetails(scope: HTMLElement, description: string): Details {
  const details: Details = {};
  function record(label: string, value: string) {
    label = label.trim().replace(/[:：]$/, '').trim();
    value = value.trim();
    if (!value || value.length > 250) return;
    for (const key of Object.keys(labels) as (keyof Details)[]) {
      if (details[key] || !labels[key].test(label)) continue;
      const hasPeriod = /annual|hourly|monthly|年収|年俸|月給|時給/i.test(label);
      details[key] = key === 'salary' && hasPeriod ? label + ' ' + value : value;
    }
  }

  for (const label of scope.querySelectorAll<HTMLElement>('dt, tr > th, tr > td:first-child')) {
    const value = label.nextElementSibling as HTMLElement | null;
    if (value?.matches('dd, td')) record(label.innerText, value.innerText);
  }

  const lines = (scope.innerText.slice(0, 20000) + '\n' + description.slice(0, 10000)).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.length > 280) continue;
    const pair = line.match(/^([^:：\t]{1,35})[:：\t]\s*(.+)$/);
    if (pair) record(pair[1], pair[2]);
    else if (line.length < 35 && lines[i + 1]?.trim()) record(line, lines[i + 1]);
  }
  return details;
}
