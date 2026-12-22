# OpenCode Desktop 插件市场

简体中文 · [English](README.en.md)

在会话侧栏搜索第三方插件，查看 README 和仓库 Star，收藏常用工具，管理本机安装的版本。内置中文简介和离线目录，输入关键词时只在本机筛选。

**[下载最新版 marketplace.zip](https://github.com/zzzz-Z/opencode-plugin-marketplace/releases/latest/download/marketplace.zip)** · [校验文件](https://github.com/zzzz-Z/opencode-plugin-marketplace/releases/latest/download/marketplace.zip.sha256) · [历史版本](https://github.com/zzzz-Z/opencode-plugin-marketplace/releases) · [使用与排障](docs/how-to/usage.md)

适用于支持 GUI 合约 `1.22` 的 OpenCode Desktop。社区项目，与 OpenCode 官方无隶属关系。安装包可直接使用，无需 Node.js 或构建工具。

## 下载与安装

1. 下载上方的 `marketplace.zip`，解压得到 `marketplace/`。GitHub 自动生成的 `Source code` 是开发源码。
2. 把整个 `marketplace/` 放到 OpenCode 的 `plugins/` 目录。默认路径为 `~/.config/opencode/plugins/`；设置了 `XDG_CONFIG_HOME` 时，使用 `$XDG_CONFIG_HOME/opencode/plugins/`。
3. 在 **设置 → 扩展 → 插件** 找到「插件市场」，查看来源和权限后启用。若列表尚未刷新，点击 **Reload**。
4. 在会话里输入 `/marketplace`，或点击侧栏 **+ → 插件市场**。输入 `gitlabauth`，应能看到 `opencode-gitlab-auth`。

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

**升级或移除**：先停用市场，把旧目录移到 `plugins/` 外。升级时放入新版目录并重新加载；回退时换回旧目录。收藏和备注由 Desktop 的 Store 保存。移除市场不会卸载通过它安装的其他插件。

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
