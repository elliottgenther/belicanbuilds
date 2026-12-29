// Receives the "Start a Project" form: saves it to R2, emails Elliott, confirms to the client.
// Needs, in Cloudflare Pages settings: R2 binding LEADS, secrets TURNSTILE_SECRET and RESEND_API_KEY.
// This repository is public, so never put a key in this file.
const TO = 'elliott@belicanbuilds.com';
const FROM = 'Belican Builds <leads@send.belicanbuilds.com>';
const PHONE = '843-513-2528';
const MAX_PHOTOS = 10, MAX_PHOTO = 10 * 1048576, MAX_TOTAL = 45 * 1048576;

const QUESTIONS = {
  'Built-ins': ['What needs to fit or be stored', 'Doors, drawers, shelves or a mix'],
  'Trim': ['Which rooms', 'Style'],
  'Deck or outdoor': ['What to build', 'What is there now'],
  'Custom furniture': ['What piece and where', 'Painted, stained or natural'],
  'Something else': ['What they want done', 'Must-haves'],
};
const LIMITS = {
  name: 100, email: 200, phone: 40, location: 200, year_built: 40, ownership: 40, project_type: 40,
  q1: 1000, q2: 1000, description: 5000, size: 300, timing: 40, deadline: 20, budget: 40, painting: 40,
  decision_makers_present: 20,
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const oneLine = (s) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();

// Trust the bytes, not the file name or the type the browser claims.
export function imageType(b) {
  const s = String.fromCharCode(...b.subarray(0, 12));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (s.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (s.startsWith('GIF8')) return 'image/gif';
  if (s.startsWith('RIFF') && s.slice(8) === 'WEBP') return 'image/webp';
  if (s.slice(4, 8) === 'ftyp' && /^(hei|hev|mif1|msf1|avif)/.test(s.slice(8))) return s.slice(8) === 'avif' ? 'image/avif' : 'image/heic';
  return '';
}

export function flags(v, photoCount) {
  const f = [];
  if (v.year_built === 'Before 1978') f.push('Built before 1978, so possible lead paint');
  if (v.year_built === 'Not sure') f.push('Find out the year built');
  if (v.ownership !== 'Yes') f.push('Confirm who approves the work');
  if (!v.location) f.push('Get the address');
  if (!photoCount) f.push('Ask for photos');
  if (!v.q1 && !v.q2 && !v.description) f.push('Too little detail to price');
  if (v.timing === 'Within a month') f.push('Tight timeline');
  if (v.timing === 'By a set date') f.push(v.deadline ? 'Fixed deadline: ' + v.deadline : 'Ask for the deadline');
  if (!v.budget || v.budget === 'Not sure yet') f.push('Talk through budget');
  if (v.painting === 'Not sure') f.push('Settle who paints');
  if (v.decision_makers_present !== 'Yes') f.push('Not every decision-maker may be at the visit');
  return f;
}

async function email(env, msg) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, ...msg }),
  });
  if (!r.ok) throw new Error('Resend answered ' + r.status + ': ' + (await r.text()).slice(0, 300));
}

function leadEmail(v, photos, origin, id) {
  const q = QUESTIONS[v.project_type];
  const rows = [
    ['Client', v.name], ['Email', v.email], ['Phone', v.phone], ['Where', v.location], ['House built', v.year_built],
    ['Owns the home', v.ownership], ['Job', v.project_type], [q[0], v.q1], [q[1], v.q2], ['In their words', v.description],
    ['Rough size', v.size], ['Timing', v.timing + (v.deadline ? ' (' + v.deadline + ')' : '')], ['Budget', v.budget || 'Skipped'],
    ['Painting', v.painting], ['Everyone at the visit', v.decision_makers_present],
  ].map(([k, x]) => [k, x || 'Not given']);
  const links = photos.map((_, i) => `${origin}/api/photo/${id}/${i + 1}`);
  const f = flags(v, photos.length);
  const html = `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#222">
<table cellpadding="6" style="border-collapse:collapse">${rows.map(([k, x]) => `<tr><td valign="top" style="color:#666">${esc(k)}</td><td valign="top">${esc(x).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table>
<h3>Photos (${links.length})</h3><p>${links.map((l, i) => `<a href="${l}">Photo ${i + 1}</a>`).join(' &nbsp; ') || 'None sent'}</p>
<h3>Check before the visit</h3><ul>${f.map((x) => `<li>${esc(x)}</li>`).join('') || '<li>Nothing flagged</li>'}</ul></div>`;
  const text = rows.map((r) => r.join(': ')).join('\n') + `\n\nPhotos (${links.length})\n${links.join('\n') || 'None sent'}\n\nCheck before the visit\n${f.map((x) => '- ' + x).join('\n') || 'Nothing flagged'}\n`;
  return { html, text };
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.LEADS || !env.TURNSTILE_SECRET || !env.RESEND_API_KEY) return json({ error: 'The form is not set up yet.' }, 503);
  if (Number(request.headers.get('Content-Length') || 0) > MAX_TOTAL) return json({ error: 'Those photos are too large to send together. Try fewer.' }, 413);

  let form;
  try { form = await request.formData(); } catch { return json({ error: 'The form did not arrive complete.' }, 400); }
  if (form.get('_gotcha')) return json({ ok: true });

  const v = {};
  for (const [k, max] of Object.entries(LIMITS)) {
    const x = form.get(k);
    v[k] = typeof x === 'string' ? x.replace(/\r\n/g, '\n').trim().slice(0, max) : '';
    if (k !== 'description') v[k] = oneLine(v[k]);
  }
  if (v.timing !== 'By a set date') v.deadline = '';
  if (!v.name) return json({ error: 'Enter your name.' }, 400);
  if (v.email && !/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(v.email)) return json({ error: 'Check the email address.' }, 400);
  if (!v.email && v.phone.replace(/\D/g, '').length < 10) return json({ error: 'Enter an email or a phone number.' }, 400);
  if (!Object.hasOwn(QUESTIONS, v.project_type)) return json({ error: 'Pick a project type.' }, 400);

  const files = form.getAll('photos').filter((f) => typeof f !== 'string' && f.size);
  if (files.length > MAX_PHOTOS) return json({ error: `You can send up to ${MAX_PHOTOS} photos.` }, 400);
  if (files.some((f) => f.size > MAX_PHOTO)) return json({ error: 'One of the photos is too large.' }, 413);

  const check = new FormData();
  check.set('secret', env.TURNSTILE_SECRET);
  check.set('response', String(form.get('cf-turnstile-response') || ''));
  let human = false;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: check });
    human = (await r.json()).success === true;
  } catch (e) { console.error('Turnstile check failed', e); }
  if (!human) return json({ error: 'The spam check did not pass.' }, 403);

  const id = crypto.randomUUID(); // unguessable, so it doubles as the private photo link
  try {
    const photos = [];
    for (const f of files) {
      const type = imageType(new Uint8Array(await f.slice(0, 12).arrayBuffer()));
      if (!type) return json({ error: 'One of the files is not a photo I can open.' }, 400);
      photos.push([f, type]);
    }
    await Promise.all(photos.map(([f, type], i) => env.LEADS.put(`leads/${id}/${i + 1}`, f, { httpMetadata: { contentType: type } })));
    await env.LEADS.put(`leads/${id}/lead.json`, JSON.stringify({ received: new Date().toISOString(), photos: photos.length, ...v }, null, 2),
      { httpMetadata: { contentType: 'application/json' } });

    await email(env, {
      to: TO, subject: `New project: ${v.project_type}, ${v.name}`, ...(v.email && { reply_to: v.email }),
      ...leadEmail(v, photos, new URL(request.url).origin, id),
    });
  } catch (e) {
    console.error('Lead ' + id + ' failed', e);
    return json({ error: 'Something went wrong on my end.' }, 502);
  }

  if (v.email) {
    // Nothing the sender typed goes in here except a plain first name, so it can't be used to send spam.
    const first = v.name.split(' ')[0];
    const hi = /^[\p{L}'’-]{1,30}$/u.test(first) ? `Hi ${first},` : 'Hi,';
    waitUntil(email(env, {
      to: v.email, reply_to: TO, subject: 'I got your project request',
      text: `${hi}\n\nThanks for telling me about your project. I'll look it over and get back to you within two business days.\n\nNeed me sooner, or want to add something? Reply to this email or call ${PHONE}.\n\nElliott Genther\nBelican Builds\nhttps://belicanbuilds.com\n`,
    }).catch((e) => console.error('Confirmation for ' + id + ' failed', e)));
  }
  return json({ ok: true });
}

// Setup check, on preview addresses only. Says what is connected, never the values.
export function onRequestGet({ request, env }) {
  if (!new URL(request.url).hostname.endsWith('.pages.dev')) return new Response('Not found', { status: 404 });
  return json({ photo_storage: !!env.LEADS, spam_check: !!env.TURNSTILE_SECRET, email: !!env.RESEND_API_KEY });
}
