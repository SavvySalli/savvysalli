# Savvy Salli

Online yard sales for a cause. Declutter with Salli. Help a local cause.

- **Site:** plain HTML, CSS and JS, hosted on GitHub Pages at www.savvysalli.com
- **Data, logins, photos and emails:** Supabase
  - `supabase/functions/notify`: sends claim receipts, seller alerts and cause emails (via Resend)
  - `supabase/*.sql`: the original database setup scripts

`/sale/<slug>` pages are served by `404.html` (a copy of `sale.html`), because GitHub Pages has no rewrite rules.
`_redirects` is kept for Netlify or Cloudflare Pages.

No secret keys belong in this repository. The Supabase key in `js/config.js` is the public "publishable" key.
