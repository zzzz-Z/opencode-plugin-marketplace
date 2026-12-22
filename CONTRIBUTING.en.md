# Contributing

[简体中文](CONTRIBUTING.md) · English

Clone outside the Desktop plugins folder so the host doesn’t scan your development dependencies. To use the plugin, follow the [installation guide](README.en.md) instead.

## Local checks

Use Node.js 24 LTS, npm, and Python 3.9+ for packaging. The packaging script uses only the Python standard library.

```sh
git clone https://github.com/zzzz-Z/opencode-plugin-marketplace.git
cd opencode-plugin-marketplace
npm ci --ignore-scripts
npm run check
```

`npm run check` runs the type checker and Node tests. Tests load the entry point with simulated host services and never install third-party plugins. Include a regression test with fixes. When reporting a problem, give your OS, versions, steps to reproduce, and expected result. [Remove sensitive information](SECURITY.en.md) first.

## Source layout

| Path | Responsibility |
| --- | --- |
| `plugin.toml`, `src/init.ts` | Desktop entry point, window lifecycle, host services, asynchronous operations, and panel interactions |
| `src/catalog.ts` | Chinese summaries, search, ranking, and categories |
| `src/registry.ts` | npm responses, cache validation, CLI targets, and external links |
| `src/presentation.ts` | Card styles, number and date formats, and responsive layouts |
| `src/constants.ts`, `src/types.ts` | Version, sync settings, catalog types, and window state |
| `src/data/` | npm snapshot and Chinese descriptions; record the source and date when refreshing |
| `tests/`, `scripts/` | Simulated host tests and release packaging |

Desktop loads TypeScript directly. Use only host modules and relative imports at runtime. Process large catalogs in batches. List new runtime files under `files` in `package.json`. Preserve confirmation prompts, target validation, and checks for server changes when editing installation logic.

## Package and release

Maintain each Chinese page alongside its `.en.md` counterpart. Update both when labels, shortcuts, or permissions change. Keep Chinese control labels in English instructions so readers can match them to the UI.

1. Align versions in `package.json`, `plugin.toml`, and `src/constants.ts`. Update the lockfile and [changelog](CHANGELOG.en.md).
2. Run `npm run package`. Check `dist/marketplace.zip` and `dist/marketplace.zip.sha256`. Inspect the npm file list with `npm pack --dry-run --ignore-scripts`.
3. Extract the ZIP. Use isolated HOME and XDG directories and follow the [Desktop GUI debugging guide](https://opencode.ai/docs/build/plugins/gui#run-and-reload) to load `marketplace/`. Check narrow and wide layouts, search, favorites, returning from details, and read-only controls. Keep installation tests separate from personal settings.
4. Check CI and review the changes. Tag the verified commit as `v<version>`, create a GitHub Release, and attach both files. Download the public assets and verify the checksum again. If a regression appears, flag the affected version, restore the previous verified release, and publish a fix.

CI runs checks only. Keep `node_modules/`, `dist/`, debug artifacts, and user data out of commits.
