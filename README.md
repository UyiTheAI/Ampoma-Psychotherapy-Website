# Ampoma Psychotherapy

Standalone React frontend and Node.js/Express backend, arranged for npm and
Visual Studio Code.

## Requirements

- Node.js 20.19 or newer
- npm (included with Node.js)
- Visual Studio Code

## Install and run

From this folder, run:

```sh
npm install
npm run dev
```

If you skip `npm install`, the first `npm run dev` checks for the frontend and
backend packages and installs them when they are missing. Run commands from this
project folder, not from `frontend` or `backend`.

Or in VS Code, choose **Terminal → Run Task → Start Ampoma frontend and backend**.

Open [http://localhost:5173](http://localhost:5173). The React/Vite frontend
runs on port `5173`; the Express backend runs on port `5000`. Vite forwards
`/api` requests to Express during development.

Press **Ctrl+C** to stop both servers.

## Run each part separately

```sh
npm run dev:frontend
npm run dev:backend
```

The website requests its practice details from `GET /api/site-content`.
The shared content is also bundled into the frontend so the site remains fully
usable when served as a static site.

## GitHub Pages deployment

Every push to `main` builds `frontend/` and deploys `frontend/dist` to GitHub
Pages. The custom domain is stored in `frontend/public/CNAME`. To build locally,
run `npm ci` followed by `npm run build`; the generated site is in
`frontend/dist`.

## Frontend source files

The frontend uses JavaScript and JSX. Its component and entry files are
`frontend/src/App.jsx` and `frontend/src/main.jsx`. No TypeScript setup is
required.

## Booking and contact

The **Book** link currently takes visitors to the contact form because no
booking URL was provided. Contact form submissions are sent server-side through
Resend to `estheraa.therapy@gmail.com`; API credentials are never included in
the frontend.

### Configure contact email delivery

GitHub Pages only serves the frontend files, so the Express API must also run
on a Node.js host for the contact form to send mail. Deploy the repository's
`backend/` workspace as a Node service with the start command
`npm run start --workspace=backend`. Set these environment variables on that
backend host:

- `RESEND_API_KEY`: a Resend API key, stored only as a backend secret.
- `CONTACT_FROM_EMAIL`: a sender address verified in Resend, such as
  `Ampoma Psychotherapy <contact@your-verified-domain.example>`.
- `ALLOWED_ORIGINS`: `https://ampomapsychotherapy.ca` (add any other exact
  website origins you use, separated by commas).
- `TRUST_PROXY_HOPS`: set to `1` when the backend host places one trusted proxy
  in front of the service; otherwise leave it at `0`.

Then add a GitHub Actions repository variable named `VITE_API_BASE_URL` with
the public backend origin only, for example `https://your-api-host.example`
(no trailing slash and no `/api` path). The Pages workflow embeds this public
URL in the frontend build. The Resend key stays on the backend host.

For local testing, configure the same Resend variables in your shell before
starting the backend. The API validates submissions, limits repeated posts,
filters out a hidden anti-spam field, and returns an error if Resend rejects
the message or is unavailable. The visitor only sees a success message after
the email provider accepts the submission.

### Search engine setup

The site allows crawling and includes a canonical URL, search metadata, basic
organization structured data, and `frontend/public/sitemap.xml`. After these
changes are deployed:

1. Add `https://ampomapsychotherapy.ca/` to Google Search Console and complete
   its ownership verification.
2. Submit `https://ampomapsychotherapy.ca/sitemap.xml`.
3. Use URL Inspection on the homepage to check indexing and request a crawl.

Google controls whether and when a page is indexed or shown for a query; a
sitemap or indexing request does not guarantee rankings.

### Security notes

The contact API validates inputs, restricts browser origins, limits repeated
submissions, and sets security headers on API responses. It sends messages to
the configured email provider and does not store form submissions in this
application; the email provider and inbox still process and retain the
message. The form asks visitors to keep messages general and avoid sensitive
health details.

The public frontend is served by GitHub Pages. Its current HTTP responses do
not include several security headers (including Content-Security-Policy and
HSTS), and those headers cannot be configured from this site's static files.
Use a CDN or host that supports response-header rules if you need to set them
for the public pages.
