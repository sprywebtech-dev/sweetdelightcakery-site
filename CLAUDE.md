# Sweet Delight Cakery (sweetdelightcakery.com)

Converted from WordPress (Breakdance) in December 2026. Editing guide and commands: `README.md`.

- Home-based bakery in Virginia Beach: never publish a street address. City pages were declined for now (2026-12-23).
- The order form's photo upload uses R2 (`PHOTOS` binding). Photos open at `/order-photos/<random id>/...`, served by the
  Worker, so that path must stay in `run_worker_first`.
  Files are sent one by one to `/forms/upload/` and streamed to R2: two 25 MB files inside one form post exceed the
  Worker's 128 MB memory. Accepted: JPG, PNG, GIF, PDF, HEIC, kept in their own format (don't convert: client
  request). `src/scripts/forms.ts` resizes JPG/PNG wider than 1000px before upload.
- `/about-us/` and `/sample-page/` redirect to the homepage on purpose.
- Search Console is already verified for the domain, so `GSC_VERIFICATION` stays empty.
- D1 `sweetdelightcakery-leads` and R2 `sweetdelightcakery-order-photos` were created on 2026-12-23.
