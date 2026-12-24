# CI, Vercel and Android builds

## Continuous integration

[CI](../.github/workflows/ci.yaml) checks branch pushes, pull requests and manual runs. It uses Node 24 and the pnpm version from `package.json`. It installs the frozen lockfile, checks TypeScript, runs the unit tests and disposable PostgreSQL suite, builds the Vite admin portal and bundles the Expo Android app. The PostgreSQL cluster runs entirely on the runner. CI has no hosted database access requirements.

## Production admin portal

Only successful CI runs on `main` call [deploy.yaml](../.github/workflows/deploy.yaml). Pull requests have no deployment step. Both Vercel configurations disable automatic Git deployments.

1. Link the Vercel project with Node 24 and set Root Directory to [apps/admin](../apps/admin/vercel.json) with files outside the root included for the shared workspace and production check. The [repository root](../vercel.json) also works. Both configurations publish only `apps/admin/dist` and serve `/welcome` for invitation and recovery links.
2. In the Vercel **Production** environment set `VITE_ENVIRONMENT` to `production`, `VITE_SUPABASE_URL` to the production project's HTTPS URL, and `VITE_SUPABASE_PUBLISHABLE_KEY` to its matching publishable key. These are public browser settings. Keep service-role keys out of client builds. The production check rejects the shared development project.
3. Configure Supabase Auth's site URL, exact `/welcome` redirect and the invitation function's `ADMIN_ORIGIN` for the production domain as described in the [README](../README.md).
4. In **GitHub → Settings → Secrets and variables → Actions** add repository secrets `VERCEL_TOKEN`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID`. Obtain the IDs from the linked project's `.vercel/project.json`. Keep this folder private.
5. Push to `main` or select **Actions → CI → Run workflow** on `main`. The workflow runs [vercel deploy --prod](https://vercel.com/docs/cli/deploy) from the repository root. Vercel builds the portal with the saved Production settings. A runner using `vercel pull` can receive `[SENSITIVE]` placeholders for write-only values, which Vite would embed in a prebuilt bundle.
6. Open the production domain and confirm the sign-in button is enabled. A direct visit to `/welcome` without a token should load the portal and show **Link unavailable**. Test a new recovery email before signing off.

With all three secrets absent, the summary reports a skipped deployment. A partial configuration fails. This workflow does not migrate the production database or publish Supabase functions.

### Shared test portal

To use the Vercel domain for testing with the development Android build, set the GitHub Actions repository variable `ADMIN_DEPLOYMENT_TARGET` to `shared-development`. Configure the shared development Supabase URL and its publishable key in Vercel's Production environment. CI overrides `VITE_ENVIRONMENT` to `development` for this build. The check accepts only the known test project, and the portal labels the sign-in page as a test environment. Use fictional data.

Before using real salon data, configure the separate production project and its Auth redirects, remove the GitHub variable or set it to `production`, and run CI again. The default check rejects the shared development URL.

## Android development updates

The [Android development APK workflow](../.github/workflows/android.yaml) distributes the shared testing build through [GitHub Releases](https://github.com/Shana2002/flash-salon-app/releases). Use the `android-development` GitHub environment. Allow the branch `main` and tags matching `v*.*.*`. Restrict who can push version tags and edit workflows. The workflow checks that the tagged commit belongs to `main`.

- Set environment variables `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for the existing shared development project. Changing the project also changes which local records the account can access.
- Set environment secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Back up the original keystore securely. Never commit it. The [release script](../scripts/android-release.mjs) checks the public certificate fingerprint used by the existing Android debug builds. Use a separate signing key and distribution channel for production.

### Publish a new version

1. Increase both `expo.version` and `expo.android.versionCode` in [app.json](../apps/staff/app.json). Keep package `lk.flashsalon.staff`. Add `release-notes/<version>.md`, merge to `main` and check CI.
2. For an optional trial, run **Actions → Android development APK → Run workflow** on `main`. Its artifact lasts 14 days. Install over an earlier test version and check a saved bill after restart.
3. Push the matching tag from the tested commit. For example, for version 1.1.5 run `git tag v1.1.5` and `git push origin v1.1.5`. The workflow creates a public release with all three assets. Publishing a regular GitHub release with that tag also triggers the workflow. Leave its assets empty for the workflow. Drafts and prereleases are excluded from the update feed.
4. Check the [latest manifest](https://github.com/Shana2002/flash-salon-app/releases/latest/download/update.json) and **Account → Check for updates** on an older build with the updater. The manifest supplies the package, version, version code, size and SHA-256 digest. The app constructs the versioned URL, for example `https://github.com/Shana2002/flash-salon-app/releases/download/v1.1.3/app.apk`. Reserve the repository's latest regular release for Android updates.

The standalone app checks on launch and about every six hours while active and online. Users control the download and confirm installation in Android. The updater uses the app cache and leaves SQLite and SecureStore intact. Install 1.1.3 or later manually once on older devices. If installation fails, keep the existing app installed and verify the package, certificate and version code. See the [install instructions](../README.md#install-the-android-app).
