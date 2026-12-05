# Releasing OpenCode Loop

**Manual publication only.** GitHub Actions workflows were removed to stop runner consumption. Do not restore push, pull-request, scheduled or publish workflows. The published 0.6.10 release is immutable; changing main does not update npm.

## Manual checks

1. Use a clean checkout of the intended main commit and choose a new version. Update package.json, the package-lock root version, numeric release notes and the version-specific release metadata before publishing. Never reuse an existing npm version.
2. Install the project's dependencies locally and run targeted checks. The npm run check command performs source syntax checks only. Package-level test, smoke and canary entrypoints have been retired; historical regression source remains available in Git, but retired test/canary and maintainer-only scripts are excluded from the npm tarball. The installer, daemon and consumer diagnostic scripts remain packaged. No GitHub runner is needed. A successful syntax check is not runtime compatibility evidence.
3. Rebuild the checked-in bundles using the repository's existing bundling instructions and compare them to the source. Verify the standalone installer, uninstaller, native server exports and read-only sidebar. For OpenCode 2.4.1 verify matching OpenTUI 0.9.4 and Solid 1.9.17 with Bun; retain older host support only where independently checked. Verify real prompt admission, stop/clear, restart and native Goal ownership. Source or peer-range changes alone do not prove actual runtime behavior.
4. Check the registry latest/predecessor and candidate version, name, source SHA, tarball contents and exports. The old Actions polling command is retired and must fail immediately. The historic native-release helper is version-locked and does not authorize a new release.
5. Only after explicit approval and successful verification, an authorized maintainer may publish with npm's supported authentication. Do not expose credentials, bypass checks, or re-enable Actions to publish. Confirm the actual registry metadata and integrity, then independently install the published tarball and check it against the intended host.

Loop must remain independently installable and releasable. Goal is never an installation or publication dependency. No manual release is authorized by this document alone.
