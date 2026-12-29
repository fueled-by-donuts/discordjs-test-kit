# discordjs-test-kit docs site

Astro + Starlight. Its own install, so nothing here reaches the kit's package.

```sh
npm ci            # in the repo root first: the API reference reads ../src with the kit's types
cd site && npm ci
npm run dev       # http://localhost:4321
npm run build     # static site in site/dist
```

- Code samples are tests in `../test/docs/`, rendered by `src/components/Sample.astro`.
- The testing guide page renders `../skills/discordjs-test-kit/SKILL.md`.
- The API reference is generated from `../src/index.ts` on every build (not committed).
- The header's wordmark is `src/assets/wordmark.svg`, drawn by `scripts/wordmark.py` (its header
  has the commands), so the site loads only Archivo's weight axis, not the width axis.
- Every page is also Markdown at its address plus `.md` (`src/pages/[...slug].md.ts`), for agents.
- `public/_worker.js` runs on Cloudflare Pages before each page: it answers `Accept: text/markdown`
  with the Markdown, and redirects old and guessed addresses. A renamed page gets a line there.
  `npm run dev` doesn't run it; `npx wrangler pages dev dist` does. It counts toward the
  Workers plan's daily requests.
- `SITE_URL` sets the absolute URLs in `llms.txt` and the sitemap. It defaults to localhost.

## Deploying to Cloudflare Pages

CI builds the site on every push and pull request. On `main`, after the kit's checks pass, it
creates the Pages project `discordjs-test-kit` if it doesn't exist yet (as a direct-upload project,
no Git connection), then uploads `site/dist` to it with `wrangler pages deploy`. Both steps are
skipped until the `SITE_URL` variable exists.

1. In Cloudflare, create an API token with **Account > Cloudflare Pages > Edit**. Add it and the
   account id as repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
2. Add the repository variable `SITE_URL`: `https://discordjs-test-kit.pages.dev`, or the custom
   domain. If that `pages.dev` name is taken, the deploy log prints the real address: set
   `SITE_URL` to it so `llms.txt`, the sitemap and `robots.txt` point there.
3. Push to `main`, or re-run the latest CI run on `main`.

To deploy by hand instead: `SITE_URL=https://… npm run build`, then
`npx wrangler pages deploy dist --project-name=discordjs-test-kit --branch=main`.
