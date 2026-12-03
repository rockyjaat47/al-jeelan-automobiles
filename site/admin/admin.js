import { config } from '../assets/config.js';
import { createBookingManager } from './bookings.js';
import { createContentEditor } from './content-editor.js';

const $ = (selector) => document.querySelector(selector);
const signInForm = $('#sign-in-form');
const signInFields = $('#sign-in-fields');
const settingsForm = $('#settings-form');
const settingsFields = $('#settings-fields');
const enquiryFilters = $('#enquiry-filters');
const editEnquiryForm = $('#edit-enquiry-form');
const editEnquiryFields = $('#edit-enquiry-fields');
const dialog = $('#enquiry-dialog');
const sections = [...document.querySelectorAll('.view')];
const navButtons = [...document.querySelectorAll('[data-view]')];
const categories = {
  used_vehicle: 'Second-hand vehicle',
  scrap_vehicle: 'Old / scrap vehicle',
  scrap_machinery: 'Scrap items & machinery',
};
const statuses = { new: 'New', contacted: 'Contacted', closed: 'Closed' };
const enquiryColumns = 'id,name,phone,category,area,details,status,notes,created_at,updated_at';
const settingsColumns = 'announcement,instagram_url,facebook_url';
const timeZone = 'Asia/Kolkata';
const shortDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone });
const fullDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone });
const pageSize = 20;
const connection = getConnection();
const sessionKey = `al-jeelan-admin:${location.pathname.replace(/index\.html$/, '')}:${connection?.url}`;
const bookingManager = createBookingManager({ request: adminRequest, categories });
const contentEditor = createContentEditor({ request: adminRequest, upload: uploadWebsiteImage });

let session;
let selectedEnquiry;
let activeView;
let settingsSnapshot;
let page = 0;
let enquiriesRequest = 0;
let settingsRequest = 0;

class ApiError extends Error {
  constructor(status) {
    super(`Request failed (${status})`);
    this.status = status;
  }
}

function getConnection() {
  try {
    const url = new URL(config.supabaseUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    const key = config.supabasePublishableKey.trim();
    if (!key.startsWith('sb_publishable_')) {
      const payload = key.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
      if (JSON.parse(atob(payload)).role !== 'anon') return null;
    }
    return { url: url.origin, key };
  } catch {
    return null;
  }
}

function feedback(selector, message = '', kind = '') {
  const target = $(selector);
  target.textContent = message;
  target.className = `feedback ${kind}`.trim();
}

function storeCredentials(credentials) {
  try {
    if (credentials) sessionStorage.setItem(sessionKey, JSON.stringify(credentials));
    else sessionStorage.removeItem(sessionKey);
  } catch {
    // The active session is still available in memory if storage is blocked.
  }
}

function storedCredentials() {
  try {
    return JSON.parse(sessionStorage.getItem(sessionKey));
  } catch {
    return null;
  }
}

function readCredentials(auth) {
  if (!auth?.access_token || !auth?.refresh_token) throw new Error('Session unavailable');
  return {
    token: auth.access_token,
    refreshToken: auth.refresh_token,
    expiresAt: Date.now() + Number(auth.expires_in ?? 3600) * 1000,
  };
}

function startSession(credentials) {
  session?.controller.abort();
  session = { credentials, controller: new AbortController(), refresh: null };
  storeCredentials(credentials);
}

function clearSession() {
  session?.controller.abort();
  session = null;
  selectedEnquiry = null;
  activeView = null;
  settingsSnapshot = null;
  page = 0;
  enquiriesRequest += 1;
  settingsRequest += 1;
  bookingManager.reset();
  contentEditor.reset();
  if (dialog.open) dialog.close();
  $('#enquiry-rows').replaceChildren();
  $('#detail-fields').replaceChildren();
  for (const selector of ['#call-customer', '#whatsapp-customer']) $(selector).removeAttribute('href');
  enquiryFilters.reset();
  editEnquiryForm.reset();
  settingsForm.reset();
  for (const key of ['total', ...Object.keys(statuses)]) $(`#count-${key}`).textContent = '–';
  for (const selector of ['#enquiries-feedback', '#edit-feedback', '#settings-feedback', '#sign-in-feedback']) feedback(selector);
  for (const section of sections) section.hidden = true;
  $('#dashboard-nav').hidden = true;
  $('#sign-out').hidden = true;
  $('#sign-in-view').hidden = false;
  signInFields.disabled = !connection;
  storeCredentials(null);
}

async function apiRequest(path, { method = 'GET', body, token, prefer, signal, contentType = 'application/json' } = {}) {
  const headers = { apikey: connection.key };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = contentType;
  if (prefer) headers.Prefer = prefer;
  const response = await fetch(`${connection.url}${path}`, {
    method,
    headers,
    body: contentType === 'application/json' ? JSON.stringify(body) : body,
    cache: 'no-store',
    signal,
  });
  if (!response.ok) throw new ApiError(response.status);
  return response;
}

async function refreshSession(current) {
  if (!current.refresh) {
    current.refresh = (async () => {
      try {
        const response = await apiRequest('/auth/v1/token?grant_type=refresh_token', {
          method: 'POST', body: { refresh_token: current.credentials.refreshToken }, signal: current.controller.signal,
        });
        const credentials = readCredentials(await response.json());
        current.controller.signal.throwIfAborted();
        current.credentials = credentials;
        storeCredentials(credentials);
      } catch (error) {
        if (session === current && error instanceof ApiError && [400, 401, 403].includes(error.status)) {
          clearSession();
          feedback('#sign-in-feedback', 'Your session expired. Sign in again to continue.', 'error');
        }
        throw error;
      } finally {
        current.refresh = null;
      }
    })();
  }
  return current.refresh;
}

async function sessionRequest(path, options) {
  const current = session;
  if (!current) throw new DOMException('No active session', 'AbortError');
  const signal = current.controller.signal;
  if (current.credentials.expiresAt <= Date.now() + 30000) await refreshSession(current);
  const token = current.credentials.token;
  try {
    return await apiRequest(path, { ...options, token, signal });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    if (current.credentials.token === token) await refreshSession(current);
    signal.throwIfAborted();
    return apiRequest(path, { ...options, token: current.credentials.token, signal });
  }
}

function adminRequest(table, params = {}, options = {}) {
  const query = new URLSearchParams(params);
  return sessionRequest(`/rest/v1/${table}?${query}`, options);
}

async function uploadWebsiteImage(file) {
  const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  if (!Object.hasOwn(extensions, file.type) || file.size === 0 || file.size > 4 * 1024 * 1024) {
    throw new Error('Choose a JPG, PNG or WebP image up to 4 MB.');
  }
  const path = `website-media/${crypto.randomUUID()}.${extensions[file.type]}`;
  await sessionRequest(`/storage/v1/object/${path}`, { method: 'POST', body: file, contentType: file.type });
  return `${connection.url}/storage/v1/object/public/${path}`;
}

async function isAdministrator() {
  const response = await adminRequest('admin_accounts', { select: 'user_id', limit: '1' });
  return (await response.json()).length === 1;
}

async function showDashboard() {
  const activeSession = session;
  const allowed = await isAdministrator();
  if (session !== activeSession) return;
  if (!allowed) {
    await signOut();
    feedback('#sign-in-feedback', 'This account does not have administrator access.', 'error');
    return;
  }
  $('#dashboard-nav').hidden = false;
  $('#sign-out').hidden = false;
  $('#sign-in-view').hidden = true;
  openView('enquiries');
}

async function signOut() {
  const token = session?.credentials.token;
  clearSession();
  if (token) {
    try {
      await apiRequest('/auth/v1/logout?scope=local', { method: 'POST', token });
    } catch {
      // Local credentials and visible records are already cleared.
    }
  }
}

async function signIn(event) {
  event.preventDefault();
  if (signInFields.disabled) return;
  const formData = new FormData(signInForm);
  signInFields.disabled = true;
  feedback('#sign-in-feedback', 'Signing you in…');
  try {
    const response = await apiRequest('/auth/v1/token?grant_type=password', {
      method: 'POST', body: { email: formData.get('email').trim(), password: formData.get('password') },
    });
    startSession(readCredentials(await response.json()));
    await showDashboard();
  } catch (error) {
    clearSession();
    const denied = error instanceof ApiError && [400, 401, 422].includes(error.status);
    feedback('#sign-in-feedback', denied ? 'Check your email address and password.' : 'Could not sign in. Check the connection and try again.', 'error');
  } finally {
    signInForm.elements.password.value = '';
    signInFields.disabled = !connection;
  }
}

function openView(view) {
  if (!session || activeView === view) return;
  activeView = view;
  for (const section of sections) section.hidden = section.id !== `${view}-view`;
  for (const button of navButtons) {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  $(`#${view}-title`).focus();
  if (view === 'enquiries') loadEnquiries();
  if (view === 'bookings') bookingManager.load();
  if (view === 'content') contentEditor.load();
  if (view === 'settings') loadSettings();
}

function resultCount(response) {
  const count = response.headers.get('Content-Range')?.split('/')[1];
  return /^\d+$/.test(count ?? '') ? Number(count) : null;
}

async function statusCounts() {
  const counts = await Promise.all(Object.keys(statuses).map(async (status) => {
    const response = await adminRequest('enquiries', { select: 'id', status: `eq.${status}`, limit: '1' }, { method: 'HEAD', prefer: 'count=exact' });
    return [status, resultCount(response)];
  }));
  const total = counts.every(([, count]) => count !== null) ? counts.reduce((sum, [, count]) => sum + count, 0) : null;
  return [...counts, ['total', total]];
}

function searchFilter(value) {
  const term = value.replace(/[\\%,()."_*]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!term) return '';
  const filters = ['name', 'phone', 'area', 'details'].map((field) => `${field}.ilike.*${term}*`);
  const normalizedPhone = value.replace(/\D/g, '');
  if (normalizedPhone.length >= 6 && /^[+\d() -]+$/.test(value.trim())) {
    filters.push(`phone.ilike.*${normalizedPhone.slice(-10)}*`);
  }
  for (const [key, label] of Object.entries(categories)) {
    if (label.toLowerCase().includes(term.toLowerCase())) filters.push(`category.eq.${key}`);
  }
  return `(${filters.join(',')})`;
}

async function loadEnquiries() {
  const request = ++enquiriesRequest;
  const filter = $('#status-filter').value;
  const search = searchFilter($('#search').value);
  const offset = page * pageSize;
  const params = { select: enquiryColumns, order: 'created_at.desc,id.desc', limit: String(pageSize), offset: String(offset) };
  if (filter !== 'all') params.status = `eq.${filter}`;
  if (search) params.or = search;
  $('#refresh-enquiries').disabled = true;
  $('#table-wrap').hidden = true;
  $('#pagination').hidden = true;
  feedback('#enquiries-feedback', 'Loading enquiries…');
  try {
    const [response, counts] = await Promise.all([
      adminRequest('enquiries', params, { prefer: 'count=exact' }),
      statusCounts(),
    ]);
    const rows = await response.json();
    if (request !== enquiriesRequest) return;
    const total = resultCount(response);
    if (!rows.length && page > 0) {
      page = Math.max(0, Math.ceil((total ?? offset) / pageSize) - 1);
      return loadEnquiries();
    }
    for (const [key, count] of counts) $(`#count-${key}`).textContent = count === null ? '–' : count.toLocaleString('en-IN');
    $('#enquiry-rows').replaceChildren(...rows.map(createEnquiryRow));
    $('#table-wrap').hidden = rows.length === 0;
    $('#pagination').hidden = rows.length === 0;
    $('#previous-page').disabled = page === 0;
    $('#next-page').disabled = total === null ? rows.length < pageSize : offset + rows.length >= total;
    const rowRange = `${(offset + 1).toLocaleString('en-IN')}–${(offset + rows.length).toLocaleString('en-IN')}`;
    $('#page-info').textContent = total === null ? rowRange : `${rowRange} of ${total.toLocaleString('en-IN')}`;
    feedback('#enquiries-feedback', rows.length ? '' : (search || filter !== 'all' ? 'No enquiries match these filters.' : 'Website enquiries will appear here as they arrive.'));
  } catch (error) {
    if (request === enquiriesRequest && error instanceof ApiError && error.status === 416 && page > 0) {
      page = 0;
      return loadEnquiries();
    }
    if (request === enquiriesRequest && error.name !== 'AbortError') feedback('#enquiries-feedback', 'Could not load enquiries. Check the connection and refresh.', 'error');
  } finally {
    if (request === enquiriesRequest) $('#refresh-enquiries').disabled = false;
  }
}

function element(tag, content, className = '') {
  const node = document.createElement(tag);
  node.textContent = content;
  if (className) node.className = className;
  return node;
}

function createEnquiryRow(enquiry) {
  const row = document.createElement('tr');
  row.setAttribute('role', 'row');
  const customer = row.insertCell();
  customer.append(element('strong', enquiry.name), element('span', `+91 ${enquiry.phone}`, 'muted'));
  row.insertCell().append(element('span', categories[enquiry.category]), element('span', enquiry.area, 'muted'));
  const date = element('time', shortDate.format(new Date(enquiry.created_at)));
  date.dateTime = enquiry.created_at;
  row.insertCell().append(date);
  row.insertCell().append(element('span', statuses[enquiry.status], `badge ${enquiry.status}`));
  const button = element('button', 'Open', 'button secondary');
  button.type = 'button';
  button.setAttribute('aria-label', `Open enquiry from ${enquiry.name}`);
  button.addEventListener('click', () => openEnquiry(enquiry));
  row.insertCell().append(button);
  for (const cell of row.cells) cell.setAttribute('role', 'cell');
  return row;
}

function detail(label, content) {
  const group = document.createElement('div');
  group.append(element('dt', label), element('dd', content));
  return group;
}

function openEnquiry(enquiry) {
  selectedEnquiry = enquiry;
  $('#detail-fields').replaceChildren(
    detail('Customer', enquiry.name),
    detail('Phone', `+91 ${enquiry.phone}`),
    detail('Category', categories[enquiry.category]),
    detail('Area', enquiry.area),
    detail('Received', fullDate.format(new Date(enquiry.created_at))),
    detail('Details', enquiry.details || 'No extra details provided.'),
  );
  $('#call-customer').href = `tel:+91${enquiry.phone}`;
  $('#whatsapp-customer').href = `https://wa.me/91${enquiry.phone}`;
  editEnquiryForm.elements.status.value = enquiry.status;
  editEnquiryForm.elements.notes.value = enquiry.notes;
  editEnquiryFields.disabled = false;
  feedback('#edit-feedback');
  dialog.showModal();
}

async function saveEnquiry(event) {
  event.preventDefault();
  if (editEnquiryFields.disabled || !selectedEnquiry) return;
  const enquiry = selectedEnquiry;
  const fields = new FormData(editEnquiryForm);
  editEnquiryFields.disabled = true;
  feedback('#edit-feedback', 'Saving enquiry…');
  try {
    const response = await adminRequest('enquiries', { id: `eq.${enquiry.id}`, updated_at: `eq.${enquiry.updated_at}`, select: 'id' }, {
      method: 'PATCH', prefer: 'return=representation', body: { status: fields.get('status'), notes: fields.get('notes').trim() },
    });
    const rows = await response.json();
    if (!session) return;
    if (!rows.length) {
      if (selectedEnquiry === enquiry) feedback('#edit-feedback', 'This enquiry changed. Close it and reopen it from the refreshed list.', 'error');
      loadEnquiries();
      return;
    }
    if (selectedEnquiry === enquiry) dialog.close();
    loadEnquiries();
  } catch (error) {
    if (selectedEnquiry === enquiry && error.name !== 'AbortError') feedback('#edit-feedback', 'Could not save the enquiry. Your changes are still here. Try again.', 'error');
  } finally {
    if (selectedEnquiry === enquiry) editEnquiryFields.disabled = false;
  }
}

async function loadSettings() {
  const request = ++settingsRequest;
  settingsFields.disabled = true;
  $('#refresh-settings').disabled = true;
  feedback('#settings-feedback', 'Loading website settings…');
  try {
    const response = await adminRequest('site_settings', { id: 'eq.1', select: settingsColumns });
    const [settings] = await response.json();
    if (request !== settingsRequest) return;
    if (!settings) throw new Error('Settings row missing');
    settingsSnapshot = settings;
    for (const key of settingsColumns.split(',')) settingsForm.elements[key].value = settings[key];
    settingsFields.disabled = false;
    feedback('#settings-feedback');
  } catch (error) {
    if (request === settingsRequest && error.name !== 'AbortError') feedback('#settings-feedback', 'Could not load website settings. Use Reload settings to try again.', 'error');
  } finally {
    if (request === settingsRequest) $('#refresh-settings').disabled = false;
  }
}

function profileUrl(value, platform) {
  if (!value.trim()) return '';
  const hosts = platform === 'instagram' ? ['www.instagram.com', 'instagram.com'] : ['www.facebook.com', 'm.facebook.com', 'facebook.com'];
  const url = new URL(value.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.includes(url.hostname) || url.pathname === '/' || url.href.length > 500) {
    throw new Error('Invalid profile URL');
  }
  return url.href;
}

async function saveSettings(event) {
  event.preventDefault();
  if (settingsFields.disabled || !settingsSnapshot) return;
  const fields = new FormData(settingsForm);
  const updates = { announcement: fields.get('announcement').trim() };
  for (const platform of ['instagram', 'facebook']) {
    const name = `${platform}_url`;
    try {
      updates[name] = profileUrl(fields.get(name), platform);
    } catch {
      const label = platform === 'instagram' ? 'Instagram' : 'Facebook';
      feedback('#settings-feedback', `Enter a full HTTPS link to your ${label} profile.`, 'error');
      settingsForm.elements[name].focus();
      return;
    }
  }
  const changes = Object.fromEntries(Object.entries(updates).filter(([key, value]) => settingsSnapshot[key] !== value));
  if (!Object.keys(changes).length) {
    feedback('#settings-feedback', 'Website settings are up to date.', 'success');
    return;
  }
  const request = ++settingsRequest;
  settingsFields.disabled = true;
  $('#refresh-settings').disabled = true;
  feedback('#settings-feedback', 'Saving website settings…');
  try {
    const response = await adminRequest('site_settings', { id: 'eq.1', select: settingsColumns }, {
      method: 'PATCH', prefer: 'return=representation', body: changes,
    });
    const [settings] = await response.json();
    if (request !== settingsRequest) return;
    if (!settings) throw new Error('Settings update unavailable');
    settingsSnapshot = settings;
    for (const key of settingsColumns.split(',')) settingsForm.elements[key].value = settings[key];
    feedback('#settings-feedback', 'Website settings saved.', 'success');
  } catch (error) {
    if (request === settingsRequest && error.name !== 'AbortError') feedback('#settings-feedback', 'Could not save settings. Your changes are still here. Try again.', 'error');
  } finally {
    if (request === settingsRequest) {
      settingsFields.disabled = false;
      $('#refresh-settings').disabled = false;
    }
  }
}

async function initialize() {
  if (!connection) {
    $('#setup-note').hidden = false;
    return;
  }
  const credentials = storedCredentials();
  if (!credentials?.token || !credentials.refreshToken || !Number.isFinite(credentials.expiresAt)) {
    signInFields.disabled = false;
    return;
  }
  startSession(credentials);
  feedback('#sign-in-feedback', 'Restoring your session…');
  try {
    await showDashboard();
  } catch (error) {
    if (session) {
      clearSession();
      if (error.name !== 'AbortError') feedback('#sign-in-feedback', 'Sign in again to open your dashboard.', 'error');
    }
  }
}

signInForm.addEventListener('submit', signIn);
$('#sign-out').addEventListener('click', () => {
  if (!contentEditor.hasChanges() || window.confirm('Discard unsaved website edits and sign out?')) signOut();
});
$('#refresh-enquiries').addEventListener('click', loadEnquiries);
$('#refresh-settings').addEventListener('click', loadSettings);
for (const button of navButtons) button.addEventListener('click', () => openView(button.dataset.view));
enquiryFilters.addEventListener('submit', (event) => {
  event.preventDefault();
  page = 0;
  loadEnquiries();
});
$('#status-filter').addEventListener('change', () => enquiryFilters.requestSubmit());
$('#previous-page').addEventListener('click', () => {
  page -= 1;
  loadEnquiries();
});
$('#next-page').addEventListener('click', () => {
  page += 1;
  loadEnquiries();
});
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  selectedEnquiry = null;
  $('#detail-fields').replaceChildren();
  for (const selector of ['#call-customer', '#whatsapp-customer']) $(selector).removeAttribute('href');
  editEnquiryForm.reset();
});
editEnquiryForm.addEventListener('submit', saveEnquiry);
settingsForm.addEventListener('submit', saveSettings);

initialize();
