import React from 'react';
import { ArrowRight, CalendarDays, ChevronRight } from 'lucide-react';
import { CalendarEvent, InterviewOutcome, JobApplication } from '../../types';
import { getInterviews } from '../../utils/interview';
import { DEFAULT_INTERVIEW_TYPES } from '../../constants';

interface Props {
  applications: JobApplication[];
  events: CalendarEvent[];
  onCalendar: (day?: Date) => void;
}

export default function Upcoming({ applications, events, onCalendar }: Props) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const agenda = events.map(event => ({
    kind: 'event', id: 'event-' + event.id, date: new Date(event.startAt), title: event.title, timed: true,
  }));
  for (const job of applications) {
    if (job.followUpDate) agenda.push({
      kind: 'follow-up', id: 'follow-up-' + job.id, date: new Date(job.followUpDate), title: 'Follow up with ' + job.company, timed: false,
    });
    for (const round of getInterviews(job)) {
      if (round.outcome && round.outcome !== InterviewOutcome.PENDING) continue;
      const type = DEFAULT_INTERVIEW_TYPES.find(t => t.value === round.type)?.label || round.type || 'Interview';
      agenda.push({ kind: 'interview', id: job.id + '-' + round.id, date: new Date(round.scheduledAt), title: type + ' · ' + job.company, timed: true });
    }
  }
  const upcoming = agenda.filter(item => item.date >= (item.timed ? now : start))
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  const dates = Array.from({ length: 7 }, (_, i) =>
    new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));

  return (
    <section className="panel upcoming">
      <div className="panel-top">
        <h2>Up next</h2>
        <button aria-label="View full calendar" onClick={() => onCalendar()}>Calendar <ArrowRight size={15} /></button>
      </div>
      <div className="week" role="group" aria-label="Next seven days">
        {dates.map((date, i) => {
          const count = upcoming.filter(item => item.date.toDateString() === date.toDateString()).length;
          return (
            <button key={date.getTime()} aria-current={i === 0 ? 'date' : undefined}
              className={count ? 'has-event' : ''}
              aria-label={date.toLocaleDateString(undefined, { dateStyle: 'full' }) + ', ' + count + (count === 1 ? ' event' : ' events')}
              onClick={() => onCalendar(date)}>
              {date.toLocaleDateString(undefined, { weekday: 'short' })}
              <strong>{date.getDate()}</strong>
            </button>
          );
        })}
      </div>
      {!upcoming.length ? (
        <div className="empty-panel">
          <CalendarDays size={30} />
          <h3>Your schedule is clear</h3>
          <p>Upcoming interviews, follow-ups and events will appear here.</p>
          <button onClick={() => onCalendar()}>Open calendar <ArrowRight size={15} /></button>
        </div>
      ) : upcoming.slice(0, 4).map(item => {
        const date = item.date;
        const sameDay = date.toDateString() === now.toDateString();
        return (
          <button className={'agenda-item ' + item.kind} key={item.id} onClick={() => onCalendar(date)}>
            <time dateTime={date.toISOString()}>
              <strong>{date.getDate()}</strong>{date.toLocaleDateString(undefined, { month: 'short' })}
            </time>
            <span className="job-title">
              <strong className="truncate">{item.title}</strong>
              <span className="truncate">
                {sameDay ? 'Today' : date.toLocaleDateString(undefined, { weekday: 'long' })}
                {item.timed && ' · ' + date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
              </span>
            </span>
            <ChevronRight size={16} className="row-arrow" />
          </button>
        );
      })}
    </section>
  );
}
