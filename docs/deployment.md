# CI, Vercel and Android builds

Use the [multi-account migration guide](multi-account-database-migrations.md) for the current protected worker, per-project secrets, deployment gates and [Sinhala setup](multi-account-database-migrations-si.md).

Follow the [shop rollout and recovery guide](shops.md) before any production deployment. The [CI workflow](../.github/workflows/ci.yaml) uses a protected coordinator. Keep the Vercel Git integration disabled for production. Every shop resolves its project at runtime.

## Android development updates

The [Android development APK workflow](../.github/workflows/android.yaml) distributes the shared testing build through [GitHub Releases](https://github.com/Shana2002/flash-salon-app/releases). Use the `android-development` GitHub environment. Allow the branch `main` and tags matching `v*.*.*`. Restrict who can push version tags and edit workflows. The workflow checks that the tagged commit belongs to `main`.

- Set `EXPO_PUBLIC_API_ORIGIN` to the development API HTTPS origin. The job fixes the build environment to development. Publishing requires the protected `ENABLE_DEVELOPMENT_APK` variable set to `enabled` and a version tag.
- Set environment secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Back up the original keystore securely. Never commit it. The [release script](../scripts/android-release.mjs) checks the public certificate fingerprint used by the existing Android debug builds. Use a separate signing key and distribution channel for production.

### Publish a new version

1. Increase both `expo.version` and `expo.android.versionCode` in [app.json](../apps/staff/app.json). Keep package `lk.flashsalon.staff`. Add `release-notes/<version>.md`, merge to `main` and check CI.
2. For an optional trial, run **Actions → Android development APK → Run workflow** on `main`. Its artifact lasts 14 days. Install over an earlier test version and check a saved bill after restart.
3. Push the matching tag from the tested commit. For example, for version 1.1.5 run `git tag v1.1.5` and `git push origin v1.1.5`. The workflow creates a public release with all three assets. Publishing a regular GitHub release with that tag also triggers the workflow. Leave its assets empty for the workflow. Drafts and prereleases are excluded from the update feed.
4. Check the [latest manifest](https://github.com/Shana2002/flash-salon-app/releases/latest/download/update.json) and **Sign in → Check for updates** on an older build with the updater. The manifest supplies the package, version, version code, size and SHA-256 digest. The app constructs the versioned URL, for example `https://github.com/Shana2002/flash-salon-app/releases/download/v1.1.3/app.apk`. Reserve the repository's latest regular release for Android updates.

The development app checks for APK updates while signed out, online and free of queued work. Users control the download and confirm installation in Android. The updater uses the app cache and leaves SQLite and SecureStore intact. Install 1.1.3 or later manually once on older devices. If installation fails, keep the existing app installed and verify the package, certificate and version code. See the [install instructions](../README.md#install-the-android-app).
