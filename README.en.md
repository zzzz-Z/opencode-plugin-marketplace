# OpenCode Desktop Plugin Marketplace

[简体中文](README.md) · English

Find third-party plugins in the session sidebar, read their READMEs, check repository stars, and manage local installations. Search works offline as you type. You can save favorites and add searchable notes.

This independent community plugin requires OpenCode Desktop with GUI contract `1.22`. The interface and catalog summaries are in Simplified Chinese. The guide pairs English instructions with the labels you’ll see on screen. Choose just one installation method to avoid loading duplicate copies.

## Install

### Install with the CLI (recommended)

On the computer running Desktop, open a terminal and use the OpenCode CLI to install from [npm](https://www.npmjs.com/package/opencode-plugin-marketplace):

```sh
opencode plugin add opencode-plugin-marketplace
```

You can also install directly from GitHub:

```sh
opencode plugin add github:zzzz-Z/opencode-plugin-marketplace
```

Both commands update your global configuration and keep the installed version until you update it. To follow `main` automatically, use the command below instead. This branch can include unreleased changes.

```sh
opencode plugin add 'github:zzzz-Z/opencode-plugin-marketplace#main'
```

### Install the ZIP manually

**[Download marketplace.zip](https://github.com/zzzz-Z/opencode-plugin-marketplace/releases/latest/download/marketplace.zip)** · [SHA-256 checksum](https://github.com/zzzz-Z/opencode-plugin-marketplace/releases/latest/download/marketplace.zip.sha256) · [All releases](https://github.com/zzzz-Z/opencode-plugin-marketplace/releases)

No CLI, Node.js, or build tools required. Extract the entire `marketplace/` folder into `~/.config/opencode/plugins/`. If you set `XDG_CONFIG_HOME`, use `$XDG_CONFIG_HOME/opencode/plugins/` instead. GitHub’s automatic **Source code** archives are for development.

```text
plugins/
└── marketplace/
    ├── plugin.toml
    ├── LICENSE
    └── src/
        ├── init.ts
        └── …
```

**Verify the download:** Save the ZIP and `.sha256` file from the same release together. In that folder, run `shasum -a 256 -c marketplace.zip.sha256` on macOS or `sha256sum -c marketplace.zip.sha256` on Linux. On Windows, run `Get-FileHash .\marketplace.zip -Algorithm SHA256` in PowerShell and compare the hash with the first column of the checksum file.

### Enable and verify

1. Open **Settings → Extensions → Plugins**. Find **插件市场** (Plugin Marketplace), check its source and permissions, and enable it. Click **Reload** if the list is out of date.
2. Enter `/marketplace` in a session, or choose **+ → 插件市场** in the sidebar. Type `gitlabauth` to find `opencode-gitlab-auth`.

### Upgrade or remove

- **CLI installation:** Run `opencode plugin list` to see installed plugins. Use `opencode plugin update <target>` to update or `opencode plugin remove <target>` to uninstall. Replace `<target>` with the full argument you passed to `add`, including `github:` and `#main` if used.
- **ZIP installation:** Disable the marketplace and move its old folder outside `plugins/`. To upgrade, put the new folder in its place and reload. To roll back, restore the old folder. Move the old folder out first if switching to the CLI.

Desktop stores your favorites and notes separately. Removing the marketplace leaves other plugins installed.

## Preview

![Plugin Marketplace in the Desktop sidebar, with search, category and sort controls above a two-column grid](docs/assets/marketplace.png)

The screenshot shows an offline demo session. Remote sessions support browsing. Installing, updating, or removing plugins requires a writable local service. **Pressing Enter in 全部 (All) sends your query to npm.** Keep private information out of online searches. Check the full package name, publisher, and permissions before installing.

| Guide | What it covers |
| --- | --- |
| [Usage and troubleshooting](docs/how-to/usage.en.md) | Search, shortcuts, sync, installed plugins, permissions, and data |
| [Changelog](CHANGELOG.en.md) | Release highlights and upgrade notes |
| [Contributing](CONTRIBUTING.en.md) | Source layout, testing, packaging, and releases |
| [Security](SECURITY.en.md) | Trust boundaries and private reporting |

The project code is [MIT licensed](LICENSE). Names, descriptions, and download counts come from public npm metadata. Third-party plugins have their own licenses.
