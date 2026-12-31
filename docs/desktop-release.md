# Desktop builds and releases

## Install on Linux x64

Download the matching installer from [this fork’s releases](https://github.com/NWGKGIT/learnharness/releases). Linux packages are unsigned. To check a download against `SHA256SUMS`, save the checksum file in the same directory as the installer and run `sha256sum --check --ignore-missing SHA256SUMS`. Check that your chosen file is listed as OK.

| Format | Install or update |
| --- | --- |
| Arch Linux package | Run `sudo pacman -U ./LearnHarness-<version>-x64.pacman` with the downloaded filename. Use the same command for subsequent releases. |
| AppImage | Make the downloaded file executable with `chmod +x`, then launch it. Use **Settings → General** to check for updates. |

Quit LearnHarness before replacing an installed build. The [learning profile](getting-started.md#data-privacy-and-usage) is stored separately from the installation.

## Local Linux build

Use Node.js 26, npm, `bsdtar` and `zstd`. The archive tool comes with `libarchive` on Arch and `libarchive-tools` on Ubuntu. The first build needs network access for dependencies, fonts, Electron, and packaging tools.

```sh
npm ci
npm run plugins:setup
npm run desktop:dist
```

Find the installers, `latest-linux.yml`, and `SHA256SUMS` under `dist/<version>/`. The version comes from `package.json`. The unpacked app is in the same directory under `linux-unpacked/`. Local builds never publish.

- **Build and test the server** with `npm run desktop:build`. It builds the core plugins and Next server, checks the traced provider modules, assembles the static assets and fresh plugin authoring bundle, and probes the server under Electron.
- **Package that build** with `npm run desktop:package`. It uses the targets in [electron-builder.yml](../electron-builder.yml), checks the updater feed and creates SHA-256 checksums. Use `desktop:dist` to run both stages after source changes.

If temporary space runs out during packaging, set `TMPDIR` to a private directory on a filesystem with more free space. Keep it outside the source tree.

## Release workflow

[Linux desktop release](../.github/workflows/release.yml) calls the same [CI workflow](../.github/workflows/ci.yml) used for pull requests. The quality and desktop jobs run concurrently. The desktop job also builds both packages and tests the packaged provider and browser runtimes. Publication requires both jobs to pass.

- **Rehearse** by manually running **Linux desktop release** in Actions. The `learnharness-linux-x64` artifact contains both installers, the Linux update feed and the checksums for seven days. A manual run never publishes.
- **Publish** by updating the version in `package.json` and `package-lock.json`, committing the change and pushing the matching `vMAJOR.MINOR.PATCH` tag. A mismatched tag fails validation. The publish job downloads the verified artifact, checks the hashes again, and creates a GitHub release with generated notes. It needs write access to repository contents. It does not overwrite an existing release.

## AppImage updates

On Linux AppImage installs, the updater can replace a versioned filename with the new version's filename. When that happens, the old process updates exact, direct references to the old executable in `Exec` and `TryExec` of regular top-level `.desktop` files in `$XDG_DATA_HOME/applications` (or `~/.local/share/applications` if unset or relative), preserving arguments, unrelated lines, and file permissions. See [`electron/main.cjs`](../electron/main.cjs), [`desktop-entry.cjs`](../electron/desktop-entry.cjs), [`preload.cjs`](../electron/preload.cjs), [`update-settings.tsx`](../components/settings/update-settings.tsx).
