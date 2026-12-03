import { config } from './config.js';
import { backendConfigured, dataApi, normalizePhone, setStatus, whatsappUrl } from './service.js';


const categories = {
  used_vehicle: 'Second-hand vehicle',
  scrap_vehicle: 'Old / scrap vehicle',
  scrap_machinery: 'Scrap items & machinery',
};

const topicReplies = {
  used_vehicle: 'We buy all types of second-hand vehicles. Send the make, model, year and your area so the team can review the details.',
  scrap_vehicle: 'We buy old, scrap and accident-damaged vehicles. Share the make, model, condition and location. You can attach photos in WhatsApp.',
  scrap_machinery: 'We buy all types of scrap: iron, steel, copper, brass, aluminium, batteries, old machinery, motors and more. Share the type of scrap, approximate quantity or weight and location with the team. You can attach photos in WhatsApp.',
};

function setUpNavigation() {
  const toggle = document.getElementById('nav-toggle');
  const menu = document.getElementById('site-menu');

  function setExpanded(expanded) {
    toggle.setAttribute('aria-expanded', String(expanded));
    menu.classList.toggle('is-open', expanded);
  }

  toggle.addEventListener('click', () => {
    setExpanded(toggle.getAttribute('aria-expanded') !== 'true');
  });

  menu.addEventListener('click', (event) => {
    if (event.target.closest('a')) setExpanded(false);
  });

  document.addEventListener('click', (event) => {
    if (!menu.contains(event.target) && !toggle.contains(event.target)) setExpanded(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      setExpanded(false);
      toggle.focus();
    }
  });
}

function setUpEnquiry() {
  const form = document.getElementById('enquiry-form');
  const submit = document.getElementById('enquiry-submit');
  const status = document.getElementById('enquiry-status');
  const whatsappLink = document.getElementById('enquiry-whatsapp');
  const categoryField = form.elements.namedItem('category');
  let attempt;
  let submitting = false;

  if (backendConfigured) submit.querySelector('.button-label').textContent = 'Send enquiry';

  function readForm() {
    const formData = new FormData(form);
    return {
      name: formData.get('name').trim(),
      phone: formData.get('phone').trim(),
      category: formData.get('category'),
      area: formData.get('area').trim(),
      details: formData.get('details').trim(),
    };
  }

  function updateWhatsapp() {
    const enquiry = readForm();
    const fields = [
      ['What I’m selling', categories[enquiry.category]],
      ['Name', enquiry.name],
      ['Phone', enquiry.phone],
      ['Area', enquiry.area],
      ['Details', enquiry.details],
    ];
    const lines = ['Hi Al-Jeelan Automobiles! I’d like to sell an item.'];
    fields.forEach(([label, value]) => {
      if (value) lines.push(`${label}: ${value}`);
    });
    whatsappLink.href = whatsappUrl(lines.join('\n'));
  }

  function clearFieldError(event) {
    if (typeof event.target.setCustomValidity === 'function') event.target.setCustomValidity('');
    updateWhatsapp();
  }

  form.addEventListener('input', clearFieldError);
  form.addEventListener('change', updateWhatsapp);
  whatsappLink.addEventListener('click', updateWhatsapp);
  updateWhatsapp();

  for (const link of document.querySelectorAll('a[data-category]')) {
    link.addEventListener('click', () => {
      if (!Object.hasOwn(categories, link.dataset.category)) return;
      categoryField.value = link.dataset.category;
      categoryField.setCustomValidity('');
      categoryField.focus({ preventScroll: true });
      updateWhatsapp();
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;
    setStatus(status, '');

    const enquiry = readForm();
    const phone = normalizePhone(enquiry.phone);
    const nameLength = [...enquiry.name].length;
    const areaLength = [...enquiry.area].length;
    const validation = [
      ['category', Object.hasOwn(categories, enquiry.category), 'Choose an item type.'],
      ['name', nameLength >= 2 && nameLength <= 80, 'Enter a name with 2 to 80 characters.'],
      ['phone', /^[6-9][0-9]{9}$/.test(phone), 'Enter a valid 10-digit Indian mobile number.'],
      ['area', areaLength >= 2 && areaLength <= 100, 'Enter a locality or area with 2 to 100 characters.'],
      ['details', [...enquiry.details].length <= 1000, 'Keep the details within 1,000 characters.'],
    ];

    for (const [field, valid, message] of validation) {
      const input = form.elements.namedItem(field);
      input.setCustomValidity(valid ? '' : message);
      if (!valid) {
        input.reportValidity();
        return;
      }
    }

    if (!backendConfigured) {
      whatsappLink.click();
      setStatus(status, 'Send your prepared message in WhatsApp to finish the enquiry.');
      return;
    }

    if (form.elements.namedItem('website').value) {
      setStatus(status, 'We couldn’t send your enquiry. Use WhatsApp to reach the team.', 'error');
      return;
    }

    const submittedForm = JSON.stringify(enquiry);
    const values = {
      p_name: enquiry.name,
      p_phone: phone,
      p_category: enquiry.category,
      p_area: enquiry.area,
      p_details: enquiry.details,
    };
    const fingerprint = JSON.stringify(values);
    submitting = true;
    submit.disabled = true;
    form.setAttribute('aria-busy', 'true');
    setStatus(status, 'Sending your enquiry…');

    try {
      if (attempt?.fingerprint !== fingerprint) {
        attempt = { fingerprint, id: crypto.randomUUID() };
      }
      const response = await dataApi('rpc/submit_enquiry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({ ...values, p_id: attempt.id }),
      });
      if (!response.ok) throw new Error('Enquiry could not be confirmed.');

      attempt = undefined;
      if (JSON.stringify(readForm()) === submittedForm) {
        form.reset();
        updateWhatsapp();
      }
      setStatus(status, 'Enquiry sent. The team can reach you on the mobile number you provided.', 'success');
    } catch {
      setStatus(status, 'We couldn’t confirm your enquiry. Try again or send it on WhatsApp.', 'error');
    } finally {
      submitting = false;
      submit.disabled = false;
      form.removeAttribute('aria-busy');
    }
  });
  submit.disabled = false;
  submit.hidden = false;
}

function chatReply(message) {
  const text = message.toLowerCase();
  if (/\b(prices?|quotes?|rates?|value|cost|offers?|kitna|daam|paisa)\b/.test(text)) {
    return 'The team can review your item after getting its condition and location. Send the details and any photos on WhatsApp so they can follow up about a price.';
  }
  if (/\b(booking|book|appointment|slot|callback|inspection|track)\b/.test(text)) {
    return 'Use Book a slot on this page to request a callback or inspection. If you already have a reference, open Track a booking and enter the mobile number you used.';
  }
  if (/\b(address|location|visit|shop|where|cuttack|kahan)\b/.test(text)) {
    const address = document.querySelector('[data-edit="contact.address"]')?.textContent.trim();
    return address ? `Find us at ${address}. Call 9090705998 to confirm before visiting.` : 'Open Contact for our address and directions. Call 9090705998 to confirm before visiting.';
  }
  if (/\b(phone|number|call|contact|email|mail)\b/.test(text)) {
    return 'Call or WhatsApp 9090705998. You can also email aljeelanautomobiles@gmail.com.';
  }
  if (/\b(documents?|papers?|rc|registration|ownership)\b/.test(text)) {
    return 'Tell the team what you’re selling and what paperwork you have. They can confirm which documents are needed for your item.';
  }
  if (/\b(pickup|pick up|collect|tow|transport|delivery)\b/.test(text)) {
    return 'Share your area and a few details about your item on WhatsApp. The team can discuss inspection and transport with you.';
  }
  if (/\b(machines?|machinery|equipment|excavators?|jcb|plant|iron|steel|copper|brass|aluminium|aluminum|metal|batter(?:y|ies)|motors?|wires?|cables?|e-?waste|loha|tamba|items?)\b/.test(text)) return topicReplies.scrap_machinery;
  if (/\b(scrap|damage[d]?|accident|kabadi|non[- ]running)\b/.test(text)) return topicReplies.scrap_vehicle;
  if (/\b(used|second[- ]hand|cars?|bikes?|trucks?|vehicles?|scooters?|gaadi|gadi)\b/.test(text)) return topicReplies.used_vehicle;
  return 'We buy all types of scrap items, machinery, and old, scrap or second-hand vehicles. I can also help you reach the team. For a specific enquiry, continue on WhatsApp.';
}

function setUpChat() {
  const toggle = document.getElementById('chat-toggle');
  const close = document.getElementById('chat-close');
  const panel = document.getElementById('chat-panel');
  const log = document.getElementById('chat-log');
  const form = document.getElementById('chat-form');
  const input = form.elements.namedItem('message');
  const whatsappLink = document.getElementById('chat-whatsapp');

  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) {
      close.focus();
      log.scrollTop = log.scrollHeight;
    } else {
      toggle.focus();
    }
  }

  function appendMessage(message, visitor = false) {
    const item = document.createElement('p');
    item.className = 'chat-message';
    item.classList.toggle('is-visitor', visitor);
    item.textContent = message;
    log.append(item);
    log.scrollTop = log.scrollHeight;
  }

  toggle.addEventListener('click', () => setOpen(panel.hidden));
  close.addEventListener('click', () => setOpen(false));
  whatsappLink.href = whatsappUrl('Hi Al-Jeelan Automobiles! I have an enquiry.');
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) setOpen(false);
  });

  for (const button of panel.querySelectorAll('button[data-chat-topic]')) {
    button.addEventListener('click', () => {
      const category = button.dataset.chatTopic;
      if (!Object.hasOwn(categories, category)) return;
      appendMessage(categories[category], true);
      appendMessage(topicReplies[category]);
      const item = category === 'scrap_machinery' ? 'some scrap items / machinery' : `a ${categories[category].toLowerCase()}`;
      whatsappLink.href = whatsappUrl(`Hi Al-Jeelan Automobiles! I’d like to enquire about selling ${item}.`);
    });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message) {
      input.focus();
      return;
    }
    appendMessage(message, true);
    appendMessage(chatReply(message));
    form.reset();
    input.focus();
  });
  toggle.hidden = false;
}

function socialUrl(value, platform) {
  if (!value) return '';
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^(www|m)\./, '');
    if (url.protocol === 'https:' && host === `${platform}.com` && !url.port && !url.username && !url.password && url.pathname !== '/') {
      return url.href;
    }
  } catch {
    return '';
  }
  return '';
}

async function setUpPublicSettings() {
  const announcement = document.getElementById('site-announcement');

  function render(settings = {}) {
    const profiles = {
      instagram: socialUrl(settings.instagram_url, 'instagram') || socialUrl(config.instagramUrl, 'instagram'),
      facebook: socialUrl(settings.facebook_url, 'facebook') || socialUrl(config.facebookUrl, 'facebook'),
    };
    for (const [platform, url] of Object.entries(profiles)) {
      for (const link of document.querySelectorAll(`a[data-social="${platform}"]`)) {
        if (url) link.href = url;
        link.hidden = !url;
      }
    }
    const message = typeof settings.announcement === 'string' ? settings.announcement.trim() : '';
    announcement.textContent = message;
    announcement.hidden = !message;
  }

  render();
  if (!backendConfigured) return;

  try {
    const response = await dataApi('site_settings?id=eq.1&select=announcement,instagram_url,facebook_url');
    if (!response.ok) return;
    const [settings] = await response.json();
    if (settings) render(settings);
  } catch {
    // The default site content remains available when settings can’t be loaded.
  }
}

function setUpSharing() {
  const siteUrl = new URL(window.location.href);
  siteUrl.hash = '';
  siteUrl.search = '';

  const facebookUrl = new URL('https://www.facebook.com/sharer/sharer.php');
  facebookUrl.searchParams.set('u', siteUrl.href);

  const whatsappShare = new URL('https://wa.me/');
  whatsappShare.searchParams.set('text', `Al-Jeelan Automobiles, Cuttack · ${siteUrl.href}`);

  const facebookLink = document.getElementById('share-facebook');
  facebookLink.href = facebookUrl.href;
  facebookLink.hidden = false;
  document.getElementById('share-whatsapp').href = whatsappShare.href;

  const status = document.getElementById('share-status');
  const copyButton = document.getElementById('share-copy');
  copyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(siteUrl.href);
      setStatus(status, 'Website link copied.', 'success');
    } catch {
      setStatus(status, `Copy this link to share the website. ${siteUrl.href}`);
    }
  });
  copyButton.hidden = false;
}

setUpNavigation();
setUpEnquiry();
setUpChat();
setUpSharing();
setUpPublicSettings();
