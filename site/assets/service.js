import { config } from './config.js';

const whatsappNumber = '919090705998';
const projectUrl = config.supabaseUrl.trim().replace(/\/+$/, '');
const publishableKey = config.supabasePublishableKey.trim();
export const backendConfigured = Boolean(projectUrl && publishableKey);

export function whatsappUrl(message) {
  const url = new URL(`https://wa.me/${whatsappNumber}`);
  url.searchParams.set('text', message);
  return url.href;
}

export function setStatus(element, message, kind = '') {
  element.textContent = message;
  element.hidden = !message;
  element.dataset.kind = kind;
}

export async function dataApi(path, options = {}) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);
  try {
    return await fetch(`${projectUrl}/rest/v1/${path}`, {
      ...options,
      signal: controller.signal,
      headers: { apikey: publishableKey, ...options.headers },
    });
  } finally {
    window.clearTimeout(timeout);
  }
}

let publishedContent;

export function readPublishedContent() {
  if (!backendConfigured) return Promise.resolve(null);
  if (!publishedContent) {
    publishedContent = (async () => {
      try {
        const response = await dataApi('site_content?id=eq.1&select=content', { cache: 'no-store' });
        if (response.ok) {
          const [row] = await response.json();
          return row?.content ?? null;
        }
      } catch {
        // Built-in content and WhatsApp are available during interruptions.
      }
      return null;
    })();
  }
  return publishedContent;
}

export function normalizePhone(value) {
  if (!/^\+?[0-9()\s-]+$/.test(value)) return '';
  const digits = value.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}
