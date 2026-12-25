import React, { useMemo, useState } from 'react';
import { ChevronDown, Info } from 'lucide-react';
import { JobApplication } from '../../types';
import { formatRate, paceSeries, paceSummary } from '../../utils/applicationPace';

const ApplicationPaceCard: React.FC<{ applications: JobApplication[] }> = ({ applications }) => {
  const [range, setRange] = useState(14);
  const [cursor, setCursor] = useState(0);
  const pace = useMemo(() => paceSummary(applications), [applications]);
  const days = useMemo(() => paceSeries(applications, 'day').slice(-range), [applications, range]);
  const high = Math.max(2, ...days.map(d => d.count));
  const step = Math.ceil(high / 3);
  const ticks = Array.from({ length: Math.ceil(high / step) + 1 }, (_, i) => i * step).reverse();
  const labels = Array.from({ length: 7 }, (_, i) => Math.round((range - 1) * i / 6));
  const periods = [
    { label: 'Today', count: pace.today, average: pace.perDay, unit: 'day' },
    { label: 'This week', count: pace.thisWeek, average: pace.perWeek, unit: 'week' },
    { label: 'This month', count: pace.thisMonth, average: pace.perMonth, unit: 'month' },
  ];

  return (
    <section className="pace-panel">
      <div className="panel-top">
        <h2>Application pace</h2>
        <details className="pace-details" onBlur={e => {
          if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
        }} onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.open = false; }}>
          <summary aria-label="Application counts and averages"><Info size={16} /></summary>
          <div>
            <strong>Sent applications only</strong>
            <dl>
              {periods.map(p => (
                <div key={p.unit}>
                  <dt>{p.label}</dt>
                  <dd>{p.count}</dd>
                  <dd>avg {formatRate(p.average)} / {p.unit}</dd>
                </div>
              ))}
            </dl>
          </div>
        </details>
        <div className="pace-range">
          <select value={range} onChange={e => { setRange(Number(e.target.value)); setCursor(0); }} aria-label="Application pace period">
            {[7, 14, 30].map(size => <option key={size} value={size}>Last {size} days</option>)}
          </select>
          <ChevronDown size={14} />
        </div>
      </div>
      <figure className="pace-chart">
        <figcaption className="sr-only">Applications sent in the last {range} days</figcaption>
        <div className="chart-grid" aria-hidden="true">
          {ticks.map(n => <div key={n}><span>{n}</span></div>)}
        </div>
        <ol>
          {days.map((day, i) => (
            <li key={day.key} tabIndex={i === cursor ? 0 : -1} aria-label={day.label + ', ' + day.count + ' sent'}
              onFocus={() => setCursor(i)}
              onKeyDown={e => {
                if (e.key === 'ArrowLeft') (e.currentTarget.previousElementSibling as HTMLElement)?.focus();
                if (e.key === 'ArrowRight') (e.currentTarget.nextElementSibling as HTMLElement)?.focus();
              }}>
              <span className={day.count ? 'bar' : 'bar-zero'} style={{ height: day.count ? (day.count / ticks[0] * 100) + '%' : undefined }} />
              {labels.includes(i) &&
                <span className={labels.indexOf(i) % 2 ? 'bar-label minor' : 'bar-label'}>{day.label}</span>}
              <span role="tooltip">{day.label} · {day.count} sent</span>
            </li>
          ))}
        </ol>
      </figure>
    </section>
  );
};

export default React.memo(ApplicationPaceCard);
