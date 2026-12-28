import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, KeyRound, Loader2, MessageCircle, Search } from 'lucide-react';
import type { AssistantProvider, AssistantStatus, AssistantConversation, JobApplication, SearchPlan } from '../../types';
import type { ChatSocket } from '../../hooks/useChat';
import { ApiError, apiService } from '../../services/apiService';
import { useToast } from '../../contexts/ToastContext';
import ConfirmModal from '../ConfirmModal';
import JobDiscovery from './JobDiscovery';
import CareerChat from './CareerChat';
import './assistant.css';

interface Props {
  applications: JobApplication[];
  conversation: AssistantConversation | null;
  setConversation: (chat: AssistantConversation | null) => void;
  socket: ChatSocket | null;
  onRefresh: () => void;
  onEdit: (job: JobApplication) => void;
}

const billingLink = <a className="ai-link underline" href="https://platform.openai.com/account/billing/overview"
  target="_blank" rel="noopener noreferrer">OpenAI API billing</a>;

const providerNames = { openai: 'OpenAI', anthropic: 'Claude', groq: 'Groq' };
const modelLabel = (model: string) => model.replace(/^openai\/gpt-oss-(\d+)b$/, 'GPT-OSS $1B');

function ModelSelect({ options, value, onChange, disabled, label = 'Model' }: {
  options: string[]; value: string; onChange: (model: string) => void; disabled: boolean; label?: string;
}) {
  return (
    <label className="assistant-model"><span>{label}</span>
      <select aria-label={label} disabled={disabled} value={value} onChange={e => onChange(e.target.value)}
        title="Used for career chat, job searches and automatic searches">
        {!options.includes(value) && <option disabled value={value}>{value} (unlisted)</option>}
        <optgroup label="Server default"><option value={options[0]}>{modelLabel(options[0])}</option></optgroup>
        <optgroup label="Other models">
          {options.slice(1).map(model => <option key={model} value={model}>{modelLabel(model)}</option>)}
        </optgroup>
      </select>
    </label>
  );
}

const defaultPlan = (): SearchPlan => ({
  role: '', location: '', preferences: '', days: [1,2,3,4,5], enabled: false, minute: 540, maxResults: 5,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
});

export default function AssistantView({ applications, conversation, setConversation, socket, onRefresh, onEdit }: Props) {
  const [status, setStatus] = useState<AssistantStatus>();
  const [plan, setPlan] = useState<SearchPlan>(defaultPlan);
  const [tab, setTab] = useState<'search' | 'chat'>('search');
  const [provider, setProvider] = useState<AssistantProvider>('openai');
  const [connectionModel, setConnectionModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [tavilyApiKey, setTavilyApiKey] = useState('');
  const [manage, setManage] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<React.ReactNode>('');
  const alert = useRef<HTMLParagraphElement>(null);
  const tavilyInput = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  const { showSuccess } = useToast();

  const load = useCallback(async (initial = false) => {
    const request = ++requestId.current;
    try {
      const data = await apiService.assistantStatus();
      if (request !== requestId.current) return;
      setStatus(data);
      if (initial) {
        setProvider(data.provider);
        if (data.settings?.role) setPlan(data.settings);
        setError('');
      }
      return data;
    } catch {
      if (request === requestId.current) setError('Unable to load your assistant. Try again.');
    }
  }, []);

  useEffect(() => {
    load(true);
    return () => { requestId.current++; };
  }, [load]);
  useEffect(() => { if (error) alert.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  useEffect(() => {
    if (!status || busy) return;
    const refresh = async (updateJobs = true) => {
      if (document.hidden) return;
      const data = await load();
      if (!data) return;
      const replaced = data.connectionId !== status.connectionId;
      if (replaced) {
        setManage(false);
        setRemoving(false);
        setApiKey('');
        setTavilyApiKey('');
        setProvider(data.provider);
        setConnectionModel('');
        setConversation(null);
      }
      if (replaced || data.planVersion !== status.planVersion) {
        setPlan(data.settings?.role ? data.settings : defaultPlan());
        setError('Your assistant changed in another tab. The latest settings are shown.');
      } else if (data.model !== status.model) {
        setError('Your model changed in another tab. Chat and searches now use ' + data.model + '.');
      }
      if (updateJobs && data.lastRunAt !== status.lastRunAt && data.lastResults?.added.length) onRefresh();
    };
    const finished = () => { refresh(false); }; // AppSession already refreshes jobs on this event.
    const resume = () => { refresh(); };
    socket?.on('assistant:finished', finished).on('connect', resume);
    document.addEventListener('visibilitychange', resume);
    const timer = window.setInterval(() => {
      if (status.running || (status.settings?.enabled && !socket?.connected)) refresh();
    }, 15000);
    return () => {
      socket?.off('assistant:finished', finished).off('connect', resume);
      document.removeEventListener('visibilitychange', resume);
      window.clearInterval(timer);
    };
  }, [socket, load, status, busy, onRefresh, setConversation]);

  const perform = async (action: string, task: () => Promise<void>) => {
    if (busy) return;
    requestId.current++;
    setError('');
    setBusy(action);
    try { await task(); }
    catch (err) {
      if (err instanceof ApiError && err.code === 'ASSISTANT_CREDITS') {
        setError(<>{err.message} {billingLink}</>);
      } else setError(err instanceof Error ? err.message : 'Please try again.');
    }
    finally { setBusy(''); }
  };

  if (!status) return error ? <button onClick={() => load(true)}>{error}</button> : <p role="status">Loading assistant…</p>;

  const savePlan = (run: boolean) => perform(run ? 'search' : 'save', async () => {
    const saved = await apiService.saveSearchPlan(plan, status);
    setStatus(saved);
    if (!run) {
      showSuccess('Search saved', plan.enabled ? 'Automatic searches are on.' : 'Automatic searches are off.');
      return;
    }
    try {
      const result = await apiService.searchJobs(saved);
      onRefresh();
      showSuccess('Search complete', result.added.length + ' added to Interested.');
    } finally { await load(); }
  });

  const newProvider = !status.connected || provider !== status.provider;
  const newModel = connectionModel || status.modelOptions[provider][0];
  const groq = provider === 'groq';
  const editingGroq = groq && !newProvider;
  const chooseProvider = (value: AssistantProvider) => {
    setProvider(value);
    setApiKey('');
    setTavilyApiKey('');
    setConnectionModel('');
  };
  const manageConnection = (open: boolean) => {
    chooseProvider(status.provider);
    setManage(open);
  };
  const connect = () => perform('connect', async () => {
    const connection = await apiService.connectAssistant({
      provider, connectionId: status.connectionId, model: newProvider ? newModel : undefined,
      apiKey: apiKey.trim() || undefined, tavilyApiKey: groq ? tavilyApiKey.trim() || undefined : undefined,
    });
    chooseProvider(connection.provider);
    setStatus(connection);
    setManage(false);
    setConversation(null);
    setPlan(previous => ({ ...previous, enabled: false }));
    if (groq && !connection.tavilyConnected) {
      setTab('chat');
      showSuccess('Groq connected', 'Chat is ready. Add a Tavily key to search for jobs.');
    } else showSuccess('Connection saved', 'Automatic searches are off until you enable them.');
  });
  const changeModel = (model: string) => perform('model', async () => {
    const saved = await apiService.changeAssistantModel(model, status);
    setStatus(saved);
    showSuccess('Model saved', modelLabel(saved.model) + ' will handle chat and all job searches.');
  });
  const disconnect = () => perform('disconnect', async () => {
    setRemoving(false);
    setStatus(await apiService.disconnectAssistant(status.connectionId));
    setPlan(defaultPlan());
    chooseProvider('openai');
    setConversation(null);
    setManage(false);
  });

  const connected = status.ready && status.connected;
  const providerName = providerNames[status.provider];
  return (
    <div className="ai-workspace">
      <div className="assistant-toolbar">
        <div role="group" aria-label="Assistant tools" className="assistant-tabs">
          <button aria-pressed={tab === 'search'} onClick={() => setTab('search')}><Search size={16} />Job search</button>
          <button aria-pressed={tab === 'chat'} onClick={() => setTab('chat')}><MessageCircle size={16} />Career chat</button>
        </div>
        {status.connected && <div className="assistant-provider">
          {connected && <ModelSelect options={status.modelOptions[status.provider]} value={status.model}
            onChange={changeModel} disabled={!!busy || status.running} />}
          <button className="provider-chip" disabled={!!busy} aria-expanded={manage}
            aria-label={'Manage ' + providerName + ' connection'}
            onClick={() => manageConnection(!manage)}>
            {busy === 'model' ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />}
            {providerName}<ChevronDown size={15} />
          </button>
        </div>}
      </div>
      {error && <p ref={alert} role="alert" className="assistant-alert">{error}</p>}
      {(!connected || manage) && (
        <form className="panel assistant-connect" onSubmit={e => { e.preventDefault(); connect(); }}>
          <div>
            <h2>{status.connected ? 'Manage connection' : 'Connect your AI provider'}</h2>
            {groq ? <>
              <p>Groq handles chat and résumé feedback. Add Tavily for live job searches. Both offer free tiers with usage limits. Your keys are encrypted on the server.</p>
              <p className="assistant-key-links">
                <a className="ai-link underline" href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer">Get a Groq key</a>
                <a className="ai-link underline" href="https://app.tavily.com/" target="_blank" rel="noopener noreferrer">Get a Tavily key</a>
              </p>
            </> : <p>Your model handles chat and all job searches, including scheduled runs. Pricing and access vary by model. Your API key is encrypted on the server.</p>}
            {provider === 'openai' && <p>{billingLink} is separate from your ChatGPT subscription.</p>}
            {!status.ready && <p role="alert">Server setup required. Run <code>npm run assistant:setup</code> in the API folder and restart the API.</p>}
            {status.connected && <p>{newProvider
              ? <>Switching replaces your {providerName} connection, pauses automatic searches and clears this chat.</>
              : 'Saving a key pauses automatic searches and clears this chat.'}</p>}
          </div>
          {status.ready && <fieldset className={groq ? 'assistant-key groq-keys' : 'assistant-key'} disabled={!!busy}>
            <label>Provider<select value={provider} onChange={e => chooseProvider(e.target.value as AssistantProvider)}>
              <option value="openai">OpenAI</option><option value="anthropic">Anthropic · Claude</option>
              <option value="groq">Groq + Tavily</option>
            </select></label>
            {newProvider && <ModelSelect label={status.connected ? 'New model' : 'Model'} options={status.modelOptions[provider]}
              value={newModel} onChange={setConnectionModel} disabled={!!busy} />}
            <label>{groq ? 'Groq API key' : 'API key'}<input required={!editingGroq} type="password" autoComplete="off"
              placeholder={editingGroq ? 'Keep saved key' : groq ? 'gsk_…' : 'Paste your API key'} minLength={12}
              maxLength={512} value={apiKey} onChange={e => setApiKey(e.target.value)} /></label>
            {groq && <label>Tavily API key<input ref={tavilyInput} type="password" autoComplete="off" minLength={12} maxLength={512}
              placeholder={editingGroq && status.tavilyConnected ? 'Keep saved key' : 'tvly-… (optional)'}
              value={tavilyApiKey} onChange={e => setTavilyApiKey(e.target.value)} /></label>}
            <button className="ai-primary" disabled={(!apiKey.trim() && !(editingGroq && tavilyApiKey.trim())) || !!busy}>
              {busy === 'connect' && <Loader2 size={16} className="animate-spin" />}{groq ? 'Save connection' : 'Save key'}
            </button>
          </fieldset>}
          {status.connected && <button type="button" className="ai-link" disabled={!!busy} onClick={() => setRemoving(true)}>Disconnect provider</button>}
        </form>
      )}
      <div hidden={tab !== 'search'}>
        <JobDiscovery status={status} plan={plan} setPlan={setPlan} save={savePlan} busy={busy}
          applications={applications} onEdit={onEdit} onManage={() => {
            if (!manage || !groq) manageConnection(true);
            requestAnimationFrame(() => tavilyInput.current?.focus());
          }} />
      </div>
      <div hidden={tab !== 'chat'}>
        <CareerChat key={status.connectionId} status={status} applications={applications}
          turns={conversation?.connectionId === status.connectionId ? conversation.turns : []}
          setTurns={turns => setConversation(turns.length ? { connectionId: status.connectionId, turns } : null)}
          connected={connected} active={tab === 'chat'} busy={busy} perform={perform} />
      </div>
      <ConfirmModal isOpen={removing} onCancel={() => setRemoving(false)} onConfirm={disconnect}
        title="Disconnect your assistant?" confirmLabel="Disconnect"
        message="This removes your saved keys, search settings and chat, and stops scheduled searches. Jobs already saved stay in Applications." />
    </div>
  );
}
