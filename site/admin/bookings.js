const bookingColumns = 'id,reference,name,phone,category,area,details,kind,requested_date,requested_window,scheduled_date,scheduled_window,status,notes,created_at,updated_at';
const statuses = { requested: 'Requested', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' };
const kinds = { inspection: 'Inspection', callback: 'Callback' };
const windows = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };
const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });
const pageSize = 20;

function dateLabel(value) {
  return dateFormat.format(new Date(`${value}T00:00:00Z`));
}

function slotLabel(date, window) {
  return date && window ? `${dateLabel(date)} · ${windows[window]} IST` : 'Not assigned';
}

function searchQuery(value) {
  const term = value.replace(/[^\p{L}\p{N}\p{M}\s+-]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!term) return '';
  const fields = ['reference', 'name', 'phone', 'area'].map((field) => `${field}.ilike.*${term}*`);
  const phone = value.replace(/\D/g, '').slice(-10);
  if (phone.length >= 6 && /^[+\d()\s-]+$/.test(value)) fields.push(`phone.ilike.*${phone}*`);
  return `(${fields.join(',')})`;
}

function textElement(tag, text, classes = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (classes) node.className = classes;
  return node;
}

function detail(label, value) {
  const item = document.createElement('div');
  item.append(textElement('dt', label), textElement('dd', value));
  return item;
}

function whatsappLink(booking) {
  let update = 'We received your request and are checking the preferred appointment.';
  if (booking.status === 'confirmed') {
    update = `Your ${kinds[booking.kind].toLowerCase()} is confirmed for ${slotLabel(booking.scheduled_date, booking.scheduled_window)}.`;
  } else if (booking.status === 'cancelled' || booking.status === 'completed') {
    update = `Your appointment was marked ${booking.status}.`;
  }
  const link = new URL(`https://wa.me/91${booking.phone}`);
  link.searchParams.set('text', `Hi ${booking.name}, this is Al-Jeelan Automobiles about booking ${booking.reference}. ${update}`);
  return link.href;
}

export function createBookingManager({ request, categories }) {
  const $ = (selector) => document.querySelector(selector);
  const filters = $('#booking-filters');
  const refresh = $('#refresh-bookings');
  const rows = $('#booking-rows');
  const table = $('#bookings-table-wrap');
  const pagination = $('#booking-pagination');
  const previous = $('#booking-previous');
  const next = $('#booking-next');
  const dialog = $('#booking-dialog');
  const details = $('#booking-detail-fields');
  const editForm = $('#edit-booking-form');
  const editFields = $('#edit-booking-fields');
  const callLink = $('#booking-call');
  const messageLink = $('#booking-whatsapp');
  let selected;
  let page = 0;
  let listRequest = 0;
  let lifecycle = 0;

  function feedback(selector, message = '', kind = '') {
    const node = $(selector);
    node.textContent = message;
    node.className = `feedback ${kind}`.trim();
  }

  function openBooking(booking) {
    selected = booking;
    details.replaceChildren(
      detail('Reference', booking.reference),
      detail('Appointment type', kinds[booking.kind]),
      detail('Customer', booking.name),
      detail('Phone', `+91 ${booking.phone}`),
      detail('Item type', categories[booking.category]),
      detail('Area', booking.area),
      detail('Preferred slot', slotLabel(booking.requested_date, booking.requested_window)),
      detail('Assigned slot', slotLabel(booking.scheduled_date, booking.scheduled_window)),
      detail('Request details', booking.details || 'No additional details provided.'),
    );
    callLink.href = `tel:+91${booking.phone}`;
    messageLink.href = whatsappLink(booking);
    editForm.elements.status.value = booking.status;
    editForm.elements.scheduled_date.value = booking.scheduled_date ?? '';
    editForm.elements.scheduled_window.value = booking.scheduled_window ?? '';
    editForm.elements.notes.value = booking.notes;
    editFields.disabled = false;
    feedback('#edit-booking-feedback');
    dialog.showModal();
  }

  function bookingRow(booking) {
    const row = document.createElement('tr');
    row.setAttribute('role', 'row');
    row.insertCell().append(textElement('strong', booking.name), textElement('span', `+91 ${booking.phone}`, 'muted'));
    row.insertCell().append(textElement('strong', booking.reference, 'booking-reference'), textElement('span', `${kinds[booking.kind]} · ${booking.area}`, 'muted'));
    const hasSchedule = Boolean(booking.scheduled_date);
    const date = hasSchedule ? booking.scheduled_date : booking.requested_date;
    const window = hasSchedule ? booking.scheduled_window : booking.requested_window;
    const dateNode = textElement('time', dateLabel(date));
    dateNode.dateTime = date;
    row.insertCell().append(dateNode, textElement('span', `${hasSchedule ? 'Assigned' : 'Preferred'} · ${windows[window]}`, 'muted'));
    row.insertCell().append(textElement('span', statuses[booking.status], `badge ${booking.status}`));
    const open = textElement('button', 'Manage', 'button secondary');
    open.type = 'button';
    open.setAttribute('aria-label', `Manage booking ${booking.reference}`);
    open.addEventListener('click', () => openBooking(booking));
    row.insertCell().append(open);
    for (const cell of row.cells) cell.setAttribute('role', 'cell');
    return row;
  }

  async function load(successMessage = '') {
    const operation = ++listRequest;
    const controls = filters.elements;
    const status = controls.status.value;
    const kind = controls.kind.value;
    const search = searchQuery(controls.search.value);
    const offset = page * pageSize;
    const params = {
      select: bookingColumns, order: 'created_at.desc,id.desc', limit: String(pageSize), offset: String(offset),
    };
    if (status !== 'all') params.status = `eq.${status}`;
    if (kind !== 'all') params.kind = `eq.${kind}`;
    if (search) params.or = search;
    refresh.disabled = true;
    table.hidden = true;
    pagination.hidden = true;
    feedback('#bookings-feedback', successMessage || 'Loading bookings…', successMessage ? 'success' : '');
    try {
      const response = await request('bookings', params, { prefer: 'count=exact' });
      const bookings = await response.json();
      if (operation !== listRequest) return;
      if (!bookings.length && page > 0) {
        page = 0;
        return load(successMessage);
      }
      const count = response.headers.get('Content-Range')?.split('/')[1] ?? '';
      const total = /^\d+$/.test(count) ? Number(count) : null;
      rows.replaceChildren(...bookings.map(bookingRow));
      table.hidden = !bookings.length;
      const end = offset + bookings.length;
      previous.disabled = page === 0;
      next.disabled = total === null ? bookings.length < pageSize : end >= total;
      pagination.hidden = !page && next.disabled;
      $('#booking-page-info').textContent = total === null ? `Page ${page + 1}` : `Showing ${offset + 1}–${end} of ${total}`;
      const emptyMessage = status === 'all' && kind === 'all' && !search
        ? 'Inspection and callback requests will appear here.'
        : 'No bookings match these filters.';
      const message = [successMessage, bookings.length ? '' : emptyMessage].filter(Boolean).join(' ');
      feedback('#bookings-feedback', message, successMessage ? 'success' : '');
    } catch (error) {
      if (operation !== listRequest || error.name === 'AbortError') return;
      if (error.status === 416 && page > 0) {
        page = 0;
        return load(successMessage);
      }
      const message = error.status === 404
        ? 'Online booking management will be available after the website database upgrade.'
        : 'Could not load bookings. Check the connection and try again.';
      feedback('#bookings-feedback', message, 'error');
    } finally {
      if (operation === listRequest) refresh.disabled = false;
    }
  }

  function clearDetail() {
    selected = null;
    details.replaceChildren();
    for (const link of [callLink, messageLink]) link.removeAttribute('href');
    editForm.reset();
    feedback('#edit-booking-feedback');
  }

  function reset() {
    lifecycle += 1;
    listRequest += 1;
    page = 0;
    if (dialog.open) dialog.close();
    clearDetail();
    filters.reset();
    rows.replaceChildren();
    table.hidden = true;
    pagination.hidden = true;
    refresh.disabled = false;
    feedback('#bookings-feedback');
  }

  async function save(event) {
    event.preventDefault();
    if (!selected || editFields.disabled) return;
    const booking = selected;
    const currentLifecycle = lifecycle;
    const fields = new FormData(editForm);
    const status = fields.get('status');
    const date = status === 'requested' ? null : fields.get('scheduled_date') || null;
    const window = status === 'requested' ? null : fields.get('scheduled_window') || null;
    const notes = fields.get('notes').trim();
    if (Boolean(date) !== Boolean(window) || (['confirmed', 'completed'].includes(status) && !date)) {
      feedback('#edit-booking-feedback', 'Choose both an assigned date and a time window.', 'error');
      editForm.elements[date ? 'scheduled_window' : 'scheduled_date'].focus();
      return;
    }
    if (status === booking.status && date === booking.scheduled_date && window === booking.scheduled_window && notes === booking.notes) {
      feedback('#edit-booking-feedback', 'This booking is up to date.', 'success');
      return;
    }
    editFields.disabled = true;
    feedback('#edit-booking-feedback', 'Saving booking…');
    try {
      const response = await request('bookings', { id: `eq.${booking.id}`, updated_at: `eq.${booking.updated_at}`, select: 'id' }, {
        method: 'PATCH',
        prefer: 'return=representation',
        body: { status, scheduled_date: date, scheduled_window: window, notes },
      });
      const saved = await response.json();
      if (currentLifecycle !== lifecycle) return;
      if (!saved.length) {
        if (selected === booking) feedback('#edit-booking-feedback', 'This booking changed. Reopen it from the refreshed list before saving.', 'error');
        load();
        return;
      }
      if (selected === booking) {
        dialog.close();
        $('#bookings-title').focus();
      }
      load(`Booking ${booking.reference} saved.`);
    } catch (error) {
      if (selected === booking && error.name !== 'AbortError') {
        feedback('#edit-booking-feedback', 'Could not save the booking. Your changes are still here. Check the schedule and try again.', 'error');
      }
    } finally {
      if (selected === booking) editFields.disabled = false;
    }
  }

  refresh.addEventListener('click', () => load());
  filters.addEventListener('submit', (event) => {
    event.preventDefault();
    page = 0;
    load();
  });
  for (const field of [filters.elements.status, filters.elements.kind]) {
    field.addEventListener('change', () => filters.requestSubmit());
  }
  previous.addEventListener('click', () => {
    page -= 1;
    load();
  });
  next.addEventListener('click', () => {
    page += 1;
    load();
  });
  $('#booking-use-preferred').addEventListener('click', () => {
    if (!selected) return;
    editForm.elements.scheduled_date.value = selected.requested_date;
    editForm.elements.scheduled_window.value = selected.requested_window;
    if (editForm.elements.status.value === 'requested') editForm.elements.status.value = 'confirmed';
    feedback('#edit-booking-feedback');
  });
  editForm.elements.status.addEventListener('change', () => {
    if (editForm.elements.status.value === 'requested') {
      editForm.elements.scheduled_date.value = '';
      editForm.elements.scheduled_window.value = '';
    }
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open) clearDetail();
  });
  editForm.addEventListener('submit', save);

  return { load, reset };
}
