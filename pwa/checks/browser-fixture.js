// Load as a classic script through browser evaluate_script, on disposable origins only.
// This deliberately injects faults; it is not evidence of real radio/OS behavior.
(() => {
  if (location.origin !== 'http://localhost:5773') {
    throw new Error('QA fault injection is restricted to the disposable acceptance origin');
  }
  if (window.qa) return;
  const nativeFetch = window.fetch.bind(window);
  let mode = 'online';
  let lost = 0;
  const trace = [];
  window.fetch = async (input, options) => {
    const url = String(input instanceof Request ? input.url : input);
    const name = url.split('/').at(-1);
    if (mode === 'offline') throw new TypeError('QA controlled offline');
    if (mode === 'denied' && url.includes('/rest/v1/rpc/')) {
      if (name === 'get_access') throw new TypeError('QA failed access revalidation');
      return new Response(JSON.stringify({ error: 'forbidden' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const result = await nativeFetch(input, options);
    if (url.includes('/rest/v1/rpc/')) trace.push({ name, status: result.status });
    if (mode === 'lose-response' && name === 'set_completion_with_reward' && !lost) {
      const body = await result.clone().json();
      if (body.status === 'committed') {
        lost++;
        mode = 'offline';
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
        window.dispatchEvent(new Event('offline'));
        throw new TypeError('QA response lost after confirmed commit');
      }
    }
    return result;
  };
  window.qa = {
    mode(value) {
      const wasOffline = !navigator.onLine;
      mode = value;
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => mode !== 'offline' });
      if (wasOffline !== (mode === 'offline')) {
        window.dispatchEvent(new Event(mode === 'offline' ? 'offline' : 'online'));
      }
    },
    set(selector, value) {
      const field = document.querySelector(selector);
      const prototype = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype
        : field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value);
      field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    },
    click(text) {
      const button = [...document.querySelectorAll('button')].find((item) =>
        item.textContent === text && item.getClientRects().length);
      if (!button || button.disabled) throw new Error(`Unavailable button: ${text}`);
      button.click();
    },
    async storage() {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('dado-weekly-private-v1');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        if (!db.objectStoreNames.contains('private')) return [];
        return await new Promise((resolve, reject) => {
          const store = db.transaction('private', 'readonly').objectStore('private');
          const keys = store.getAllKeys();
          const values = store.getAll();
          values.onsuccess = () => resolve(keys.result.map((key, index) => ({ key, value: values.result[index] })));
          values.onerror = () => reject(values.error);
        });
      } finally { db.close(); }
    },
    state() {
      return {
        text: document.body.innerText,
        fields: [...document.querySelectorAll('input[type=checkbox]')].map((e) => ({
          checked: e.checked, disabled: e.disabled, label: e.getAttribute('aria-label'),
        })),
        theme: document.documentElement.dataset.theme,
        width: innerWidth, documentWidth: document.documentElement.scrollWidth,
        controlled: Boolean(navigator.serviceWorker.controller),
        lost, trace,
      };
    },
  };
})();
