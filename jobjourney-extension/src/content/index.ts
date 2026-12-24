import { readJob } from './job';
import { postingUrl } from './sites';
import { jobMessages, settingsMessages } from '../shared/messaging';

let currentUrl = '';
let enabled = false;

function render() {
  currentUrl = location.href;
  document.querySelector('button[data-jobjourney-save]')?.remove();
  if (!enabled || !postingUrl(new URL(currentUrl)).detail) return;

  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'jobjourney-save-btn';
  button.dataset.jobjourneySave = '';
  button.setAttribute('aria-live', 'polite');
  const label = document.createElement('span');
  button.append(label);
  function state(text: string, style = '') {
    label.textContent = text;
    button.className = style;
    button.title = text;
    button.disabled = ['loading', 'success', 'duplicate'].includes(style);
  }
  state('Save to JobJourney');
  button.addEventListener('click', async event => {
    if (!event.isTrusted || button.disabled) return;
    if (currentUrl !== location.href) return render();
    state('Saving…', 'loading');
    try {
      const { job, message } = readJob();
      if (message) {
        state('Complete details in the extension', 'error');
        return;
      }
      const response = await jobMessages.save(job);
      if (!response.success) state(response.error || 'Try saving again', 'error');
      else if (response.data?.duplicate) state('Already in JobJourney', 'duplicate');
      else state('Saved to JobJourney', 'success');
    } catch {
      state('Open the extension to review this job', 'error');
    }
  });
  document.body.append(button);
}

async function init() {
  const settings = await settingsMessages.get();
  enabled = !!settings.data?.autoScrapeEnabled;
  render();
  // Job boards replace the detail panel without reloading the document.
  const observer = new MutationObserver(() => {
    if (currentUrl !== location.href) render();
  });
  observer.observe(document.body, { subtree: true, childList: true });
  window.addEventListener('popstate', render);
  chrome.runtime.onMessage.addListener(message => {
    if (message.type === 'TOGGLE_BUTTON') {
      enabled = message.enabled;
      render();
    }
  });
}

void init();
