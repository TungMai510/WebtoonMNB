# WebtoonMNB — Cloudflare migration

## Scope

WebtoonMNB is a personal webtoon publishing site, not a multi-author platform.
The supported product surface is intentionally limited to:

- Public comic introduction and cover.
- Public chapter list and vertical image reader.
- One private administrator login.
- Create/edit/delete comics and chapters.
- Upload, order, replace and delete chapter images.

Out of scope: reader accounts, comments, social features, subscriptions, multi-tenant roles, creator marketplace, AI authoring studio.

## Confirmed deployment target

- Frontend: GitHub Pages.
- API: Cloudflare Workers on workers.dev.
- Metadata: Cloudflare D1.
- Media: Cloudflare R2.
- No custom domain at this stage.
- Original image files are retained in R2 as archival assets.
- Optimized WebP derivatives are served to readers. The browser caps derivative width at 2400 px and height at 16000 px to stay within WebP encoder limits; ordinary long vertical panels retain their natural scale.

## Branch and safety

Implementation branch: `refactor/cloudflare-personal-publishing`

The production `main` branch must not be modified. Do not merge, push to `main`, configure production secrets, or deploy production services without explicit user approval.

## Data model

- `comics`: title, description, publication state and cover references.
- `chapters`: comic relationship, title, description and explicit order.
- `pages`: chapter relationship, original filename, original R2 key, WebP R2 key and explicit order.
- `admin_sessions`: hashed bearer-token sessions with expiry and revocation.

R2 key convention:

- `originals/covers/{comicId}/{assetId}.{ext}`
- `webp/covers/{comicId}/{assetId}.webp`
- `originals/pages/{chapterId}/{assetId}.{ext}`
- `webp/pages/{chapterId}/{assetId}.webp`

## Migration sequence

1. Add Worker API and D1 schema without changing the current public site.
2. Add a local development path and API contract tests.
3. Add browser-side WebP derivative generation while preserving the original upload.
4. Add a migration utility that imports the current cover and chapter images to R2 and verifies byte counts/checksums and ordering.
5. Switch frontend API and media URLs to the Worker endpoint.
6. Run clean-browser acceptance tests for public reading and administrator workflows.
7. Only after explicit approval, provision production resources and deploy.

## Data safety rules

- Never delete source images from Git until every original and WebP object is verified in R2 and the migrated catalog is verified.
- Keep original assets immutable; replacing a page creates new keys before updating metadata.
- Do not expose R2 write credentials to the browser.
- Require an administrator session for every mutation.
- Restrict CORS to the GitHub Pages origin and local development origin.
- Use short-lived bearer sessions stored in sessionStorage; store only token hashes in D1.
- Do not treat a successful upload as a successful migration until the D1 record and both R2 objects are verified.

## Current limitations

The repository's existing frontend still uses same-origin `/api` calls and its fallback catalog imports chapter images from the Git repository. The frontend must be migrated before Git-tracked assets can safely be removed. The existing Express backend remains the current implementation until the Worker API has parity and passes tests.

## Local setup (not yet executed)

1. Install dependencies with `npm ci`.
2. Create the D1 database and R2 bucket in your own Cloudflare account:
   - `npx wrangler d1 create webtoonmnb`
   - `npx wrangler r2 bucket create webtoonmnb-media`
3. Copy the D1 database ID returned by Cloudflare into `cloudflare/wrangler.toml`.
4. Copy `.dev.vars.example` to `.dev.vars` and replace both values with private credentials.
5. Set local Worker secrets in `.dev.vars` (`ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` of at least 12 characters). For a future remote Worker, set these with `npx wrangler secret put ADMIN_EMAIL` and `npx wrangler secret put ADMIN_PASSWORD`; never commit real values.
7. Apply the schema locally with `npm run cf:d1:migrate`; start the Worker with `npm run cf:dev`.
8. Set the GitHub repository variable `VITE_API_BASE_URL` to the Worker URL only after the Worker has passed local acceptance tests.

Production secrets and remote D1 migrations are deliberately not configured by this branch. The `cf:deploy` script is available for later use but must not be run until the user explicitly approves production deployment.

## Existing comic data migration

The repository currently contains the original cover `Bìa Chính thức.png` and 32 ordered source images in `Chương 1/`. The migration helper is deliberately separate from deployment:

1. Install its optional image encoder: `python -m pip install -r scripts/requirements-migrate.txt`.
2. Run a local dry-run first: `python scripts/migrate-legacy-to-cloudflare.py --dry-run`.
3. After a Worker and D1/R2 resources have been provisioned and tested, set `WEBTOON_API_URL` and `WEBTOON_ADMIN_EMAIL`. The script prompts for the admin password; do not place credentials in source files.
4. Run `python scripts/migrate-legacy-to-cloudflare.py` from the repository root.
5. The script creates the comic as a draft, uploads the cover and 32 pages, resumes using a local ignored manifest, verifies original and WebP SHA-256 metadata in R2, and only then publishes the comic.

The manifest is stored under `.data/cloudflare-migration.json` and is ignored by Git. The script never deletes or modifies the source images. It must not be run until the Cloudflare account resources and credentials are intentionally configured.
