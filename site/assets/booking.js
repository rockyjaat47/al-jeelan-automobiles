import { dataApi, normalizePhone, readPublishedContent, setStatus, whatsappUrl } from './service.js';

const $ = (selector) => document.querySelector(selector);
const form = $('#booking-form');
const submit = $('#booking-submit');
const status = $('#booking-status');
const whatsapp = $('#booking-whatsapp');
const dateField = $('#booking-date');
const receipt = $('#booking-receipt');
const receiptRef = $('#receipt-reference');
const tracker = $('#track-booking');
const trackForm = $('#booking-tracker-form');
const trackStatus = $('#tracking-status');
const trackSubmit = trackForm.querySelector('button[type="submit"]');
const kinds = { inspection: 'Inspection', callback: 'Callback' };
const categories = { used_vehicle: 'Second-hand vehicle', scrap_vehicle: 'Old / scrap vehicle', scrap_machinery: 'Scrap items & machinery' };
const windows = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };
const labels = { requested: 'Awaiting confirmation', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' };
const indiaDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const displayDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const referencePattern = /^AJ-[A-F0-9]{12}$/;
let attempt;
let onlineBooking = false;

function read(formElement, field) {
  return formElement.elements.namedItem(field).value.trim();
}

function updateDateBounds() {
  const parts = Object.fromEntries(indiaDate.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const lastDate = new Date(`${today}T00:00:00Z`);
  lastDate.setUTCDate(lastDate.getUTCDate() + 60);
  dateField.min = today;
  dateField.max = lastDate.toISOString().slice(0, 10);
}

function bookingDetails() {
  return {
    p_name: read(form, 'name'),
    p_phone: normalizePhone(read(form, 'phone')),
    p_category: read(form, 'category'),
    p_area: read(form, 'area'),
    p_details: read(form, 'details'),
    p_kind: read(form, 'kind'),
    p_requested_date: read(form, 'requested_date'),
    p_requested_window: read(form, 'requested_window'),
  };
}

function updateWhatsapp() {
  const details = bookingDetails();
  const fields = [
    ['Appointment type', kinds[details.p_kind]],
    ['Item', categories[details.p_category]],
    ['Name', details.p_name],
    ['Area', details.p_area],
    ['Preferred date', details.p_requested_date],
    ['Preferred window (India time)', windows[details.p_requested_window]],
    ['Details', details.p_details],
  ];
  const lines = ['Hi Al-Jeelan Automobiles. I’d like to request an inspection or callback.'];
  for (const [label, value] of fields) {
    if (value) lines.push(`${label}: ${value}`);
  }
  whatsapp.href = whatsappUrl(lines.join('\n'));
}

function validate(formElement, checks) {
  for (const [field, passed, message] of checks) {
    const input = formElement.elements.namedItem(field);
    input.setCustomValidity(passed ? '' : message);
    if (!passed) {
      input.reportValidity();
      return false;
    }
  }
  return true;
}

async function callBookingApi(name, fields) {
  const response = await dataApi(`rpc/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  });
  if (!response.ok) throw new Error('Booking service unavailable');
  return response.json();
}

async function requestBooking(event) {
  event.preventDefault();
  if (submit.disabled) return;
  setStatus(status, '');
  setStatus($('#copy-booking-status'), '');
  receipt.hidden = true;
  updateDateBounds();

  const details = bookingDetails();
  const valid = validate(form, [
    ['kind', Object.hasOwn(kinds, details.p_kind), 'Choose an appointment type.'],
    ['category', Object.hasOwn(categories, details.p_category), 'Choose an item type.'],
    ['name', [...details.p_name].length >= 2 && [...details.p_name].length <= 80, 'Enter a name with 2 to 80 characters.'],
    ['phone', /^[6-9][0-9]{9}$/.test(details.p_phone), 'Enter a valid 10-digit Indian mobile number.'],
    ['area', [...details.p_area].length >= 2 && [...details.p_area].length <= 100, 'Enter a locality with 2 to 100 characters.'],
    ['requested_date', details.p_requested_date >= dateField.min && details.p_requested_date <= dateField.max, 'Choose a date from today through the next 60 days.'],
    ['requested_window', Object.hasOwn(windows, details.p_requested_window), 'Choose a time window.'],
    ['details', [...details.p_details].length <= 1000, 'Keep the details within 1,000 characters.'],
  ]);
  if (!valid) return;

  if (!onlineBooking) {
    updateWhatsapp();
    whatsapp.click();
    setStatus(status, 'Send the prepared WhatsApp message to ask the team for an appointment.');
    return;
  }
  if (read(form, 'website')) {
    setStatus(status, 'We couldn’t submit this request. Please contact us on WhatsApp.', 'error');
    return;
  }

  const fingerprint = JSON.stringify(details);
  form.setAttribute('aria-busy', 'true');
  submit.disabled = true;
  setStatus(status, 'Sending your booking request…');
  try {
    if (attempt?.fingerprint !== fingerprint) attempt = { fingerprint, id: crypto.randomUUID() };
    const reference = await callBookingApi('request_booking', { ...details, p_id: attempt.id });
    if (!referencePattern.test(reference)) throw new Error('Booking reference unavailable');
    attempt = undefined;
    receiptRef.textContent = reference;
    receipt.hidden = false;
    $('#tracking-reference').value = reference;
    $('#tracking-phone').value = details.p_phone;
    setStatus(trackStatus, '');
    if (JSON.stringify(bookingDetails()) === fingerprint) form.reset();
    updateWhatsapp();
    setStatus(status, 'Request received. The team will review your preferred slot.', 'success');
    status.focus({ preventScroll: true });
  } catch {
    setStatus(status, 'We couldn’t confirm that the request was received. Retry here or ask on WhatsApp.', 'error');
  } finally {
    form.removeAttribute('aria-busy');
    submit.disabled = false;
  }
}

function bookingSummary(booking) {
  const heading = `${kinds[booking.kind] ?? 'Booking'} · ${labels[booking.status] ?? 'Status unavailable'}`;
  if (booking.status === 'cancelled') return `${heading}. Contact us if you’d like to arrange another appointment.`;
  const appointed = ['confirmed', 'completed'].includes(booking.status) && booking.scheduled_date && booking.scheduled_window;
  const date = appointed ? booking.scheduled_date : booking.requested_date;
  const windowLabel = windows[appointed ? booking.scheduled_window : booking.requested_window];
  if (!date || !windowLabel) return heading;
  const day = displayDate.format(new Date(`${date}T12:00:00Z`));
  return `${heading}. ${appointed ? 'Scheduled slot' : 'Preferred slot'} · ${day}, ${windowLabel} (India time).`;
}

async function trackBooking(event) {
  event.preventDefault();
  if (trackSubmit.disabled) return;
  const reference = read(trackForm, 'reference').toUpperCase();
  const phone = normalizePhone(read(trackForm, 'phone'));
  if (!validate(trackForm, [
    ['reference', referencePattern.test(reference), 'Enter the booking reference starting with AJ-.'],
    ['phone', /^[6-9][0-9]{9}$/.test(phone), 'Enter a valid 10-digit Indian mobile number.'],
  ])) return;
  trackSubmit.disabled = true;
  trackForm.setAttribute('aria-busy', 'true');
  setStatus(trackStatus, 'Checking your booking…');
  try {
    const [booking] = await callBookingApi('track_booking', { p_reference: reference, p_phone: phone });
    if (booking) setStatus(trackStatus, bookingSummary(booking), 'success');
    else setStatus(trackStatus, 'No match. Check the reference and mobile number and try again.', 'error');
  } catch {
    setStatus(trackStatus, 'Booking status is unavailable right now. Please try again or call the team.', 'error');
  } finally {
    trackForm.removeAttribute('aria-busy');
    trackSubmit.disabled = false;
  }
}

updateDateBounds();
dateField.addEventListener('focus', updateDateBounds);
for (const editable of [form, trackForm]) {
  editable.addEventListener('input', (event) => event.target.setCustomValidity?.(''));
}
form.addEventListener('input', updateWhatsapp);
form.addEventListener('change', updateWhatsapp);
form.addEventListener('submit', requestBooking);
trackForm.addEventListener('submit', trackBooking);
$('#go-to-tracker').addEventListener('click', () => {
  tracker.open = true;
  $('#tracking-reference').focus({ preventScroll: true });
});
$('#copy-booking-reference').addEventListener('click', async () => {
  const feedback = $('#copy-booking-status');
  try {
    await navigator.clipboard.writeText(receiptRef.textContent);
    setStatus(feedback, 'Booking reference copied.');
  } catch {
    setStatus(feedback, 'Select the reference above to copy it.');
  }
});
updateWhatsapp();
const onlineLabel = submit.textContent;
submit.textContent = 'Continue on WhatsApp';
submit.disabled = false;
submit.hidden = false;
setStatus(trackStatus, 'Contact us by phone or WhatsApp for a status update.');

if (await readPublishedContent() !== null) {
  onlineBooking = true;
  submit.textContent = onlineLabel;
  setStatus(trackStatus, '');
  trackSubmit.disabled = false;
  trackForm.hidden = false;
}
