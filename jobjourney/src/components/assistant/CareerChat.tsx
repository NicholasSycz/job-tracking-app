import React, { useEffect, useRef, useState } from 'react';
import { FileText, Loader2, Send, Sparkles, Trash2 } from 'lucide-react';
import { apiService } from '../../services/apiService';
import type { AssistantStatus, AssistantTurn, JobApplication } from '../../types';

interface Props {
  applications: JobApplication[];
  turns: AssistantTurn[];
  setTurns: (messages: AssistantTurn[]) => void;
  connected: boolean;
  status: AssistantStatus;
  active: boolean;
  busy: string;
  perform: (action: string, task: () => Promise<void>) => Promise<void>;
}

const prompts = [
  'How can I improve my résumé for this role?',
  'Suggest roles that match my experience.',
  'Help me prepare for an interview.',
];

export default function CareerChat({ applications, turns, setTurns, connected, status, active, busy, perform }: Props) {
  const [draft, setDraft] = useState('');
  const [jobId, setJobId] = useState('');
  const [resume, setResume] = useState('');
  const [contextOpen, setContextOpen] = useState(false);
  const history = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const send = async () => {
    if (!connected || busy || !draft.trim()) return;
    const question: AssistantTurn = { role: 'user', content: draft.trim() };
    await perform('chat', async () => {
      const { answer } = await apiService.askAssistant([...turns.slice(-10), question], resume, jobId, status);
      setTurns([...turns, question, { role: 'assistant', content: answer }]);
      setDraft('');
    });
    input.current?.focus();
  };

  useEffect(() => {
    if (active && history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [turns, active, busy]);

  return (
    <div className="assistant-columns ai-coach">
      <section className="panel ai-context">
        <div className="ai-row">
          <h2><FileText size={18} />Résumé &amp; job context</h2>
          <button className="ai-link context-toggle" aria-expanded={contextOpen} aria-controls="chat-context"
            onClick={() => setContextOpen(!contextOpen)}>
            {contextOpen ? 'Hide' : (resume || jobId) ? 'Review attached context' : 'Add context'}
          </button>
        </div>
        <div id="chat-context" className={contextOpen ? 'expanded' : ''}>
          <p>Optional. Choose what to include in your next question.</p>
          <fieldset className="ai-fields" disabled={!connected || !!busy}>
            <label>Target job<select value={jobId} onChange={e => setJobId(e.target.value)}>
              <option value="">No job selected</option>
              {applications.map(job => <option value={job.id} key={job.id}>{job.role} · {job.company}</option>)}
            </select></label>
            <label>Résumé text<textarea rows={9} value={resume} maxLength={16000}
              onChange={e => setResume(e.target.value)} placeholder="Paste your experience, skills or a few bullet points…" /></label>
          </fieldset>
          <p>Remove contact details and sensitive information. Your provider receives this text, the selected posting details and up to five previous exchanges when you send.</p>
        </div>
        <p className="ai-footnote">JobJourney keeps chat in this tab until you refresh, sign out or clear it. Automatic searches do not use your résumé or chat.</p>
      </section>
      <section className="panel ai-dialog">
        <div className="ai-row">
          <h2><Sparkles size={18} />Career chat</h2>
          <button className="ai-link" disabled={!!busy || (!turns.length && !resume && !jobId && !draft)}
            onClick={() => { setTurns([]); setResume(''); setJobId(''); setDraft(''); }}><Trash2 size={15} />Clear chat</button>
        </div>
        <div role="log" ref={history} aria-label="Career chat" className="ai-history">
          {!turns.length && busy !== 'chat' && <div className="ai-empty">
            <span className="ai-symbol"><Sparkles size={28} /></span>
            <h3>{connected ? 'What would you like to work on?' : 'Connect your provider to start chatting.'}</h3>
            {prompts.map(prompt => <button key={prompt} disabled={!connected || !!busy} onClick={() => { setDraft(prompt); input.current?.focus(); }}>{prompt}</button>)}
          </div>}
          {turns.map((turn, i) => <div className={'ai-turn ' + turn.role} key={i}>
            <strong>{turn.role === 'user' ? 'You' : 'Assistant'}</strong>{turn.content}
          </div>)}
          {busy === 'chat' && <><div className="ai-turn user"><strong>You</strong>{draft}</div><p role="status">Thinking…</p></>}
        </div>
        <div className="ai-composer">
          <textarea ref={input} value={draft} placeholder="Ask for career advice…" rows={2} aria-label="Your question"
            maxLength={4000} disabled={!connected} readOnly={!!busy} onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }} />
          <button className="ai-primary" onClick={send} aria-label="Send question" disabled={!connected || !!busy || !draft.trim()}>
            {busy === 'chat' ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
          </button>
        </div>
      </section>
    </div>
  );
}
