# Security

[简体中文](SECURITY.md) · English

Download the [latest release](https://github.com/zzzz-Z/opencode-plugin-marketplace/releases/latest) from a trusted source and verify the checksum. This detects file corruption. Third-party plugins still require your own review.

- The marketplace reads npm and public repository metadata over the network. After confirmation, it uses the host CLI to change your global plugin configuration. See [Permissions and data](docs/how-to/usage.en.md#permissions-and-data).
- Different publishers can use the same short package name. Check the scope, spelling, and source before confirming. Installed code may read local files or access the network.
- If you suspect a problem, disable the affected plugin. Save sanitized reproduction steps, your Desktop and marketplace versions, and your operating system. Keep tokens, raw logs, personal paths, notes, and session content private.

Use **Security → Report a vulnerability** if GitHub offers it for this repository. Otherwise, request a private conversation using a contact method on the [maintainer’s profile](https://github.com/zzzz-Z). If none is available, open an issue asking only for a private contact channel. Do not disclose vulnerability details publicly.
