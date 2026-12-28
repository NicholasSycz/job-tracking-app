import React, { useEffect, useRef, useState } from 'react';
import { Mail, Send } from 'lucide-react';
import { DailyReportSettings } from '../../types';
import { apiService } from '../../services/apiService';
import { useToast } from '../../contexts/ToastContext';
import SettingsSection from './SettingsSection';

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const toTimeValue = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const fromTimeValue = (value: string) => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

const DailyReportSection: React.FC = () => {
  const { showSuccess, showError } = useToast();
  const [settings, setSettings] = useState<DailyReportSettings | null>(null);
  const [time, setTime] = useState('09:30');
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const timeZone = useRef(browserTimeZone()).current;

  useEffect(() => {
    let active = true;
    apiService.fetchDailyReportSettings()
      .then(loaded => { if (active) { setSettings(loaded); setTime(toTimeValue(loaded.minute)); } })
      .catch(() => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, []);

  const save = async (enabled: boolean, minute: number) => {
    setBusy(true);
    try {
      const saved = await apiService.updateDailyReportSettings({ enabled, minute, timeZone });
      setSettings(saved);
      setTime(toTimeValue(saved.minute));
      return true;
    } catch (error) {
      showError('Unable to save the daily report', error instanceof Error ? error.message : 'Please try again.');
      return false;
    } finally { setBusy(false); }
  };

  const toggle = async () => {
    if (!settings) return;
    const minute = fromTimeValue(time) ?? settings.minute;
    if (await save(!settings.enabled, minute) && !settings.enabled) {
      showSuccess('Daily report on', `Each morning at ${formatTime(minute)} we'll email ${settings.email} a summary of the day before.`);
    }
  };

  // Save a new time once the user has finished picking it.
  useEffect(() => {
    if (!settings?.enabled) return;
    const minute = fromTimeValue(time);
    if (minute === null || (minute === settings.minute && settings.timeZone === timeZone)) return;
    const timer = setTimeout(() => { void save(true, minute); }, 700);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [time]);

  const sendTest = async () => {
    setBusy(true);
    try {
      const { email } = await apiService.sendTestDailyReport(timeZone);
      showSuccess('Test email sent', `Check ${email} for yesterday's report.`);
    } catch (error) {
      showError('Test email failed', error instanceof Error ? error.message : 'Please try again.');
    } finally { setBusy(false); }
  };

  return (
    <SettingsSection
      icon={<Mail className="text-emerald-600 dark:text-emerald-400" size={20} />}
      iconClass="bg-emerald-100 dark:bg-emerald-900/30"
      title="Daily email report"
      description="A morning summary of the day before: applications, rejections and your pace"
    >
      <div className="space-y-5">
        {loadError && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">Unable to load daily report settings. Reopen Settings to try again.</p>}
        {!settings && !loadError && <p className="text-sm text-slate-500">Loading daily report settings…</p>}
        {settings && (
          <>
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0 break-words">
                <p className="font-medium text-slate-800 dark:text-slate-200">Email me a daily report</p>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Sent to {settings.email}. Covers your workspaces' current job search, and skips days with nothing applied to or moved.
                </p>
              </div>
              <button role="switch" aria-checked={settings.enabled} aria-label="Email me a daily report" onClick={toggle}
                disabled={busy || (!settings.enabled && !settings.configured)}
                className={`relative shrink-0 w-12 h-6 rounded-full transition-colors disabled:opacity-50 ${settings.enabled ? 'bg-emerald-600' : 'bg-slate-200 dark:bg-slate-700'}`}>
                <span className={`absolute top-1 left-1 w-4 h-4 bg-white rounded-full shadow-sm transition-transform ${settings.enabled ? 'translate-x-6' : ''}`} />
              </button>
            </div>
            {!settings.configured && <p className="text-sm text-slate-500 dark:text-slate-400">Email isn't set up on your JobJourney server yet.</p>}
            {settings.enabled && (
              <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
                <label className="block">
                  <span className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Send at</span>
                  <input type="time" step={900} value={time} onChange={event => setTime(event.target.value)}
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100" />
                </label>
                <button onClick={sendTest} disabled={busy || !settings.configured}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-50">
                  <Send size={16} /> Send a test email
                </button>
                <p className="w-full text-xs text-slate-500 dark:text-slate-400">Times are in your time zone ({timeZone}).</p>
              </div>
            )}
          </>
        )}
      </div>
    </SettingsSection>
  );
};

function formatTime(minute: number) {
  const date = new Date(2000, 0, 1, Math.floor(minute / 60), minute % 60);
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default React.memo(DailyReportSection);
