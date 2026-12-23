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

## Android development prereleases

The [Android development APK workflow](../.github/workflows/android.yaml) runs manually on `main`. Use a protected GitHub environment named `android-development`. Restrict it to `main` and limit access to the signing key.

- Add environment variables `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for the development project.
- Add environment secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Use the same development certificate for in-place updates. Never commit a keystore. The Android production signing key belongs in a separate release process.
- For each app update, increment the version and Android version code in `apps/staff/app.json`, and add `release-notes/<version>.md` with the changes and testing instructions.
- Select **Actions → Android development APK → Run workflow**. Download the artifact containing the signed APK, SHA-256 file and release notes. Artifacts expire after 14 days. Verify the certificate and install over the previous test version before publishing.
- To distribute a tested build publicly, create a GitHub prerelease at the tested commit using the matching notes and attach the APK and its checksum. Keep user data and privileged keys out of releases. The build workflow itself only creates an artifact.
