import type { SyncQuery } from "./types"

export const PLUGIN_VERSION = "1.7.0"

// ===== 全量目录缓存与同步 =====
// 宿主只暴露键值 Store（SQLite state 表），没有原生 SQL 接口；全量目录按块拆到多个 Store 值里，
// 每块 ~100 条（约 40-60KB），全部在插件 setup 前从 SQLite 载入内存，同步时逐块写回。
export const CATALOG_SCHEMA = 2
export const CATALOG_CHUNK_SIZE = 100
export const CATALOG_FRESH_MS = 24 * 60 * 60 * 1000
export const SYNC_PAGE_SIZE = 250
export const SYNC_DELAY_SECONDS = 1.6 // npm 搜索接口约 7 次请求就会 429，页间节流
export const SYNC_RETRY_SECONDS = [4, 8, 16, 30, 45]

export const SYNC_QUERIES: SyncQuery[] = [
  { id: "plugin-keyword", label: "插件", text: "keywords:opencode-plugin", maxPages: 30 },
  { id: "opencode-v2", label: "V2", text: "keywords:opencode-v2", maxPages: 2 },
  // keywords:opencode 共 1.2 万条、大部分与插件无关；实测前 ~21 页已覆盖全部相关包，限制 25 页减少被限流概率
  { id: "opencode-keyword", label: "生态", text: "keywords:opencode", maxPages: 25 },
]
