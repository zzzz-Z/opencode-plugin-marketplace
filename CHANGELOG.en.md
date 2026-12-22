# Changelog

[简体中文](CHANGELOG.md) · English

## 1.7.0 · 2026-12-22

- Install from a ZIP with a SHA-256 checksum. **Replace the entire folder when upgrading**: the entry point moved to `src/init.ts`. The plugin ID and stored data keys are unchanged.
- Installation, usage, contribution, and security guides are available in English and Simplified Chinese. The interface remains in Simplified Chinese.
- Search package names without separators. Exact names rank first by relevance. Favorites and installed plugins use indexed lookups to avoid repeated scans of large catalogs.
- Keep your query when switching from an empty result to the full catalog. Cards indicate saved notes and show publication dates when sorted by newest.
- Fixed a clipped first row after searching and a keyboard shortcut that could open a previous result while filtering.
