/**
 * Form submission (import once from the layout: `<script>import '../scripts/forms.ts';</script>`).
 * Pairs with src/components/ui/Form.astro and worker/index.js.
 */
/* ---------------- Forms ----------------
 * Every form posts to /forms/submit/, the Cloudflare Worker in worker/index.js, which emails the lead
 * through Brevo and saves it to D1. Here the form is sent in the background and the result is shown
 * inline (or the visitor is sent to the form's data-redirect page). `started_at` lets the Worker
 * reject bots that submit instantly.
 * In `astro dev` there is no Worker, so submissions are simulated. Use `npm run preview:worker`
 * to test the real handler locally.
 *
 * Cloudflare Turnstile (only for forms with a [data-turnstile] slot, i.e. TURNSTILE_SITEKEY is set):
 * the script is NOT loaded with the page (forms are often in the footer of every page). It loads the
 * first time a visitor focuses or touches a form, then renders one invisible widget per form. The token
 * goes with the form as `cf-turnstile-response`; worker/index.js verifies it. Tokens are single-use, so
 * each form's widget is reset after every send. */

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  getResponse: (id: string) => string | undefined;
};
const tsWindow = window as Window & { turnstile?: TurnstileApi };
const widgets = new Map<HTMLFormElement, { id?: string; waiters: ((token: string) => void)[] }>();
let turnstileScript: Promise<void> | undefined;
const usesTurnstile = (form: HTMLFormElement) => !!form.querySelector('[data-turnstile]');
const turnstileForms = () =>
  [...document.querySelectorAll<HTMLFormElement>('form[data-form-name]')].filter(usesTurnstile);

function loadTurnstile(): Promise<void> {
  turnstileScript ??= new Promise<void>((resolve, reject) => {
    if (tsWindow.turnstile) return resolve();
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      turnstileScript = undefined; // allow a retry
      reject(new Error('Could not load the spam check.'));
    };
    document.head.appendChild(s);
  }).then(() => turnstileForms().forEach(renderWidget));
  return turnstileScript;
}

function renderWidget(form: HTMLFormElement) {
  const slot = form.querySelector<HTMLElement>('[data-turnstile]');
  const entry = widgets.get(form) ?? { waiters: [] };
  widgets.set(form, entry);
  if (!slot || entry.id !== undefined || !tsWindow.turnstile) return;
  entry.id = tsWindow.turnstile.render(slot, {
    sitekey: slot.dataset.sitekey,
    action: slot.dataset.action,
    appearance: 'interaction-only',
    size: 'flexible',
    callback: (token: string) => entry.waiters.splice(0).forEach((resolve) => resolve(token)),
  });
}

/** Resolve with a fresh Turnstile token for this form (waits for the check to finish). */
async function getToken(form: HTMLFormElement): Promise<string> {
  await loadTurnstile();
  const entry = widgets.get(form);
  if (!entry || entry.id === undefined) throw new Error('Could not load the spam check.');
  const now = tsWindow.turnstile?.getResponse(entry.id);
  if (now) return now;
  return new Promise<string>((resolve, reject) => {
    const done = (token: string) => {
      clearTimeout(timer);
      resolve(token);
    };
    const timer = setTimeout(() => {
      entry.waiters = entry.waiters.filter((w) => w !== done);
      reject(new Error('The spam check did not finish.'));
    }, 60_000);
    entry.waiters.push(done);
  });
}

function resetWidget(form: HTMLFormElement) {
  const id = widgets.get(form)?.id;
  if (id !== undefined) tsWindow.turnstile?.reset(id);
}
function showMessage(form: HTMLFormElement, text: string, type: 'success' | 'error' | 'info') {
  form.querySelector('.form__message')?.remove();
  const node = document.createElement('div');
  node.className = `form__message form__message--${type}`;
  node.setAttribute('role', type === 'error' ? 'alert' : 'status');
  node.textContent = text;
  form.append(node);
  node.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); // on phones it can be below the screen
}

function stampStart(form: HTMLFormElement) {
  const startedAt = form.querySelector<HTMLInputElement>('[data-started-at]');
  if (startedAt) startedAt.value = String(Math.floor(Date.now() / 1000));
}

const FILE_TYPES = /\.(jpe?g|png|gif|pdf|heic)$/i; // keep in step with PHOTO_TYPES in worker/index.js

const MAX_PHOTO_WIDTH = 1000;
const RESIZE_TIMEOUT = 15_000;
const UPLOAD_TIMEOUT = 180_000;

/**
 * Wide JPG and PNG photos are resized to 1000px in the browser, in the same format. GIF (may be animated),
 * PDF and HEIC (most browsers can't read it) are sent as they are, and so is anything that can't be resized.
 */
async function resizePhoto(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png)$/.test(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file); // applies the phone's rotation
    const { width, height } = bitmap;
    if (width <= MAX_PHOTO_WIDTH) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement('canvas');
    canvas.width = MAX_PHOTO_WIDTH;
    canvas.height = Math.max(1, Math.round((height * MAX_PHOTO_WIDTH) / width));
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, file.type, 0.85));
    return small && small.type === file.type && small.size < file.size ? small : file;
  } catch {
    return file;
  }
}

/** Keys of files already uploaded, so trying again after an error doesn't send them twice. */
const uploaded = new WeakMap<File, string>();
async function uploadFile(file: File): Promise<string> {
  const known = uploaded.get(file);
  if (known) return known;
  // If the phone never finishes resizing, send the photo as it is.
  const photo = await Promise.race([
    resizePhoto(file),
    new Promise<Blob>((resolve) => setTimeout(() => resolve(file), RESIZE_TIMEOUT)),
  ]);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), UPLOAD_TIMEOUT);
  let res: Response;
  try {
    res = await fetch('/forms/upload/', {
      method: 'POST',
      body: photo,
      signal: abort.signal,
      headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
    });
  } catch {
    throw new Error(`"${file.name}" could not be uploaded.`);
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.key) throw new Error(data.message || `"${file.name}" could not be uploaded.`);
  uploaded.set(file, data.key);
  return data.key;
}

/** Files the visitor has added, per file field. Browsers replace the earlier choice each time the picker is used,
 *  so the list is kept here and photos can be added one at a time. */
const chosen = new WeakMap<HTMLInputElement, File[]>();
/** Resolves once the files just picked have been read. */
const reading = new WeakMap<HTMLInputElement, Promise<void>>();

function initFileInputs(form: HTMLFormElement) {
  form.querySelectorAll<HTMLInputElement>('input[type="file"]').forEach((input) => {
    const control = input.parentElement!;
    const field = control.parentElement!;
    const label = control.querySelector<HTMLElement>('[data-file-name]')!;
    const button = control.querySelector<HTMLElement>('[data-file-button]')!;
    const list = field.querySelector<HTMLElement>('[data-file-list]')!;
    const errorNode = field.querySelector<HTMLElement>('[data-file-error]')!;
    const buttonText = button.textContent;
    const maxFiles = Number(input.dataset.maxFiles) || 1;
    const maxMb = Number(input.dataset.maxMb) || 25;

    const render = (error = '') => {
      const files = chosen.get(input) ?? [];
      list.replaceChildren(
        ...files.map((file, i) => {
          const item = document.createElement('li');
          const name = document.createElement('span');
          name.textContent = `${i + 1}. ${file.name}`;
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.textContent = 'Remove';
          remove.setAttribute('aria-label', `Remove ${file.name}`);
          remove.addEventListener('click', () => {
            chosen.set(input, files.filter((f) => f !== file));
            render();
            input.focus();
          });
          item.append(name, remove);
          return item;
        }),
      );
      list.hidden = !files.length;
      control.hidden = files.length >= maxFiles;
      button.textContent = files.length ? 'Add Another File' : buttonText;
      label.textContent = files.length ? `${files.length} of ${maxFiles} added` : 'No file chosen';
      errorNode.textContent = error;
      errorNode.hidden = !error;
    };

    const addFiles = async (picked: File[]) => {
      const files = [...(chosen.get(input) ?? [])];
      let error = '';
      for (const file of picked) {
        if (files.some((f) => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified)) continue;
        if (!FILE_TYPES.test(file.name)) error = `"${file.name}" was not added. Please choose JPG, JPEG, PNG, GIF, PDF or HEIC files only.`;
        else if (file.size > maxMb * 1024 * 1024) error = `"${file.name}" was not added. Each file can be up to ${maxMb} MB.`;
        else if (files.length >= maxFiles) error = `Only ${maxFiles} files can be sent. "${file.name}" was not added.`;
        else {
          // Copy the photo into memory: iPhones can drop the original once the picker is used again or cleared.
          try {
            files.push(new File([await file.arrayBuffer()], file.name, { type: file.type, lastModified: file.lastModified }));
          } catch {
            error = `"${file.name}" could not be read. Please choose it again.`;
          }
        }
      }
      chosen.set(input, files);
      input.value = ''; // the list above is what gets sent
      input.disabled = false;
      render(error);
    };
    input.addEventListener('change', () => {
      const picked = [...(input.files ?? [])];
      if (!picked.length) return;
      input.disabled = true;
      label.textContent = 'Adding...';
      reading.set(input, addFiles(picked));
    });
    form.addEventListener('reset', () => {
      chosen.delete(input);
      render();
    });
  });
}

/** "$" plus a number with up to two decimals; everything else is dropped. */
function maskMoney(text: string): string {
  const [whole, ...rest] = text.replace(/[^\d.]/g, '').split('.');
  const amount = whole + (rest.length ? `.${rest.join('').slice(0, 2)}` : '');
  return amount ? `$${amount}` : '';
}

/** Money fields: add the "$" while typing, allow only numbers, and check the minimum amount. */
function initMoneyInputs(form: HTMLFormElement) {
  form.querySelectorAll<HTMLInputElement>('[data-money]').forEach((input) => {
    const min = Number(input.dataset.min) || 0;
    const update = () => {
      const caret = input.selectionStart ?? input.value.length;
      const atEnd = caret === input.value.length;
      const before = maskMoney(input.value.slice(0, caret)).length;
      const masked = maskMoney(input.value);
      if (masked !== input.value) {
        input.value = masked;
        const pos = atEnd ? masked.length : Math.min(before, masked.length);
        if (document.activeElement === input) input.setSelectionRange(pos, pos);
      }
      const tooLow = masked !== '' && !(Number(masked.slice(1)) >= min);
      input.setCustomValidity(tooLow ? `Please enter a budget of $${min} or more.` : '');
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update); // autofill
    form.addEventListener('reset', () => setTimeout(update));
    update(); // value restored by the browser
  });
}

/** The name of a field as shown on the form, without the asterisk. */
function fieldLabel(el: HTMLInputElement): string {
  const label = el.closest('fieldset')?.querySelector('legend') ?? el.labels?.[0];
  return (label?.textContent ?? el.name).replace('*', '').replace(/\s*\(.*\)\s*$/, '').trim();
}

/** Say next to the Submit button what is missing (the browser's own bubble is easy to miss on phones). */
function showInvalid(form: HTMLFormElement) {
  const fields = [...form.elements].filter(
    (el): el is HTMLInputElement => 'validity' in el && el.matches('input, select, textarea') && !(el as HTMLInputElement).validity.valid,
  );
  for (const el of fields) {
    el.setAttribute('aria-invalid', 'true');
    el.addEventListener('input', () => el.removeAttribute('aria-invalid'), { once: true });
  }
  const hints = fields.filter((el) => el.validity.customError).map((el) => el.validationMessage);
  showMessage(form, [`Please complete or correct: ${fields.map(fieldLabel).join(', ')}.`, ...hints].join(' '), 'error');
}

async function submit(form: HTMLFormElement) {
  if (import.meta.env.DEV) {
    console.warn('[forms] Dev server: no Worker here, simulating success.', Object.fromEntries(new FormData(form)));
    return;
  }
  const body = new FormData(form);
  // Files go first, one at a time (photos resized); the form then only carries their keys.
  for (const input of form.querySelectorAll<HTMLInputElement>('input[type="file"]')) {
    await reading.get(input);
    body.delete(input.name);
    for (const file of chosen.get(input) ?? []) body.append('photo_keys', await uploadFile(file));
  }
  if (usesTurnstile(form)) body.set('cf-turnstile-response', await getToken(form));
  let res: Response;
  try {
    res = await fetch(form.action, { method: 'POST', body, headers: { Accept: 'application/json' } });
  } catch {
    throw new Error('Network error.');
  } finally {
    resetWidget(form); // a token can only be used once
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.message || 'Something went wrong.');
}

function initForms() {
  document.querySelectorAll<HTMLFormElement>('form[data-form-name]').forEach((form) => {
    form.noValidate = true; // checked on submit, see showInvalid
    stampStart(form);
    initFileInputs(form);
    initMoneyInputs(form);
    const pageUrl = form.querySelector<HTMLInputElement>('[data-page-url]');
    if (pageUrl) pageUrl.value = location.pathname;
    if (usesTurnstile(form) && !import.meta.env.DEV) {
      const start = () => loadTurnstile().catch(() => {});
      form.addEventListener('focusin', start, { once: true });
      form.addEventListener('pointerdown', start, { once: true });
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      form.querySelector('.form__message')?.remove();
      if (!form.checkValidity()) {
        showInvalid(form);
        return;
      }
      const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
      const buttonContent = [...(button?.childNodes ?? [])];
      button?.setAttribute('disabled', '');
      button?.replaceChildren('Sending...');
      form.setAttribute('aria-busy', 'true');
      const hasFiles = [...form.querySelectorAll<HTMLInputElement>('input[type="file"]')].some((i) => chosen.get(i)?.length);
      showMessage(form, hasFiles ? 'Sending your order and files. This can take a minute on a slow connection.' : 'Sending...', 'info');
      try {
        await submit(form);
        (window as any).zaraz?.track('generate_lead', { form_name: form.dataset.formName }); // GA4 via Cloudflare Zaraz
        if (form.dataset.redirect) {
          window.location.href = form.dataset.redirect;
          return;
        }
        form.reset();
        stampStart(form);
        showMessage(form, form.dataset.success || 'Your message has been received!', 'success');
      } catch (err) {
        showMessage(form, `${(err as Error).message} Please try again, email info@sweetdelightcakery.com or call 757-567-0284.`, 'error');
      } finally {
        button?.replaceChildren(...buttonContent);
        button?.removeAttribute('disabled');
        form.removeAttribute('aria-busy');
      }
    });
  });
}

initForms();
