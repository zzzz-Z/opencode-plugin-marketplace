# OpenCode Desktop 插件市场

简体中文 · [English](README.en.md)

在会话侧栏搜索第三方插件，查看 README 和仓库 Star，收藏常用工具，管理本机安装的版本。内置中文简介和离线目录，输入关键词时只在本机筛选。

适用于支持 GUI 合约 `1.22` 的 OpenCode Desktop。社区项目，与 OpenCode 官方无隶属关系。以下安装方式任选一种，避免重复加载。

## 下载与安装

### 命令行安装（推荐）

在运行 Desktop 的电脑上打开终端，使用 OpenCode CLI 从 [npm](https://www.npmjs.com/package/opencode-plugin-marketplace) 安装：

```sh
opencode plugin add opencode-plugin-marketplace
```

也可以直接从 GitHub 安装：

```sh
opencode plugin add github:zzzz-Z/opencode-plugin-marketplace
```

以上命令写入全局配置，默认保留安装时的版本。如需自动跟随 `main` 分支，请改用下方命令。该分支可能包含尚未发布的改动。

```sh
opencode plugin add 'github:zzzz-Z/opencode-plugin-marketplace#main'
```

### 手动安装 ZIP

**[下载 marketplace.zip](https://github.com/zzzz-Z/opencode-plugin-marketplace/releases/latest/download/marketplace.zip)** · [校验文件](https://github.com/zzzz-Z/opencode-plugin-marketplace/releases/latest/download/marketplace.zip.sha256) · [历史版本](https://github.com/zzzz-Z/opencode-plugin-marketplace/releases)

无需 CLI、Node.js 或构建工具。解压后把整个 `marketplace/` 放到 `~/.config/opencode/plugins/`。设置了 `XDG_CONFIG_HOME` 时，使用 `$XDG_CONFIG_HOME/opencode/plugins/`。GitHub 自动生成的 `Source code` 是开发源码。

```text
plugins/
└── marketplace/
    ├── plugin.toml
    ├── LICENSE
    └── src/
        ├── init.ts
        └── …
```

**校验下载**：将 ZIP 和同一版本的 `.sha256` 文件放在一起，在下载目录运行 `shasum -a 256 -c marketplace.zip.sha256`（macOS）或 `sha256sum -c marketplace.zip.sha256`（Linux）。Windows 可用 PowerShell 运行 `Get-FileHash .\marketplace.zip -Algorithm SHA256`，与校验文件的首列比较。

### 启用与验证

1. 在 **设置 → 扩展 → 插件** 找到「插件市场」，查看来源和权限后启用。若列表尚未刷新，点击 **Reload**。
2. 在会话里输入 `/marketplace`，或点击侧栏 **+ → 插件市场**。输入 `gitlabauth`，应能看到 `opencode-gitlab-auth`。

### 升级或移除

- **命令行安装**：运行 `opencode plugin list` 查看已安装项。更新用 `opencode plugin update <原安装目标>`，卸载用 `opencode plugin remove <原安装目标>`。将占位符替换为 `add` 后的完整参数，包含可能的 `github:` 前缀和 `#main` 后缀。
- **ZIP 安装**：先停用市场，把旧目录移到 `plugins/` 外。升级时放入新版目录并重新加载；回退时换回旧目录。改用命令行安装时也请先移走旧目录。

收藏和备注由 Desktop 的 Store 保存。移除市场不会卸载通过它安装的其他插件。

## 使用预览

![桌面端插件市场：搜索、分类、排序和双列插件卡片](docs/assets/marketplace.png)

截图来自离线演示会话。安装、更新、卸载需要可写的本机服务；远程会话可浏览。**「全部」中按回车会将搜索词发送给 npm**，请勿输入私密信息后按回车。安装第三方插件前请核对完整包名、发布者和权限。

| 文档 | 职责 |
| --- | --- |
| [使用与排障](docs/how-to/usage.md) | 搜索、快捷键、目录同步、插件管理、权限与数据 |
| [更新记录](CHANGELOG.md) | 版本变化与升级注意事项 |
| [参与开发](CONTRIBUTING.md) | 源码结构、测试、打包和发布 |
| [安全说明](SECURITY.md) | 信任边界与私下报告方式 |

项目代码采用 [MIT 许可证](LICENSE)。目录中的包名、简介和下载量来自 npm 公开元数据；第三方插件各自遵循其许可证。
