# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

The marketing/content site for **whoownsthecode.com**, a site about the IP and copyright risks of AI-generated code. It has two independent deployable parts:

1. **Hugo static site** (repo root) - the public website, deployed to Cloudflare Pages.
2. **`ai-assessment-worker/`** - a standalone Cloudflare Worker that receives the AI risk assessment form (scores it and emails the result) and the site contact form (emails the message). It has its own `package.json` and its own deploy job (see Deployment). It is not part of the Hugo build.

## Commands

### Hugo site (run from repo root)

```bash
hugo server          # local dev server with live reload
hugo --minify        # production build into ./public (what CI runs)
```

CI builds with Hugo **extended** v0.162.1 (see `.github/workflows/deploy-to-cloudflare.yml`). Use the extended edition locally since the theme uses SCSS/Sass.

> **Version gotcha:** CI pins 0.162.1 (bumped from 0.147.9 in September 2026 so `config.toml` could switch from the deprecated `languageCode` key to `locale`, which only exists from Hugo 0.158.0). A local install may still be newer than the pin. A build can succeed locally yet fail in CI if it uses template functions or config keys introduced after the pinned version. Stay within the pinned version's syntax, or bump the pin in `deploy-to-cloudflare.yml` deliberately (and update this note), before relying on newer features. Deprecation warnings you see locally may not apply to the pinned CI version at all.

### Assessment worker (run from `ai-assessment-worker/`)

```bash
npm install
npm run dev          # wrangler dev (local worker)
npm test             # vitest
npx vitest run test/index.spec.js   # single test file
npm run deploy       # wrangler deploy
```

Note: `test/index.spec.js` covers email addressing and the missing-secret check, with `fetch` mocked and placeholder secrets from `vitest.config.js` (they override `.dev.vars`), so it never sends anything. Scoring and rendered-email coverage is the repo-root `e2e/` Playwright suite below.

### End-to-end tests (run from `e2e/`)

```bash
npm install
npm run install-browsers
npm test              # UI + Results groups (never sends email)
npm run test:ui       # assessment page + persona wizard (no secrets needed)
npm run test:results  # worker scoring + rendered email via test mode (needs WOTC_TEST_SECRET)
npm run test:emails   # sends ~20 real emails to eyeball (needs WOTC_TEST_SECRET + TEST_EMAIL_TO)
```

Three Playwright projects: **UI** drives the deployed page and persona wizard (no submission, so no reCAPTCHA/secrets); **Results** checks the worker's scoring and rendered email through its secret-gated `X-Test-Secret` test mode (sends nothing) and includes `key-sync.spec.js`, which diffs the form and worker source files without any network or secret; **Emails** delivers curated reports only to `TEST_EMAIL_TO`. To test uncommitted worker changes before deploying, point `WORKER_URL` at a local `wrangler dev` (with `TEST_SECRET` in `.dev.vars`). `npm test` excludes the Emails group so a plain run can never send. `WOTC_TEST_SECRET` must match the worker's `TEST_SECRET` secret. Full detail in `e2e/README.md`.

## Deployment

One workflow, `deploy-to-cloudflare.yml`, with two independent jobs. Both run on every push to `main` (and on manual dispatch); pushes that only touch `.github/workflows/**` are skipped. Both need the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repo secrets.

- **Site** (`deploy-site` job): builds with Hugo and runs `wrangler pages deploy public --project-name=whoownsthecode`.
- **Worker** (`deploy-worker` job): runs `npm run deploy` (`wrangler deploy`) from `ai-assessment-worker/` on every push to `main`, whether or not the worker changed, so any push to `main` ships the current worker source. The Worker is named `whoownsthecode-forms` and lives at `https://whoownsthecode-forms.richard-dd5.workers.dev` (the folder is still `ai-assessment-worker/`). `npm run deploy` by hand still works for an out-of-band deploy.
- **Worker config:** `ai-assessment-worker/wrangler.jsonc` is the authoritative config (Wrangler reads it in preference to `wrangler.toml`, which is a leftover). It holds the Worker `name` and `observability`. No email values belong in either file: `EMAIL_FROM` and `EMAIL_TO` are Worker secrets set in the Cloudflare dashboard, and a plain var of the same name would conflict with them.
- **Renaming the Worker:** rename it in the Cloudflare dashboard first, so the existing Worker and its secrets carry over, and only then change `name` in `wrangler.jsonc` (and the worker URL in `content/assessment.md`, `content/contact.md`, and the e2e `WORKER_URL` defaults). Changing the config first makes the next deploy create a brand-new Worker with no secrets, and the forms break.

## Architecture

### Hugo site

- `config.toml` is the control panel. The navbar links, hero text, footer, and AI-tools strip caption are driven by `[params.*]` entries there (`[params.hero]`, `[params.aitools]`, `[params.footer]`, `[[params.navbar]]`), not hardcoded in templates. `layouts/index.html` is a bespoke single-file homepage layout (hero with a plain-language "Where it matters" card, the `home/ai-tools.html` logo strip, the "four ways" risk cards, a plain case-law timeline, and the closing CTA); it is not a generic `sectionN`-partial page. The homepage is intentionally written for non-developers (founders, executives, counsel): no fake terminals, `function()` headings, git-log commit hashes, `//` eyebrows, or other code decoration. That feedback came from non-technical readers in August 2026; keep the homepage plain even though the interior pages keep the editor-panel shell.
- `content/*.md` are the pages (assessment, authors, contact, faq, presentations, resources, workshops). Each maps to a navbar URL.
- `content/developments/` is the **Developments** section, a running blotter of court rulings, agency guidance, and industry events (`/developments/`). `layouts/developments/list.html` renders the list newest first inside the editor-panel shell; each entry shows its date, title, and the front-matter `summary` blurb. Post front matter: `date` is the **event** date (used for ordering), `lastmod` is when the entry was written or last edited, `displaydate` (optional, e.g. `"June 2026"`) overrides the formatted date on the list and post when only a month is known, and `summary` is the one- or two-sentence blurb. Posts render through the default single layout, which adds the date line and an "All developments" link for this section only. Every post ends with the standard disclaimer line (copy it from the bottom of `content/faq.md`).
- `content/transcripts/` holds cleaned presentation transcripts. Each file sets `url: /presentations/transcripts/<slug>/` so the pages live under Presentations (and keep the Presentations nav link highlighted); the section's own `_index.md` is `build: render: never` so no bare `/transcripts/` page is emitted. Link each transcript from `content/presentations.md` in the existing `Month | [Transcript](...)` style.
- The theme is a customized copy of the Bulma-based **Fresh** theme, vendored directly into the repo root (`layouts/`, `static/`, `assets/`) rather than installed under `themes/` (that directory is empty). Edit the root `layouts/` and `static/` directly.
  - `static/css/custom.css` is the **single, hand-maintained stylesheet that is actually served** (the earlier `bulma.css` / `style.css` / `icons.css` were removed). It is a bespoke "REPL" code-editor design system, not the original Fresh/Bulma CSS. The Hugo build does NOT run a Sass pipeline; `layouts/partials/css.html` links `custom.css` with a content-hash cache-buster (`?v=<md5>` via `readFile | crypto.MD5`) so browsers refetch it whenever it changes, and loads the Google Fonts (JetBrains Mono + IBM Plex Sans) with `display=fallback`. Edit `custom.css` directly.
  - Sass sources live under `assets/` (`assets/style.sass` imports `assets/fresh/core.scss`). They are kept for reference/recompilation only and are NOT published, because unreferenced files in `assets/` are not copied to the build. Do not expect editing them to change the site on its own; regenerate `static/css/style.css` if you change them.
  - Bulma is NOT vendored. An earlier full copy of the Bulma source repo under `static/bulma/` was removed (it was unused and was being deployed wholesale). `static/css/bulma.css` is the precompiled framework CSS. To recompile from Sass, re-add Bulma via npm or git and point an `@import` at it.
  - `layouts/partials/` contains the page chrome (navbar, hero, footer, single/list scaffolding) and `layouts/shortcodes/` provides `titleN`/`subtitleN` shortcodes used in content.
- `markup.goldmark.renderer.unsafe = true` is enabled, so content `.md` files can contain raw HTML. The assessment page (`content/assessment.md`) relies on this: it embeds the entire form markup plus the persona wizard and the reCAPTCHA + fetch submit script inline. `content/contact.md` likewise embeds a contact form + reCAPTCHA submit script that POSTs to the same worker.
- **Light theme only.** The color-scheme toggle was removed; `layouts/_default/baseof.html` hardcodes `<html data-theme="light">` and `meta.html` sets `<meta name="color-scheme" content="light">`. `custom.css` still contains the dark token sets (`@media (prefers-color-scheme: dark)` and `:root[data-theme="dark"]`), but they are inert while `data-theme="light"` is forced. Do not re-add a toggle without also unforcing that attribute. Always style through the CSS custom properties (tokens), never hardcode hex colors, so a future dark mode can be re-enabled.
- Interior pages render through `layouts/partials/single/content.html`, an editor-panel shell (tab = `<name>.md`, a `~/whoownsthecode` path that links home). It honors a `hidetitle: true` front-matter flag to suppress the `<h1>`. The top nav, footer, and mobile menu all iterate `[[params.navbar]]`; the Assessment link is rendered as a purple `nav-cta` button (see `.nav a.nav-cta` in `custom.css`). Phone-specific layout fixes live in the `@media (max-width: 520px)` block of `custom.css`.
- `_go.mod` is intentionally inert (underscore-prefixed). Hugo modules are not active; do not rename it to `go.mod` expecting module behavior.

### Assessment worker (`src/index.js`)

Single-file Worker, default `fetch` export, no framework. Request flow:

1. Accepts `POST` of a JSON body (the form on the assessment page serializes itself to JSON and POSTs here). `OPTIONS` returns CORS preflight; other methods 405.
2. Honeypot: if the `website` field is present, returns `200 OK` without doing anything (bot trap).
3. Verifies the Google reCAPTCHA v3 token against `siteverify`, requiring `action === "submit"` and `score >= 0.3`.
4. `computeRiskAssessment()` produces **two** 0-100 scores, an **inbound** and an **outbound** risk, from a single `SCORED` array. Each entry has a `weight` (10 = high, 5 = medium), a `riskWhen` flag, and an `axis` (`inbound` = what the AI put into your build and whether you catch and trace it: prompting policy, review, restrictions, labeling; `outbound` = what you ship and the record you would produce to prove title: commits, docs, stored prompts, tool terms, contracts, policies, training). Most questions are `riskWhen: "no"` (the safe answer is "Yes"); a few are inverted with `riskWhen: "yes"` (e.g. `ai_in_production`, `vendor_ai_use`). Some are `graded: true` (Always/Sometimes/Never, where "Sometimes" scores half weight). Only the safe answer scores zero: "Don't know" and unanswered both score full risk. The ownership question (`assert_code_ownership`, `ownership: true`) is the one exception: "Yes" scores zero only when at least two of the authorship-record questions (`AUTHORSHIP_RECORD_KEYS`: commits, docs, prompts, labeling "Always") are also safe, otherwise it scores full weight and both emails carry an "asserted but unsupported" note; "No" scores half. Persona exclusions are resolved **server-side** from `persona_primary` via the worker's own `PERSONA_EXCLUDED` copy (the client posts nothing about them). Each axis is normalized to 0-100 over only the questions actually shown (so exclusions don't skew the scale), then a context multiplier (>5 tools, code-like usage, individual/unknown tool tier, high/unknown share of AI-generated code) capped at 1.25 is applied, and each score is bucketed into Low/Moderate/High/Critical bands. There is no ownership cap any more. Changing the question set means updating the `SCORED` array, the `QUESTIONS` array (currently Q1-Q20), and the form fields in `content/assessment.md` together.
5. Builds both a plain-text and an HTML email of the answers + score and sends via the **Resend** API to `EMAIL_TO` and the submitter.

The same endpoint also serves the **contact form** (`content/contact.md`), discriminated by `form_type: "contact"`: after the shared honeypot + reCAPTCHA gate (steps 2-3), it skips scoring and emails the `name` / `email` / `subject` / `message` through Resend to `EMAIL_TO` (reply-to the sender) instead of building the assessment report. Both forms use the same worker URL and the same public reCAPTCHA site key.

Secrets the worker expects (set in the Cloudflare dashboard or via `wrangler secret`, never committed; `.dev.vars` for local runs): `EMAIL_FROM`, `EMAIL_TO`, `RECAPTCHA_SECRET`, `RESEND_API_KEY`, `TEST_SECRET`. `EMAIL_FROM` is the From address on every email and must be on a domain verified in Resend; `EMAIL_TO` receives the contact and internal assessment emails and is the Reply-To on the visitor copy. If either is missing or blank, the worker logs which one with `console.error` and returns a 500 before calling reCAPTCHA or Resend (this includes test mode). Never write the real addresses in this file or the README. Emails to `EMAIL_TO` (contact and the internal assessment copy) have subjects prefixed `[Who Owns The Code] `; the visitor copy does not, and its failure is logged with `console.error` but does not fail the request. The reCAPTCHA **site** key is public and hardcoded in `content/assessment.md`.

When editing the assessment, keep these in sync between `content/assessment.md` and `src/index.js`: the form field `name`s vs the `SCORED` and `QUESTIONS` arrays; the `PERSONA_EXCLUDED` map (one copy in each file; `e2e/tests/key-sync.spec.js` diffs them along with the other lists here, and runs without secrets in every `npm test`); the `ai_usage` checkbox `value`s vs `hasCodeLikeUsage()`; the `ai_tool_tier` and `ai_code_share` option `value`s vs the multiplier logic in `computeRiskAssessment()`; the graded (Always/Sometimes/Never) answer `value`s for `code_reviewed` / `code_labeled` vs the `graded` branch of `riskFraction()`; the assistance checkbox `value`s vs `ASSISTANCE_VALUE_TO_LABEL`; and the `*_other` free-text field names (`ai_tools_other`, `ai_usage_other`, `assistance_other`) vs what the worker reads. A field added or renamed on one side but not the other is silently unscored or unreported. For the contact form, keep `content/contact.md`'s field names (`form_type`, `name`, `email`, `subject`, `message`, and the `website` honeypot) in sync with the `form_type === "contact"` branch in `src/index.js`.

## Conventions

- Writing style for all content (Markdown, comments, commit messages): do not use en-dashes or em-dashes. Use a hyphen, or rephrase with commas/parentheses/colons.
- **"Updated" dates.** The footer of every page is one line, `// © ... All rights reserved. Educational service, not legal advice. Updated: <2 January 2006>`, built in `layouts/partials/footer.html`. The date is the page's `.Lastmod`, which comes from the file's **last git commit** (`enableGitInfo = true` and `[frontmatter] lastmod = [':git', 'lastmod', 'date']` in `config.toml`), so it updates on every push with no front-matter edits. List pages (the homepage, `/developments/`) show the newest date among themselves and every page under them. CI needs full history for this (`fetch-depth: 0` on the checkout in `deploy-to-cloudflare.yml`); a shallow clone would stamp every page with the latest commit date. Front-matter `lastmod`/`date` are only fallbacks for uncommitted files, so there is no need to bump them when editing. A commit that touches many files (a bulk reformat, say) moves all of their dates.
