---
title: Usage and troubleshooting
domain: marketplace
type: how-to
status: active
owner: zzzz-Z
updated: 2026-12-22
tags: [desktop, plugins]
---

# Usage and troubleshooting

[简体中文](usage.md) · English

Use this guide after enabling the marketplace in Desktop. For installation or upgrades, see the [download instructions](../../README.en.md).

1. In a session, choose **+ → 插件市场** in the sidebar, enter `/marketplace`, or press `⌘ Shift M` (`Ctrl Shift M` on Windows and Linux).
2. Type `gitlab`, `记忆` (memory), or `auth gemini`. Click a card for the full package name, catalog version, publisher, and installation details. Click `☆` to save a favorite. Notes added in the details view are stored locally and included in searches.

## Search and network access

| Action | What happens |
| --- | --- |
| Type in the search field | Searches names, descriptions, keywords, publishers, and notes in the current tab. Separate terms with spaces or commas to require all of them. Try `gitlabauth` to find `opencode-gitlab-auth`. |
| Switch the sort order | **相关** (Relevance) prioritizes exact package names. **热门** (Popular) sorts by weekly downloads. **最新** (Newest) sorts by publication date and shows dates on cards. |
| Click **在全部中查找** (Search all) | If **收藏** (Favorites), **已安装** (Installed), or a category returns nothing, keep the query and search the entire local catalog offline. `1 / 170 项` means one match out of 170 entries in the tab. |
| Press Enter in **全部** (All), click **联网搜索** (Search online), or enter `/marketplace gitlab` | Sends the query to npm and retrieves up to 100 results. Matching packages join the local catalog. Current filters still apply. Avoid sending private terms. |
| Click **同步目录** (Sync catalog) | Fetches npm results for `opencode-plugin`, `opencode-v2`, and `opencode` in groups of up to 30, 2, and 25 pages respectively. **停止同步** (Stop sync) lets the current request finish and keeps results received so far. |
| Open details → **查看 Star** (View stars) | Looks up public GitHub or GitLab.com stars and the project path. If the repository URL is missing, the marketplace checks the homepage URL and queries npm only if it cannot identify the project there. The count appears on cards and can be refreshed in details. Packages sharing a repository show the same project-wide count. |
| Click the README prompt or **联网加载** (Load online) | Fetches a README from npm by package name and displays up to 8,000 characters. Refresh it or follow the npm link for the full text. |

The catalog can miss untagged packages and include incompatible ones. Download counts and dates come from a snapshot. Search online or sync to refresh the data. **Inclusion, ranking, and Chinese summaries do not imply a security review or an official endorsement.**

In the search field, use `↑` and `↓` to select a result. Press `⌘ Enter` or `Ctrl Enter` to open details. `Esc` returns to the list or clears the query, category, status filter, and tab selection in stages. **重置** (Reset) clears filters in one step.

## Install, update, and remove plugins

For example, search for `WorkBuddy`, verify the full package name `@magpie-community/opencode-workbuddy-auth`, then click **安装** (Install) and confirm. Alternatively, click **复制安装命令** (Copy install command) in the details view and run this command in a local terminal:

```sh
opencode plugin add @magpie-community/opencode-workbuddy-auth
```

This adds the third-party WorkBuddy authentication plugin to your global configuration. Use only one method. To install the marketplace itself, see the [installation guide](../../README.en.md#install).

- **安装 (Install):** The marketplace checks `latest` on npm first. Verify the full name, publisher, version, and license before confirming. It runs `opencode plugin add` by package name. Your local CLI and registry determine the installed version. For version pinning, see [OpenCode plugin management](https://opencode.ai/docs/plugins#manage).
- **更新 (Update):** Choose **已安装 → 刷新状态** (Installed → Refresh status) to reload available updates and runtime status. Use **可更新** (Updates available) or **失败** (Failed) to filter. A bulk update includes **all eligible packages**, even those hidden by filters. Review the list before confirming. Updates run one at a time. Pinned versions have no update button.
- **卸载 (Remove):** Open an installed plugin’s details and confirm removal from the global configuration. Manage project configuration and local plugin directories separately.
- **Verify changes:** The marketplace checks the target and refreshes the list and details. If the service still returns old data, it retries the status check without repeating the command or restarting the shared service. Refresh manually if the result remains unconfirmed. New GUI plugins may need enabling in Settings. Remote sessions, unavailable inventory, local directories, and unknown sources are read-only.

## Permissions and data

- `network`: queries `registry.npmjs.org` for the catalog, package versions, repository URLs, and READMEs. Star lookups send project paths to `api.github.com` or `gitlab.com`. Counts are cached in the current window. External links open in your system browser.
- `process`: runs confirmed `plugin add`, `plugin update`, and `plugin remove` commands through the host’s local CLI. Third-party plugins may run code and access local data. Check sources and permissions first.
- Desktop’s Store keeps favorites, notes, the last online search cache, catalog chunks, and installed names. Favorites missing from the catalog are retained. Review the list before removing them.

## Troubleshooting

| Symptom | What to try |
| --- | --- |
| Empty list | Click **重置** and switch to **全部**. Bundled and cached entries remain available offline. |
| npm rate limit or interrupted sync | Stop syncing and try again later. Sync restarts with the first group. |
| Unknown installation status or inactive plugin | Connect to the local service and click **刷新状态**. Open a failed plugin under **失败** to see its error. Check extension settings. |
| Need help | Click **诊断** (Diagnostics) at the bottom to copy the version, catalog, and filter status. The summary excludes search terms and note text. |

For sensitive reports, see [Security](../../SECURITY.en.md).
