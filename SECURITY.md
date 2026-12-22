# 安全说明

简体中文 · [English](SECURITY.en.md)

请使用[最新发布版](https://github.com/zzzz-Z/opencode-plugin-marketplace/releases/latest)，从可信来源下载并核对校验值。校验值可以发现文件损坏，不能证明第三方插件安全。

- 市场通过网络读取 npm 和公开仓库元数据，并在确认后使用宿主 CLI 修改本机全局插件配置。详见[权限和数据](docs/how-to/usage.md#权限和数据)。
- 同名包可能来自不同发布者。确认前核对作用域、包名和来源，特别留意相似拼写。安装的代码可能读取本机文件或访问网络。
- 发现异常时先停用相关插件，保留脱敏后的复现步骤、Desktop 版本、市场版本和操作系统信息。不要公开粘贴令牌、日志原文、个人路径、备注或会话内容。

如果仓库的 **Security** 页面提供 **Report a vulnerability**，请使用该私密渠道。否则请先通过[维护者资料页](https://github.com/zzzz-Z)列出的联系方式请求私下沟通；没有公开联系渠道时，可在 Issue 中仅请求联系方式，勿披露漏洞细节。
