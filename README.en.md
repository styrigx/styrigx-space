<div align="center">

[中文](README.md) | English

# Styrigx

**A Personal Digital Space**

The personal digital space of Sloan Gray (styrigx): a terminal-style personal website with five sub-sites (Blog, Curio, Daymark, Music, Book) and a service status page.

[styrigx.com](https://styrigx.com/) · [Blog](https://styrigx.com/blog/) · [GitHub @styrigx](https://github.com/styrigx) · [X @styrigx](https://x.com/styrigx)

![Deploy](https://img.shields.io/github/actions/workflow/status/styrigx/styrigx-space/deploy.yml?branch=main&style=flat-square&label=Deploy&color=2563eb)
![Hugo](https://img.shields.io/badge/dynamic/yaml?url=https://raw.githubusercontent.com/styrigx/styrigx-space/main/.github/actions/setup-hugo/action.yml&query=%24..HUGO_VERSION&label=Hugo&style=flat-square&color=2563eb&logo=hugo)
![Tailwind CSS](https://img.shields.io/badge/dynamic/json?url=https://raw.githubusercontent.com/styrigx/styrigx-space/main/package-lock.json&query=%24.packages%5B%27node_modules%2Ftailwindcss%27%5D.version&label=Tailwind%20CSS&style=flat-square&color=2563eb&logo=tailwindcss)
![Styrigx UI](https://img.shields.io/badge/dynamic/yaml?url=https://raw.githubusercontent.com/styrigx/styrigx-space/main/space/web/data/common/version.yaml&query=%24.ui&label=Styrigx%20UI&style=flat-square&color=2563eb)
![SGX](https://img.shields.io/badge/dynamic/yaml?url=https://raw.githubusercontent.com/styrigx/styrigx-space/main/space/web/data/common/version.yaml&query=%24.sgx&label=SGX&style=flat-square&color=2563eb)
![License](https://img.shields.io/badge/License-MIT-2563eb?style=flat-square)

</div>

---

## Contents

- [About](#about)
- [Screenshots](#screenshots)
- [Sites and features](#sites-and-features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Local development](#local-development)
- [Testing](#testing)
- [Deployment](#deployment)
- [Documentation](#documentation)
- [License](#license)

## About

This repository holds all of [styrigx.com](https://styrigx.com): one Hugo site (the main site plus five sub-sites) and a set of Cloudflare Workers.

- **Terminal style** — Home, the account and the AI window all work as "prompt + command + output", and every dialog opens centred; `Ctrl K` opens the site's single terminal on any page.
- **One site, one build** — the main site and `/blog/`, `/curio/`, `/daymark/`, `/music/`, `/book/` are one Hugo site in one Cloudflare Pages project, sharing one shell (top bar, navigation panel, quick panel, terminal, AI window).
- **Public pages, account permissions** — every page is open to visitors; writes and private items are for members of each product’s manage group; how far listening, AI and status monitoring open to visitors is set by permission switches (switch off = visitors get 404, v6.5.5). Identities are issued only by the account Worker (just root and the webmaster styrigx; permission = group); sign in on the admin page with a password or a passkey ([ADR-0006](docs/decisions/ADR-0006-identity-v6.md), [ADR-0007](docs/decisions/ADR-0007-groups-use-manage.md), [ADR-0010](docs/decisions/ADR-0010-browse-admin-split.md)).
- **Bilingual** — English is the default language (`/`), Chinese lives at `/zh/`; 25 palettes to choose from.

## Screenshots

Dark theme with the default motto. Phone shots use a Samsung phone viewport (412 × 915, Samsung Internet); DeX / desktop shots use the 1920 × 1080 desktop layout. Click an image for full size.

| | Home | AI card | Blog |
|---|---|---|---|
| **Phone** | <a href="docs/assets/screenshots/home-mobile-en.webp"><img src="docs/assets/screenshots/home-mobile-en.webp" alt="Home · Phone" width="200"></a> | <a href="docs/assets/screenshots/ai-mobile-en.webp"><img src="docs/assets/screenshots/ai-mobile-en.webp" alt="AI card · Phone" width="200"></a> | <a href="docs/assets/screenshots/blog-mobile-en.webp"><img src="docs/assets/screenshots/blog-mobile-en.webp" alt="Blog · Phone" width="200"></a> |
| **DeX / desktop** | <a href="docs/assets/screenshots/home-dex-en.webp"><img src="docs/assets/screenshots/home-dex-en.webp" alt="Home · DeX / desktop" width="200"></a> | <a href="docs/assets/screenshots/ai-dex-en.webp"><img src="docs/assets/screenshots/ai-dex-en.webp" alt="AI card · DeX / desktop" width="200"></a> | <a href="docs/assets/screenshots/blog-dex-en.webp"><img src="docs/assets/screenshots/blog-dex-en.webp" alt="Blog · DeX / desktop" width="200"></a> |

## Sites and features

| Site | Address | What's there |
|---|---|---|
| Home | [`/`](https://styrigx.com/) (Chinese `/zh/`) | Hero (`$ whoami`, name, typed tagline, personal motto) with a neofetch-style about card |
| Status | `/status/` (Chinese `/zh/status/`) | Read-only terminal window: service status, uptime, quota and usage; whether visitors see the monitoring data follows the `status.summary` switch (`status-manage` members always can) |
| Blog | [`/blog/`](https://styrigx.com/blog/) (Chinese `/blog/zh/`) | Posts, a tree of series, tags, RSS |
| Curio | `/curio/` (Chinese `/curio/zh/`) | Finds: collected sites and things |
| Daymark | `/daymark/` (Chinese `/daymark/zh/`) | A collection of quotes and the quote of the day |
| Music | `/music/` (Chinese `/music/zh/`) | Collected albums, played in a pop-out player; whether visitors can listen follows the `music.listen` switch (`music-manage` members always can) |
| Book | `/book/` (Chinese `/book/zh/`) | Books on the shelf, read right in the browser (EPUB / PDF) |

Shared by every site:

- **AI floating card (Gray AI)** — opened from the bottom-right button; a floating card on phones. Whether visitors can ask follows the `ai.ask` switch (`ai-manage` members always can): it first recalls from the site index (keywords + semantic vectors + read-only Curio queries), then a model streams the answer, rendered as Markdown; conversations stay on the device. The default model is Gemma 4 on Workers AI; private recall and picking another model (GPT-OSS 20B, Gemini) are for the webmaster only ([ADR-0004](docs/decisions/ADR-0004-ai-models.md)). While `ai.ask` is off, visitors don’t see the AI entry.
- **Terminal and identity** — `>_` in the top bar or `Ctrl / ⌘ K` opens the site's single terminal; the prompt follows the identity (visitor `nobody`, webmaster `styrigx`, `root`). `whoami` and `groups` show the identity and its groups, `passwd` and `passkey` manage your own credentials, `switch` lists and sets permission switches; root manages groups with `usermod`.
- **Account** — the avatar in the top bar opens the account window: avatar and profile, settings sync, signed-in devices.

## Tech stack

| Layer | What's used |
|---|---|
| Website | [Hugo](https://gohugo.io/) (version in [`setup-hugo`](.github/actions/setup-hugo/action.yml)), Tailwind CSS 4, native ES modules (bundled with Hugo `js.Batch`) |
| Hosting | Cloudflare Pages (static files only) |
| Backend | Cloudflare Workers (6), talking over service bindings + RPC |
| Storage | Cloudflare D1, KV, R2, Vectorize, Secrets Store |
| AI | Workers AI (Gemma 4, GPT-OSS 20B, bge-m3 embeddings), Google Gemini API |
| Testing | `node:test` (real SQL on `node:sqlite`), Playwright, Lighthouse CI, stylelint |
| CI / CD | GitHub Actions, Dependabot security updates |

## Architecture

```
browser ──► styrigx.com/*             styrigx-janus   page gate (asks the account Worker about the v6 session), main-site APIs, forwarding
                                         ├─ Pages  styrigx-space (static files for the main site + five sub-sites)
                                         ├─ service binding → styrigx-account   identity issuer, users and groups, credentials, personal data (no public route)
                                         ├─ service binding → styrigx-ai        on-site AI chat and keyword search
                                         └─ service binding → styrigx-status    monitoring, usage, scheduled jobs
        ──► styrigx.com/curio/api/*    ┐
        ──► styrigx.com/daymark/api/*  │
        ──► styrigx.com/music/api/*    ├ styrigx-atlas   content APIs (the gate asks back the site core)
        ──► styrigx.com/book/api/*     ┘
        ──► proxy.styrigx.com          styrigx-proxy        rule-set accelerating proxy, proxy subscriptions
```

Request paths, the role of each Worker, the front/back-end layering and the boundary rules CI enforces are in [System overview SGX-ARCH-001](docs/architecture/overview.md); each Worker's routes, bindings and data are in `space/workers/<name>/README.md`.

## Repository layout

```
styrigx-space/
├─ space/
│  ├─ web/       the one Hugo site: main site + sub-sites (kept apart as <dir>/<site>/), output in space/web/public/
│  ├─ scripts/   build, generator and static-check scripts (sub-site scripts in scripts/<site>/)
│  └─ workers/   all Workers, one directory each (directory = Worker name without styrigx-)
├─ tests/        all tests, grouped by what they test
├─ docs/         specifications and ADRs (index: docs/README.md)
└─ .github/      CI workflows, shared composite actions
```

Full details: [SGX-ARCH-002 Repository layout](docs/architecture/repo-structure.md).

## Local development

Requires Node.js 24 (`node:sqlite` needs at least 22) and Hugo (version defined in [`.github/actions/setup-hugo/action.yml`](.github/actions/setup-hugo/action.yml)).

```bash
git clone https://github.com/styrigx/styrigx-space.git
cd styrigx-space
npm ci
npm run build:css
hugo server -s space/web     # http://localhost:1313 — main site and all five sub-sites together
```

Locally nothing goes through the site core, so pages render as a visitor sees them; parts that need an identity (sign-in, AI, listening) don't work locally.

Production build: `npm run build` (CSS + one Hugo run), output in `space/web/public/`. Each Worker's routes, bindings and data are in `space/workers/<name>/README.md`; the Worker skeleton is defined in [`space/workers/README.md`](space/workers/README.md).

## Testing

From the repository root:

```bash
# Unit tests (Workers + main-site front end); run npm run build:css first
node --test tests/workers/janus/*.test.mjs tests/workers/account/*.test.mjs tests/workers/ai/*.test.mjs \
  tests/workers/status/*.test.mjs tests/workers/proxy/*.test.mjs "tests/space/ui/**/*.test.mjs"

npm run build && npm run test:sites                                   # sub-site unit tests (build first)
npx playwright test --config=tests/config/playwright.config.js        # main-site e2e and visual regression
npx playwright test --config=tests/blog/config/playwright.config.js   # sub-site e2e (same for curio / daymark)

space/scripts/deploy/ci-local.sh                     # run the CI groups locally (lighthouse excluded)
space/scripts/deploy/ci-local.sh unit build          # only the named groups
```

`ci-local.sh` never touches Cloudflare; the passkey group runs against a local emulator.

## Deployment

GitHub Actions ([`deploy.yml`](.github/workflows/deploy.yml)):

- **Pull requests** — `unit`, `build` (including generated-file `--check`, layering and route checks), `e2e-login`, `e2e-sites`, `visual`, `lighthouse`, rolled up into `quality`; plus `passkey-e2e`. Both must be green and the branch up to date with `main` before merging; merge commits only.
- **main** — Workers deploy in dependency order (AI, status, account → site core → content APIs atlas; the rule-set proxy in parallel), Pages last; every step has post-deploy checks and a smoke test, and rolls back to the pre-deploy version on failure.
- Every deploy job uses its own least-privilege deploy token, kept in a GitHub environment restricted to `main`; the repository holds no secrets.

Details: [SGX-OPS-001 CI and deployment](docs/guides/operations/deploy.md).

## Documentation

The specifications live in [`docs/`](docs/README.md) (written in Chinese); the index is [docs/README.md](docs/README.md). Good starting points:

| Document | What it covers |
|---|---|
| [Glossary](docs/guides/glossary.md) | Site, identity and account terms |
| [System overview](docs/architecture/overview.md) | Request paths, Worker responsibilities, layering rules |
| [Main site](docs/architecture/space.md) · [Blog](docs/architecture/blog.md) · [Curio and Daymark](docs/architecture/curio-daymark.md) | Pages and code locations per site |
| [v6 route inventory](docs/architecture/v6-route-inventory.md) | Which level each route needs (public / user / group / root) |
| [Content APIs atlas](space/workers/atlas/README.md) | APIs for the four products: Curio, Daymark, Music, Book |
| [Terminal-style UI system](docs/architecture/ui-system.md) · [Palette](docs/architecture/palette.md) | Interface rules |
| [CI and deployment](docs/guides/operations/deploy.md) | Check jobs, deploy order, rollback |
| [PRs and commits](docs/guides/contributing/pr-and-commits.md) · [Writing posts](docs/guides/contributing/blog-writing.md) | Contribution conventions |
| [ADR-0001](docs/decisions/ADR-0001-one-repo-one-site.md) · [ADR-0002](docs/decisions/ADR-0002-lock-screen.md) · [ADR-0003](docs/decisions/ADR-0003-account-v3.md) · [ADR-0004](docs/decisions/ADR-0004-ai-models.md) · [ADR-0005](docs/decisions/ADR-0005-terminal-entry-v5.md) · [ADR-0006](docs/decisions/ADR-0006-identity-v6.md) · [ADR-0007](docs/decisions/ADR-0007-groups-use-manage.md) · [ADR-0008](docs/decisions/ADR-0008-layers-and-terms.md) · [ADR-0009](docs/decisions/ADR-0009-api-contract.md) · [ADR-0010](docs/decisions/ADR-0010-browse-admin-split.md) · [ADR-0011](docs/decisions/ADR-0011-pages-asset-retention.md) | Decision records (a ledger, in date order): one site, lock-screen evolution, account V3, AI models, v5 terminal, v6 identity, v6 groups, layers and terms, API contract, browse/admin split, Pages asset retention; the current identity model is ADR-0006 and ADR-0007 |

## License

Code is released under the [MIT](LICENSE) license; posts, images, avatars and other personal content are all rights reserved.

<p align="center">© 2020–2026 Sloan Gray</p>
