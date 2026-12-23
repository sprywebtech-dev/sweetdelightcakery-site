/**
 * worker/index.js
 * ---------------------------------------------------------------------------
 * Cloudflare Worker for sweetdelightcakery.com.
 *
 * Every page, image and file is served straight from the static build (dist/)
 * by Cloudflare. This Worker only runs for the paths listed in
 * `assets.run_worker_first` in wrangler.jsonc:
 *
 *   /forms/*         →  the form handler
 *   /forms/upload/   →  receives one customer file at a time and streams it to R2 (pending/...), so big
 *                       files never have to fit in the Worker's memory; the form then sends the file's key
 *   /order-photos/*  →  photos uploaded with an order (private R2 bucket; the link in the email
 *                       contains a random id, so it cannot be guessed)
 *
 * FORM HANDLER (POST /forms/submit/)
 *   1. Spam checks: honeypot field, minimum fill time, Cloudflare Turnstile
 *      (once TURNSTILE_HOSTNAMES is set), per-IP rate limit.
 *   2. Validates the email address and the form's required fields.
 *   3. Saves up to two example files (JPG, PNG, GIF, PDF or HEIC, 25 MB each) to the R2 bucket,
 *      in the format sent (forms.ts resizes wide JPG/PNG to 1000px first). The email has a View and a Download link for each.
 *   4. Emails the lead through Brevo's API (FORM_RECIPIENTS secret).
 *   5. Saves every lead to the D1 database "sweetdelightcakery-leads" (table `leads`),
 *      so a lead is never lost even if the email fails.
 *   6. Replies with JSON (JavaScript forms) or redirects (no-JS fallback) to
 *      the form's `redirect_to` page or /thank-you/.
 *
 * SETTINGS
 *   Secrets (`npx wrangler secret put NAME`, or Cloudflare dashboard → Worker →
 *   Settings → Variables and Secrets):
 *     BREVO_API_KEY     Brevo API key (xkeysib-...)
 *     FORM_RECIPIENTS   comma-separated addresses that receive leads
 *     TURNSTILE_SECRET  Turnstile widget secret (set at go-live)
 *   Plain variables (wrangler.jsonc → vars): FROM_EMAIL, FROM_NAME, SUBJECT,
 *     TURNSTILE_HOSTNAMES  comma-separated hostnames the forms may be sent from.
 *       Empty = Turnstile off (review on workers.dev). Set = Turnstile on, and it
 *       fails closed: a missing/empty TURNSTILE_SECRET rejects every lead.
 * ---------------------------------------------------------------------------
 */

/** Fields allowed in the email (and the D1 columns), in display order, with friendly labels.
 *  Keep in sync with migrations/0001_create_leads.sql and the INSERT below. */
const FIELD_LABELS = {
  form_name: 'Form',
  first_name: 'First Name',
  last_name: 'Last Name',
  home_phone: 'Home Phone',
  cell_phone: 'Cell Phone',
  email: 'Email',
  pickup_date: 'Desired Pickup Date',
  event_type: 'Event Type',
  guests: 'Number of Expected Guests',
  dessert_type: 'Type of Dessert',
  budget: 'Budget',
  event_details: 'Event Details',
  terms: 'Terms & Conditions',
  page_url: 'Submitted From Page',
};
/** D1 columns filled from the form (form_name, page_url and the rest are added in the INSERT). */
const LEAD_COLUMNS = Object.keys(FIELD_LABELS);

/** Fields that must not be empty, per form (formName in src/data/forms.ts). */
const REQUIRED = {
  'Order Inquiry Form': [
    'first_name', 'last_name', 'home_phone', 'cell_phone', 'email', 'pickup_date', 'event_type', 'budget', 'terms',
  ],
};

const MIN_BUDGET = 100; // dollars; keep in step with the budget field in src/data/forms.ts
const MAX_PHOTOS = 2;
const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
// Without JavaScript the files arrive inside the form and must fit in the Worker's memory (128 MB).
const MAX_INLINE_BYTES = 30 * 1024 * 1024;
const PENDING_KEY = /^pending\/[0-9a-f-]{36}\.(jpg|png|gif|pdf|heic)$/;
const PHOTO_TYPES = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', pdf: 'application/pdf', heic: 'image/heic' };
const MIN_SECONDS = 3; // reject forms completed faster than this
const RATE_LIMIT = 5; // max leads per IP...
const RATE_WINDOW = 600; // ...within this many seconds (10 minutes)
const THANK_YOU = '/thank-you/';
const TURNSTILE_ACTION = 'contact'; // data-action on every Form.astro widget

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/forms/submit/' || url.pathname === '/forms/submit') {
      return handleForm(request, env);
    }
    if (url.pathname === '/forms/upload/') return handleUpload(request, env, url);
    const photo = url.pathname.match(/^\/order-photos\/([0-9a-f-]{36}\/photo-\d\.(jpg|png|gif|pdf|heic))$/);
    if (photo && env.PHOTOS && (request.method === 'GET' || request.method === 'HEAD')) {
      const object = await env.PHOTOS.get(photo[1]);
      if (object) {
        return new Response(object.body, {
          headers: {
            'Content-Type': PHOTO_TYPES[photo[2]],
            'Content-Length': String(object.size),
            // The email's Download link adds ?download=1: save it under the customer's own file name.
            'Content-Disposition': `${url.searchParams.has('download') ? 'attachment' : 'inline'}; filename="${object.customMetadata?.name || `cake-photo.${photo[2]}`}"`,
            'Cache-Control': 'private, max-age=3600',
            'X-Content-Type-Options': 'nosniff',
            'X-Robots-Tag': 'noindex, nofollow',
            'Referrer-Policy': 'no-referrer',
          },
        });
      }
    }
    // Anything else under these paths does not exist: the static assets answer with the 404 page.
    return env.ASSETS.fetch(request);
  },
};

// ---------------------------------------------------------------------------

async function handleForm(request, env) {
  const wantsJson = (request.headers.get('Accept') || '').includes('application/json');
  let successUrl = THANK_YOU;
  const respond = (ok, message, status = 200) => {
    if (wantsJson) {
      return new Response(JSON.stringify({ ok, message }), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    if (ok) return new Response(null, { status: 303, headers: { Location: successUrl } });
    return new Response(
      '<!doctype html><meta charset="utf-8"><title>Form error</title>' +
        '<p style="font-family:sans-serif;max-width:40rem;margin:4rem auto">' +
        escapeHtml(message) +
        ' <a href="javascript:history.back()">Go back</a>.</p>',
      { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    );
  };

  if (request.method !== 'POST') {
    return new Response('Method not allowed.', { status: 405, headers: { Allow: 'POST' } });
  }

  if (Number(request.headers.get('Content-Length')) > MAX_INLINE_BYTES) {
    return respond(false, 'Your files are too large. Please turn on JavaScript, or email your photos to us instead.', 413);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return respond(false, 'Invalid form submission.', 400);
  }
  const field = (k) => {
    const v = form.get(k);
    return typeof v === 'string' ? v : '';
  };

  // Where a no-JS visitor goes after success: same-site paths only.
  const redirectTo = field('redirect_to');
  if (/^\/[a-z0-9\-/]*$/i.test(redirectTo) && !redirectTo.startsWith('//')) successUrl = redirectTo;

  // --- Spam checks ----------------------------------------------------------
  // 1. Honeypot: bots fill every field. Pretend success so they don't retry.
  if (field('swt_hp')) return respond(true, 'Thank you!');

  // 2. Minimum time on form.
  const now = Math.floor(Date.now() / 1000);
  const started = parseInt(field('started_at'), 10) || 0;
  if (started > 0 && now - started < MIN_SECONDS) return respond(true, 'Thank you!');

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

  // 3. Cloudflare Turnstile (only once TURNSTILE_HOSTNAMES is set).
  if ((env.TURNSTILE_HOSTNAMES || '').trim() && !(await verifyTurnstile(env, field('cf-turnstile-response'), ip))) {
    return respond(false, 'We could not confirm you are not a robot. Please reload the page and try again.', 403);
  }

  // 4. Rate limit per IP, counted from the leads already saved in D1.
  if (env.DB) {
    try {
      const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM leads WHERE ip = ? AND created_at > ?')
        .bind(ip, now - RATE_WINDOW)
        .first();
      if (row && row.n >= RATE_LIMIT) {
        return respond(false, 'Too many submissions. Please wait a few minutes.', 429);
      }
    } catch (err) {
      console.error('[forms] Rate-limit check failed:', err);
    }
  }

  // --- Collect & validate ---------------------------------------------------
  const data = {};
  for (const key of Object.keys(FIELD_LABELS)) {
    // Checkbox groups send the same name several times.
    const values = form.getAll(key).filter((v) => typeof v === 'string').map((v) => clean(v)).filter(Boolean);
    if (values.length) data[key] = values.join(', ');
  }

  const formName = data.form_name || 'Website Form';
  for (const req of REQUIRED[formName] || ['email']) {
    if (!data[req]) return respond(false, 'Please fill in all required fields.', 422);
  }
  if (!isEmail(data.email || '')) {
    return respond(false, 'Please enter a valid email address.', 422);
  }

  if (data.budget) {
    const amount = data.budget.replace(/[$,\s]/g, '');
    if (!/^\d+(\.\d{0,2})?$/.test(amount) || Number(amount) < MIN_BUDGET) {
      return respond(false, `Please enter a budget of $${MIN_BUDGET} or more.`, 422);
    }
    data.budget = `$${amount.replace(/\.$/, '')}`;
  }

  // --- Photos -> R2 ---------------------------------------------------------
  const files = form.getAll('photos').filter((v) => typeof v !== 'string' && v.size > 0);
  // Files already sent to /forms/upload/ by the page's script.
  const pendingKeys = form.getAll('photo_keys').filter((v) => typeof v === 'string' && PENDING_KEY.test(v));
  if (files.length + pendingKeys.length > MAX_PHOTOS) return respond(false, 'Please choose up to two files.', 422);
  const photos = [];
  for (const file of files) {
    if (file.size > MAX_PHOTO_BYTES) return respond(false, 'Each file can be up to 25 MB.', 422);
    const ext = photoType(new Uint8Array(await file.slice(0, 64).arrayBuffer()));
    if (!ext) return respond(false, 'Files must be JPG, JPEG, PNG, GIF, PDF or HEIC.', 422);
    photos.push({ file, ext, name: safeFileName(file.name, ext) });
  }
  for (const pendingKey of pendingKeys) photos.push({ pendingKey, ext: pendingKey.split('.').pop() });
  const photoKeys = [];
  const photoLinks = [];
  let photosFailed = 0;
  const orderId = crypto.randomUUID();
  for (const [i, { file, pendingKey, ext, name: ownName }] of photos.entries()) {
    const key = `${orderId}/photo-${i + 1}.${ext}`;
    try {
      const pending = pendingKey ? await env.PHOTOS.get(pendingKey) : null;
      if (pendingKey && !pending) throw new Error(`${pendingKey} not found`);
      const name = ownName || pending?.customMetadata?.name || `cake-photo.${ext}`;
      await env.PHOTOS.put(key, pending ? pending.body : file, {
        httpMetadata: { contentType: PHOTO_TYPES[ext] },
        customMetadata: { name },
      });
      photoKeys.push(key);
      const href = `${new URL(request.url).origin}/order-photos/${key}`;
      // Most browsers can't show HEIC (iPhone) photos, so those only get a Download link.
      photoLinks.push({ name, view: ext === 'heic' ? '' : href, download: `${href}?download=1` });
    } catch (err) {
      photosFailed++; // the order still goes through; the email says a photo is missing
      console.error('[forms] Could not save photo to R2:', err);
    }
  }

  // --- Email through Brevo --------------------------------------------------
  // Standard opening line (all sites): "The below information was submitted through the <form name>, at <page link>."
  // The page is a same-site path only, shown as "Homepage" for "/" and linked to the full address on the domain the
  // form was submitted on (workers.dev while in review, the real domain when live).
  const origin = new URL(request.url).origin;
  const pagePath = /^\/(?!\/)[^\s]*$/.test(data.page_url || '') ? data.page_url : '/';
  const pageLabel = pagePath === '/' ? 'Homepage' : pagePath;
  const pageHref = origin + pagePath;
  const submitted = new Date().toLocaleString('en-US', { timeZone: 'America/New_York', timeZoneName: 'short' });

  const rows = Object.entries(FIELD_LABELS)
    .filter(([key]) => key !== 'page_url' && data[key])
    .map(([key, label]) => ({ label, text: data[key] }));

  const photoNote = photosFailed
    ? `Note: ${photosFailed} file(s) could not be saved. Please ask the customer to email them.`
    : '';

  const textBody = [
    `The below information was submitted through the ${formName}, at ${pageLabel} (${pageHref}).`,
    '',
    ...rows.map((r) => `${r.label}:\n${r.text}\n`),
    ...photoLinks.map(
      (p, i) => `Example File ${i + 1} (${p.name}):\n${p.view ? `View: ${p.view}\n` : ''}Download: ${p.download}\n`,
    ),
    ...(photoNote ? [`${photoNote}\n`] : []),
    `Submitted From Page:\n${pageLabel} (${pageHref})\n`,
    `Submitted: ${submitted}`,
    `IP Address: ${ip}`,
  ].join('\n');

  const link = `<a href="${escapeHtml(pageHref)}">${escapeHtml(pageLabel)}</a>`;
  const htmlRow = (label, valueHtml) =>
    `<tr><td style="padding:8px 0;border-bottom:1px solid #eee;"><strong>${escapeHtml(label)}:</strong><br>${valueHtml}</td></tr>`;
  const htmlBody =
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#333;">` +
    `<p>The below information was submitted through the ${escapeHtml(formName)}, at ${link}.</p>` +
    `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;border-collapse:collapse;">` +
    rows.map((r) => htmlRow(r.label, escapeHtml(r.text).replace(/\n/g, '<br>'))).join('') +
    photoLinks
      .map((p, i) =>
        htmlRow(
          `Example File ${i + 1}`,
          `${escapeHtml(p.name)}<br>` +
            (p.view ? `<a href="${escapeHtml(p.view)}">View</a> &nbsp;|&nbsp; ` : '') +
            `<a href="${escapeHtml(p.download)}">Download</a>`,
        ),
      )
      .join('') +
    (photoNote ? htmlRow('Files', escapeHtml(photoNote)) : '') +
    htmlRow('Submitted From Page', link) +
    `</table>` +
    `<p style="font-size:13px;color:#777;">Submitted: ${escapeHtml(submitted)}<br>IP Address: ${escapeHtml(ip)}</p>` +
    `</div>`;

  const recipients = (env.FORM_RECIPIENTS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(isEmail);
  const replyName = `${data.first_name || ''} ${data.last_name || ''}`.trim();

  let sent = false;
  if (!recipients.length) {
    console.error('[forms] FORM_RECIPIENTS is not set; lead saved to D1 only.');
  } else if (!env.BREVO_API_KEY) {
    console.error('[forms] BREVO_API_KEY is not set; lead saved to D1 only.');
  } else {
    sent = await sendViaBrevo(env, {
      recipients,
      subject: `${env.SUBJECT || 'New Order Inquiry - Sweet Delight Cakery'} (${formName})`,
      textBody,
      htmlBody,
      replyTo: data.email,
      replyName,
    });
  }

  // --- Save to D1 -----------------------------------------------------------
  let stored = false;
  if (env.DB) {
    try {
      const values = { ...data, form_name: formName };
      const columns = ['created_at', ...LEAD_COLUMNS, 'photos', 'ip', 'email_sent'];
      await env.DB.prepare(`INSERT INTO leads (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
        .bind(
          now,
          ...LEAD_COLUMNS.map((key) => values[key] || null),
          photoKeys.length ? JSON.stringify(photoKeys) : null,
          ip,
          sent ? 1 : 0,
        )
        .run();
      stored = true;
    } catch (err) {
      console.error('[forms] Could not save lead to D1:', err);
    }
  }

  if (!sent && !stored) {
    console.error('[forms] Could not email or store a submission from', ip);
    return respond(false, 'Sorry, your message could not be sent.', 500);
  }
  if (pendingKeys.length) {
    // Copied above. Files from orders that were never sent stay in pending/ until the bucket rule deletes them after 1 day.
    await env.PHOTOS.delete(pendingKeys).catch((err) => console.error('[forms] Could not delete pending files:', err));
  }
  return respond(true, 'Thank you! Your message has been received.');
}

/**
 * POST /forms/upload/: one file as the raw request body, its name in X-File-Name (URI-encoded).
 * Checks size and real file type, then streams it to R2. Replies { ok, key }.
 */
async function handleUpload(request, env, url) {
  const reply = (status, body) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  if (request.method !== 'POST') return new Response('Method not allowed.', { status: 405, headers: { Allow: 'POST' } });
  if (request.headers.get('Origin') !== url.origin) return reply(403, { ok: false, message: 'Not allowed.' });

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (env.UPLOAD_LIMIT && !(await env.UPLOAD_LIMIT.limit({ key: ip })).success) {
    return reply(429, { ok: false, message: 'Too many uploads. Please wait a minute.' });
  }
  const size = Number(request.headers.get('Content-Length'));
  if (!size || !request.body) return reply(411, { ok: false, message: 'The file could not be read.' });
  if (size > MAX_PHOTO_BYTES) return reply(413, { ok: false, message: 'Each file can be up to 25 MB.' });

  // Read just enough to recognise the file type, then stream everything on to R2.
  const reader = request.body.getReader();
  const first = [];
  let have = 0;
  while (have < Math.min(64, size)) {
    const { done, value } = await reader.read();
    if (done) break;
    first.push(value);
    have += value.length;
  }
  const head = new Uint8Array(64);
  let at = 0;
  for (const chunk of first) {
    const part = chunk.subarray(0, 64 - at);
    head.set(part, at);
    at += part.length;
  }
  const ext = photoType(head);
  if (!ext) {
    await reader.cancel();
    return reply(422, { ok: false, message: 'Files must be JPG, JPEG, PNG, GIF, PDF or HEIC.' });
  }

  let rawName = '';
  try {
    rawName = decodeURIComponent(request.headers.get('X-File-Name') || '');
  } catch {
    // keep the default name
  }
  const key = `pending/${crypto.randomUUID()}.${ext}`;
  const { readable, writable } = new FixedLengthStream(size);
  const pump = async () => {
    const writer = writable.getWriter();
    try {
      for (const chunk of first) await writer.write(chunk);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await writer.write(value);
      }
      await writer.close();
    } catch (err) {
      await writer.abort(err).catch(() => {});
      throw err;
    }
  };
  try {
    await Promise.all([
      env.PHOTOS.put(key, readable, {
        httpMetadata: { contentType: PHOTO_TYPES[ext] },
        customMetadata: { name: safeFileName(rawName, ext) },
      }),
      pump(),
    ]);
  } catch (err) {
    console.error('[forms] Upload failed:', err);
    return reply(500, { ok: false, message: 'The file could not be uploaded.' });
  }
  return reply(200, { ok: true, key });
}

/** Send the lead email (HTML + plain-text copy) with Brevo's transactional API. */
async function sendViaBrevo(env, { recipients, subject, textBody, htmlBody, replyTo, replyName }) {
  const replyToObj = { email: replyTo };
  if (replyName) replyToObj.name = replyName;
  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': env.BREVO_API_KEY,
      },
      body: JSON.stringify({
        sender: {
          name: env.FROM_NAME || 'Sweet Delight Cakery Website',
          email: env.FROM_EMAIL || 'noreply@sweetdelightcakery.com',
        },
        to: recipients.map((email) => ({ email })),
        replyTo: replyToObj,
        subject,
        htmlContent: htmlBody,
        textContent: textBody,
      }),
    });
    if (res.ok) return true;
    console.error('[forms] Brevo send failed:', res.status, await res.text());
  } catch (err) {
    console.error('[forms] Brevo request error:', err);
  }
  return false;
}

/** Remove control characters (keep newlines/tabs), trim, cap length. */
function clean(value, max = 5000) {
  return value.replace(/[^\P{Cc}\n\t]/gu, '').trim().slice(0, max);
}

/** The customer's file name, limited to safe characters, with the extension that matches the real file type. */
function safeFileName(name, ext) {
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name).replace(/[^A-Za-z0-9 _()-]+/g, '-').replace(/^[-\s]+|[-\s]+$/g, '').slice(0, 80);
  const given = name.slice(dot + 1).toLowerCase();
  return `${base || 'cake-photo'}.${ext === 'jpg' && given === 'jpeg' ? 'jpeg' : ext}`;
}

/** File extension from the first bytes of the file, or '' if it is not an accepted type. */
function photoType(b) {
  const text = String.fromCharCode(...b);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (text.startsWith('\x89PNG\r\n')) return 'png';
  if (text.startsWith('GIF87a') || text.startsWith('GIF89a')) return 'gif';
  if (text.startsWith('%PDF-')) return 'pdf';
  if (text.slice(4, 8) === 'ftyp') {
    // HEIC and AVIF share a container; "mif1" alone can be either, so look at the listed brands too.
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(text.slice(8, 12)) && !/avi[fs]/.test(text)) return 'heic';
  }
  return '';
}

function isEmail(s) {
  return /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/.test(s) && s.length <= 254;
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/**
 * Check a Turnstile token with Cloudflare's siteverify API. True only when the token is valid, came from a
 * Form.astro widget (action) and from one of TURNSTILE_HOSTNAMES. Any error counts as a failure.
 */
async function verifyTurnstile(env, token, ip) {
  const hostnames = new Set(
    (env.TURNSTILE_HOSTNAMES || '')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean),
  );
  if (!env.TURNSTILE_SECRET) {
    console.error('[forms] TURNSTILE_HOSTNAMES is set but TURNSTILE_SECRET is missing or empty; rejecting submission.');
    return false;
  }
  if (!token || token.length > 2048) return false;

  let result;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
    });
    if (!res.ok) throw new Error(`siteverify HTTP ${res.status}`);
    result = await res.json();
  } catch (err) {
    console.error('[forms] Turnstile siteverify failed:', err);
    return false;
  }
  // Cloudflare's always-pass test keys (local testing only) return no action and hostname "example.com".
  const actionOk = result.action === TURNSTILE_ACTION || result.metadata?.result_with_testing_key === true;
  if (result.success === true && actionOk && hostnames.has(result.hostname)) return true;
  console.warn(
    '[forms] Turnstile rejected:',
    JSON.stringify({ success: result.success, errors: result['error-codes'], action: result.action, hostname: result.hostname }),
  );
  return false;
}
