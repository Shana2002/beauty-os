# Repository Guidelines

## Project Structure

This pnpm workspace contains the Vite admin portal in `apps/admin`, the Expo and React Native Android staff app in `apps/staff`, and shared TypeScript domain logic in `packages/shared/src`. Supabase configuration, SQL migrations, functions, and bootstrap files are under `supabase`. Node test files and PostgreSQL fixtures are in `tests`; release notes, operational guidance, and GitHub Actions workflows are in `release-notes`, `docs`, and `.github/workflows`.

## Build, Test, and Development

Use Node.js 24 and pnpm 10.34.9. Install dependencies with `pnpm install --frozen-lockfile`.

- `pnpm admin` starts the admin development server.
- `pnpm staff` starts Expo for the Android staff app.
- `pnpm typecheck` type-checks shared, admin, staff, and Supabase function projects.
- `pnpm test` runs Node’s built-in tests in `tests/*.test.mjs`.
- `pnpm test:db` runs the disposable PostgreSQL integration suite. It requires local PostgreSQL binaries.
- `pnpm build` builds the admin portal; `pnpm build:android` bundles the Expo Android app.

## Style and Naming

Write TypeScript and modern JavaScript as ES modules. Match surrounding files’ two-space indentation, single-quoted imports, trailing commas, and semicolon-free formatting. Use PascalCase for React component files and components, camelCase for functions and values, and lowercase kebab-case for release note filenames (for example, `release-notes/1.1.5.md`). Format changed files with the repository’s installed Prettier.

## Testing

Add regression tests in `tests/*.test.mjs` using `node:test` and `node:assert/strict`. Keep PostgreSQL-specific coverage and disposable SQL fixtures in `tests`. Run `pnpm test` and `pnpm typecheck` before submitting. Run `pnpm test:db` when changes affect database behavior or migrations. Preserve tests’ isolation setting when running the suite.

## Commits and Pull Requests

Follow the established imperative, conventional commit style, such as `feat: ...`, `fix: ...`, or `test: ...`. Keep commits focused. Pull requests should describe behavior and user impact, mention relevant checks, link related issues when available, and include screenshots for visible admin or Android UI changes. Call out database or release configuration requirements.

## Security and Releases

Never commit `.env` files, service-role keys, keystores, signing credentials, or customer data. Preserve workspace dependency and lockfile consistency. Android releases require an increased app version and `versionCode`, matching release notes, and the existing app signing certificate. Consult `docs/deployment.md` before publishing.
