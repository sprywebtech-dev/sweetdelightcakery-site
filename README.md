# Sweet Delight Cakery

Astro site for sweetdelightcakery.com, hosted on Cloudflare Workers.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server (form submissions are simulated) |
| `npm run preview:worker` | Build and run with the real form handler on http://localhost:8788 |
| `npm run build` | Build to `dist/` |
| `npm run db:migrate:local` / `db:migrate` | Create the leads table locally / in production |
| `npm run leads` | Show the last 20 order inquiries |

## Editing

- **Gallery photos:** add or remove files in `src/assets/images/gallery/<cake type>/`. They show in file-name order.
- **Gallery titles and descriptions:** `src/data/galleries.ts`
- **Homepage:** `src/pages/index.astro`. Pricing and policies: `src/pages/pricing.astro`, `order-policy.astro`, `terms-conditions.astro`.
- **Phone, email, social links, menu:** `src/data/site.ts`
- **Order form fields:** `src/data/forms.ts`. A new field also needs `FIELD_LABELS` in `worker/index.js` and a D1 migration.
- **Redirects:** `redirects` in `astro.config.mjs`

## Order form

`worker/index.js` checks the form, saves up to two files (JPG, PNG, GIF, PDF or HEIC, 25 MB each; JPG and PNG wider than 1000px are resized in the browser first) to the private R2 bucket
`sweetdelightcakery-order-photos`, emails the order through Brevo with View and Download links, and saves it to the D1
database `sweetdelightcakery-leads`. Secrets: `BREVO_API_KEY`, `FORM_RECIPIENTS`, and `TURNSTILE_SECRET` at go-live.
