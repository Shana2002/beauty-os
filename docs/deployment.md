# CI, Vercel and Android builds

## Continuous integration

[CI](../.github/workflows/ci.yaml) checks branch pushes, pull requests and manual runs. It uses Node 24 and the pnpm version from `package.json`. It installs the frozen lockfile, checks TypeScript, runs the unit tests and disposable PostgreSQL suite, builds the Vite admin portal and bundles the Expo Android app. The PostgreSQL cluster runs entirely on the runner. CI has no hosted database access requirements.

## Production admin portal

Only successful CI runs on `main` call [deploy.yaml](../.github/workflows/deploy.yaml). Pull requests have no deployment step. Vercel's automatic Git builds are disabled in [vercel.json](../vercel.json) to keep CI in charge of deployment.

1. Create or link the Vercel project for the admin portal with the repository root as its root directory and Node 24. The build publishes only `apps/admin/dist`. The `/welcome` rewrite handles invitation links.
2. In the Vercel **Production** environment set `VITE_ENVIRONMENT` to `production`, `VITE_SUPABASE_URL` to the production project's HTTPS URL, and `VITE_SUPABASE_PUBLISHABLE_KEY` to its matching publishable key. These are public browser settings. Keep service-role keys out of client builds. The production check rejects the shared development project.
3. Configure Supabase Auth's site URL, exact `/welcome` redirect and the invitation function's `ADMIN_ORIGIN` for the production domain as described in the [README](../README.md).
4. In **GitHub → Settings → Secrets and variables → Actions** add repository secrets `VERCEL_TOKEN`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID`. Obtain the IDs from the linked project's `.vercel/project.json`. Keep this folder private.
5. Push to `main` or select **Actions → CI → Run workflow** on `main`. The deployment uses [Vercel's prebuilt workflow](https://vercel.com/kb/guide/how-can-i-use-github-actions-with-vercel) and records the resulting URL in the job summary. Verify sign-in and a direct visit to `/welcome`.

With all three secrets absent, the summary reports a skipped deployment. A partial configuration fails. This workflow does not migrate the production database or publish Supabase functions.

## Android development prereleases

The [Android development APK workflow](../.github/workflows/android.yaml) runs manually on `main`. Use a protected GitHub environment named `android-development`. Restrict it to `main` and limit access to the signing key.

- Add environment variables `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for the development project.
- Add environment secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Use the same development certificate for in-place updates. Never commit a keystore. The Android production signing key belongs in a separate release process.
- For each app update, increment the version and Android version code in `apps/staff/app.json`, and add `release-notes/<version>.md` with the changes and testing instructions.
- Select **Actions → Android development APK → Run workflow**. Download the artifact containing the signed APK, SHA-256 file and release notes. Artifacts expire after 14 days. Verify the certificate and install over the previous test version before publishing.
- To distribute a tested build publicly, create a GitHub prerelease at the tested commit using the matching notes and attach the APK and its checksum. Keep user data and privileged keys out of releases. The build workflow itself only creates an artifact.
