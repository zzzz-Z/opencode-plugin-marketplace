# 参与开发

简体中文 · [English](CONTRIBUTING.en.md)

建议在 Desktop 插件目录外克隆仓库，避免开发依赖被宿主扫描。只想使用插件时请看[安装说明](README.md)。

## 本地检查

使用 Node.js 24 LTS、npm 和 Python 3.9+（打包只用标准库）。

```sh
git clone https://github.com/zzzz-Z/opencode-plugin-marketplace.git
cd opencode-plugin-marketplace
npm ci --ignore-scripts
npm run check
```

`npm run check` 依次检查类型、运行 Node 测试。测试直接载入入口并模拟宿主服务，不安装真实插件。请为修复添加可重复的回归测试。提交问题时请描述系统、版本、复现步骤和预期结果，并先[移除敏感信息](SECURITY.md)。

## 代码结构

| 路径 | 职责 |
| --- | --- |
| `plugin.toml`、`src/init.ts` | Desktop 入口、窗口生命周期、宿主服务、异步操作和面板交互 |
| `src/catalog.ts` | 中文摘要、搜索匹配、排序和分类 |
| `src/registry.ts` | npm 解析、缓存校验、CLI 包名和外部链接检查 |
| `src/presentation.ts` | 卡片样式、数字与日期格式、响应式布局 |
| `src/constants.ts`、`src/types.ts` | 版本及同步参数、目录和窗口状态类型 |
| `src/data/` | npm 目录快照和中文简介，更新时注明数据来源及日期 |
| `tests/`、`scripts/` | 宿主模拟测试、安装包生成 |

Desktop 直接加载 TypeScript。保持运行时代码仅依赖宿主模块与相对导入；大量目录计算分块执行。新增运行时文件时同步更新 `package.json` 的 `files`。变更安装逻辑须保持用户确认、目标校验和切换服务时的保护。

## 打包与发布

中文文档与同目录的 `.en.md` 英文文档成对维护。改动界面文案、快捷键或权限时请同步更新两份说明，英文版保留对应的中文控件名称。

1. 同步 `package.json`、`plugin.toml`、`src/constants.ts` 的版本，更新锁文件和[更新记录](CHANGELOG.md)。
2. 运行 `npm run package`，检查 `dist/marketplace.zip` 和 `dist/marketplace.zip.sha256`。再运行 `npm pack --dry-run --ignore-scripts` 检查 npm 文件清单。
3. 解压 ZIP，用独立的 HOME 和 XDG 目录，按 [Desktop GUI 调试说明](https://opencode.ai/docs/build/plugins/gui#run-and-reload) 加载解压后的 `marketplace/`。验证宽窄布局、搜索、收藏、详情返回和只读限制，避免使用个人配置做安装测试。
4. 检查 CI 和变更范围，在已验证的提交上创建 `v<版本>` 标签和 GitHub Release，上传上述两个文件。公开下载后重新校验。出现回归时标注受影响版本，切回上一个已验证版本，并发布修复版本。

工作流仅做检查，不自动发布。请勿提交 `node_modules/`、`dist/`、调试目录或真实用户数据。
