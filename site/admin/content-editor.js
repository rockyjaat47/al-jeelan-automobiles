import { extractFields, normalizeContentValue } from '../assets/content.js';

const columns = 'content,updated_at';
const allowedImages = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxImageBytes = 4 * 1024 * 1024;
const lastPublished = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});

function element(tag, className = '', text = '') {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text) item.textContent = text;
  return item;
}

function button(title, appearance = 'secondary', type = 'button') {
  const action = element('button', `button ${appearance}`, title);
  action.type = type;
  return action;
}

function message(status, text = '', kind = '') {
  status.textContent = text;
  status.className = `feedback ${kind}`.trim();
}

function publishedValues(record) {
  return record?.content && typeof record.content === 'object' && !Array.isArray(record.content)
    ? record.content : {};
}

function defaultValue(field) {
  return normalizeContentValue(field, field.defaultValue) ?? field.defaultValue;
}

function validationMessage(field) {
  if (field.type === 'image') return 'Enter an HTTPS image URL or a path in the website assets folder.';
  if (field.type === 'url') return 'Enter a full HTTPS link or a section link such as #enquiry.';
  if (!field.optional) return `Enter text using up to ${field.maxLength} characters.`;
  return `Use up to ${field.maxLength} characters.`;
}

export function createContentEditor({ request, upload }) {
  const host = document.getElementById('content-editor');
  const homepage = new URL('../index.html', location.href);
  let revision = 0;
  let loading = null;
  let view = null;
  let published = null;
  let editing = false;
  let uploads = 0;

  function hasChanges() {
    return Boolean(view && view.controls.some((control) => control.input.value.trim() !== control.initial));
  }

  function protectDraft(event) {
    if (!hasChanges()) return;
    event.preventDefault();
    event.returnValue = '';
  }

  function updateActions() {
    if (!view) return;
    const dirty = hasChanges();
    view.publish.disabled = editing || uploads > 0 || !dirty;
    view.reload.disabled = editing || uploads > 0;
    view.restore.disabled = editing || uploads > 0;
    view.changeState.textContent = dirty ? 'Unpublished changes' : 'No unpublished changes';
    if (dirty) window.addEventListener('beforeunload', protectDraft);
    else window.removeEventListener('beforeunload', protectDraft);
  }

  function reset() {
    revision += 1;
    loading = null;
    view = null;
    published = null;
    editing = false;
    uploads = 0;
    window.removeEventListener('beforeunload', protectDraft);
    host.replaceChildren();
  }

  function selectGroup(groupName) {
    view.select.value = groupName;
    for (const [name, group] of view.groups) group.hidden = name !== groupName;
  }

  function refreshPreview(field, input, photo, empty) {
    const url = normalizeContentValue(field, input.value);
    photo.hidden = !url;
    empty.hidden = Boolean(url);
    if (url) photo.src = new URL(url, homepage).href;
    else photo.removeAttribute('src');
  }

  function makeUpload(field, input, imageStatus) {
    const label = element('label', 'cms-file-label', 'Choose a JPG, PNG or WebP photo');
    const file = element('input');
    file.type = 'file';
    file.accept = [...allowedImages].join(',');
    label.append(file);
    const send = button('Upload photo');
    send.disabled = true;
    file.addEventListener('change', () => {
      send.disabled = !file.files.length;
      message(imageStatus);
    });
    send.addEventListener('click', async () => {
      const selected = file.files[0];
      if (!selected || uploads || editing) return;
      if (!allowedImages.has(selected.type) || !selected.size || selected.size > maxImageBytes) {
        message(imageStatus, 'Choose a JPG, PNG or WebP photo smaller than 4 MB.', 'error');
        return;
      }

      const activeRevision = revision;
      uploads += 1;
      send.disabled = file.disabled = input.disabled = true;
      message(imageStatus, 'Uploading photo…');
      updateActions();
      try {
        const url = await upload(selected);
        if (activeRevision !== revision) return;
        if (!normalizeContentValue(field, url)) throw new Error('Invalid uploaded image URL');
        input.value = url;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        file.value = '';
        message(imageStatus, 'Photo uploaded. Publish changes to show it on the site.', 'success');
      } catch {
        if (activeRevision === revision) {
          message(imageStatus, 'Could not upload this photo. Try again or enter an HTTPS image URL.', 'error');
        }
      } finally {
        if (activeRevision === revision) {
          uploads -= 1;
          file.disabled = input.disabled = false;
          send.disabled = !file.files.length;
          updateActions();
        }
      }
    });
    const row = element('div', 'cms-upload');
    row.append(label, send);
    return row;
  }

  function makeControl(field, record, index) {
    const { type } = field;
    const area = element('div', `cms-field${['multiline', 'image', 'meta'].includes(type) ? ' cms-wide' : ''}`);
    const label = element('label', '', field.label);
    const input = element(['multiline', 'meta'].includes(type) ? 'textarea' : 'input');
    input.id = `cms-field-${index}`;
    input.name = field.key;
    input.maxLength = field.maxLength;
    if (input.tagName === 'TEXTAREA') input.rows = type === 'meta' ? 2 : 3;
    else input.type = 'text';
    label.htmlFor = input.id;
    const original = defaultValue(field);
    const initial = normalizeContentValue(field, publishedValues(record)[field.key]) ?? original;
    input.value = initial;
    const fieldStatus = element('p', 'feedback');
    fieldStatus.id = `cms-field-status-${index}`;
    fieldStatus.setAttribute('role', 'status');
    input.setAttribute('aria-describedby', fieldStatus.id);
    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid');
      message(fieldStatus);
      updateActions();
    });
    area.append(label, input, fieldStatus);

    if (type === 'image') {
      const helper = element('p', 'muted cms-field-help', 'Replace with an uploaded photo or an HTTPS image URL.');
      const preview = element('figure', 'cms-image-preview');
      const photo = element('img');
      photo.alt = `Preview of ${field.label}`;
      photo.referrerPolicy = 'no-referrer';
      const empty = element('span', '', 'Enter a valid image URL to preview.');
      const imageStatus = element('p', 'feedback');
      imageStatus.setAttribute('role', 'status');
      photo.addEventListener('error', () => {
        photo.hidden = true;
        empty.hidden = false;
        empty.textContent = 'This photo could not be loaded.';
      });
      input.addEventListener('change', () => {
        empty.textContent = 'Enter a valid image URL to preview.';
        refreshPreview(field, input, photo, empty);
      });
      preview.append(photo, empty);
      refreshPreview(field, input, photo, empty);
      area.append(helper, preview);
      if (typeof upload === 'function') area.append(makeUpload(field, input, imageStatus), imageStatus);
    } else if (type === 'url') {
      input.spellcheck = false;
      input.autocapitalize = 'off';
    }
    return { field, input, initial, original, fieldStatus, area };
  }

  async function save(event) {
    event.preventDefault();
    if (!view || editing || uploads || !hasChanges()) return;

    const content = { ...publishedValues(published) };
    for (const control of view.controls) {
      const { field, input, original, fieldStatus } = control;
      const value = normalizeContentValue(field, input.value);
      if (value === null && input.value.trim() !== original) {
        selectGroup(field.group);
        input.setAttribute('aria-invalid', 'true');
        message(fieldStatus, validationMessage(field), 'error');
        input.focus();
        return;
      }
      if (value === original || value === null) delete content[field.key];
      else content[field.key] = value;
    }

    const activeRevision = revision;
    editing = true;
    for (const group of view.groups.values()) group.disabled = true;
    updateActions();
    message(view.status, 'Publishing…');
    try {
      const response = await request('site_content', {
        id: 'eq.1', updated_at: `eq.${published.updated_at}`, select: columns,
      }, {
        method: 'PATCH', body: { content }, prefer: 'return=representation',
      });
      const [record] = await response.json();
      if (activeRevision !== revision) return;
      if (!record) {
        message(view.status, 'Someone else published changes. Copy your drafts before reloading the published content.', 'error');
        return;
      }
      published = record;
      for (const control of view.controls) {
        control.initial = normalizeContentValue(control.field, publishedValues(record)[control.field.key]) ?? control.original;
        control.input.value = control.initial;
      }
      view.updated.textContent = dateLabel(record);
      message(view.status, 'Website changes published.', 'success');
    } catch {
      if (activeRevision === revision) message(view.status, 'Could not publish your changes. Your edits are still here. Try again.', 'error');
    } finally {
      if (activeRevision === revision) {
        editing = false;
        for (const group of view.groups.values()) group.disabled = false;
        updateActions();
      }
    }
  }

  function dateLabel(record) {
    const date = new Date(record.updated_at);
    return Number.isNaN(date.getTime()) ? '' : `Last published ${lastPublished.format(date)} IST`;
  }

  function render(fields, record, selectedGroup) {
    const top = element('div', 'cms-toolbar');
    const picker = element('label', 'cms-section-picker', 'Website section');
    const select = element('select');
    picker.append(select);
    const reload = button('Reload published');
    reload.addEventListener('click', () => {
      if (hasChanges() && !window.confirm('Discard unpublished edits and reload the website content?')) return;
      const activeGroup = select.value;
      reset();
      void load(activeGroup);
    });
    top.append(picker, reload);

    const form = element('form', 'panel cms-form');
    form.noValidate = true;
    const groups = new Map();
    const controls = fields.map((field, index) => makeControl(field, record, index));
    for (const control of controls) {
      const name = control.field.group;
      if (!groups.has(name)) {
        const fieldset = element('fieldset', 'cms-fields');
        fieldset.append(element('legend', '', name));
        const option = element('option', '', name);
        option.value = name;
        select.append(option);
        groups.set(name, fieldset);
        form.append(fieldset);
      }
      groups.get(name).append(control.area);
    }
    select.addEventListener('change', () => selectGroup(select.value));

    const status = element('p', 'feedback');
    status.setAttribute('role', 'status');
    const changeState = element('p', 'cms-change-state');
    const updated = element('p', 'muted cms-last-published', dateLabel(record));
    const summary = element('div', 'cms-draft-info');
    summary.append(changeState, updated, status);
    const restore = button('Restore section defaults');
    restore.addEventListener('click', () => {
      for (const control of controls.filter((item) => item.field.group === select.value)) {
        control.input.value = control.original;
        control.input.dispatchEvent(new Event('input', { bubbles: true }));
        control.input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      message(status, 'Section defaults restored in your draft.');
      updateActions();
    });
    const publish = button('Publish changes', 'primary', 'submit');
    const actions = element('div', 'cms-actions');
    const buttons = element('div', 'cms-action-buttons');
    buttons.append(restore, publish);
    actions.append(summary, buttons);
    form.append(actions);
    form.addEventListener('submit', save);

    view = { controls, groups, select, reload, restore, publish, changeState, updated, status };
    host.replaceChildren(top, form);
    const groupNames = [...groups.keys()];
    const firstSection = groupNames.find((name) => name !== 'Search and sharing') ?? groupNames[0];
    selectGroup(groups.has(selectedGroup) ? selectedGroup : firstSection);
    if (selectedGroup) select.focus();
    updateActions();
  }

  function load(selectedGroup) {
    if (view || loading) return loading;
    const activeRevision = revision;
    const notice = element('p', 'notice', 'Loading website content…');
    notice.setAttribute('role', 'status');
    host.replaceChildren(notice);
    loading = (async () => {
      try {
        const [pageResponse, contentResponse] = await Promise.all([
          fetch(homepage, { cache: 'no-cache' }),
          request('site_content', { id: 'eq.1', select: columns }),
        ]);
        if (!pageResponse.ok) throw new Error('Website content template unavailable');
        const [html, [record]] = await Promise.all([pageResponse.text(), contentResponse.json()]);
        const fields = extractFields(new DOMParser().parseFromString(html, 'text/html'));
        if (!record?.updated_at || !fields.length) throw new Error('Website content is not configured');
        if (activeRevision !== revision) return;
        published = record;
        render(fields, record, selectedGroup);
      } catch (error) {
        if (activeRevision !== revision) return;
        notice.textContent = error?.status === 404
          ? 'The content editor will be available after the website database upgrade.'
          : 'Website content could not load. Try again.';
        const retry = button('Try again');
        retry.addEventListener('click', () => void load(selectedGroup));
        host.append(retry);
      } finally {
        if (activeRevision === revision) loading = null;
      }
    })();
    return loading;
  }

  return { load, reset, hasChanges };
}
