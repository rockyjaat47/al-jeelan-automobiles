const limits = {
  text: 180,
  multiline: 1600,
  image: 500,
  'image-alt': 240,
  meta: 320,
  url: 500,
};

const bindingSpecs = [
  { attribute: 'data-edit', kindAttribute: 'data-edit-kind', labelAttribute: 'data-edit-label' },
  { attribute: 'data-edit-alt', type: 'image-alt', labelAttribute: 'data-edit-alt-label' },
  { attribute: 'data-edit-href', type: 'url', labelAttribute: 'data-edit-href-label' },
];

function bindings(page) {
  const result = [];
  for (const element of page.querySelectorAll('[data-edit], [data-edit-alt], [data-edit-href]')) {
    for (const spec of bindingSpecs) {
      const key = element.getAttribute(spec.attribute);
      if (!key || key.length > 128 || !/^[a-z][a-z0-9_-]*(?:\.[a-z0-9][a-z0-9_-]*)*$/.test(key)) continue;

      const type = spec.type ?? element.getAttribute(spec.kindAttribute) ?? 'text';
      if (!Object.hasOwn(limits, type)) continue;

      const customLimit = Number(element.getAttribute('data-edit-max'));
      const maxLength = Number.isInteger(customLimit) && customLimit > 0
        ? Math.min(customLimit, limits[type])
        : limits[type];

      const group = element.closest('[data-content-section]')?.getAttribute('data-content-section');
      result.push({
        element,
        key,
        type,
        label: element.getAttribute(spec.labelAttribute) || key,
        group: group || (type === 'meta' || element.localName === 'title' ? 'Search and sharing' : 'General'),
        maxLength,
        optional: type === 'image-alt' || element.hasAttribute('data-edit-optional'),
      });
    }
  }
  return result;
}

function editableAttribute(type) {
  if (type === 'image') return 'src';
  if (type === 'image-alt') return 'alt';
  if (type === 'meta') return 'content';
  if (type === 'url') return 'href';
  return null;
}

export function extractFields(page) {
  const fields = new Map();
  for (const { element, ...field } of bindings(page)) {
    if (fields.has(field.key)) continue;
    const attribute = editableAttribute(field.type);
    const value = attribute ? element.getAttribute(attribute) : element.textContent;
    fields.set(field.key, { ...field, defaultValue: (value ?? '').trim() });
  }
  return [...fields.values()];
}

export function normalizeContentValue(field, value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length > field.maxLength || (!trimmed && !field.optional)) return null;
  if (!trimmed) return field.type === 'image' || field.type === 'url' ? null : '';
  if (field.type !== 'image' && field.type !== 'url') return trimmed;

  if (field.type === 'url' && /^#[a-z0-9_-]+$/i.test(trimmed)) return trimmed;
  if (
    field.type === 'image' &&
    /^assets\/(?:[a-z0-9_-]+\/)*[a-z0-9_-][a-z0-9_.-]*\.(?:jpe?g|png|webp|avif|gif|svg)$/i.test(trimmed)
  ) return trimmed;

  if (!/^https:\/\//i.test(trimmed) || /[\s\\\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'https:' && !url.username && !url.password && url.href.length <= field.maxLength
      ? url.href : null;
  } catch {
    return null;
  }
}

export function applySiteContent(page, content) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return;
  for (const { element, ...field } of bindings(page)) {
    if (!Object.hasOwn(content, field.key)) continue;

    const value = normalizeContentValue(field, content[field.key]);
    if (value === null) continue;

    const attribute = editableAttribute(field.type);
    if (attribute) element.setAttribute(attribute, value);
    else element.textContent = value;
  }
}
