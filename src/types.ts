export type MarketItem = {
  name: string
  version: string
  description: string
  weeklyDownloads: number
  updated: string
  keywords: string[]
  url: string
  publisher: string
  // 详情里补充源码仓库、主页与许可证
  repository?: string
  homepage?: string
  license?: string
}

type PluginFeatures = {
  server: boolean
  tui: boolean
  rpc: boolean
  gui: boolean
}

export type InstalledInfo = {
  version: string
  source: string
  target: string
  outdated: boolean
  updating?: boolean
  state: string
  error: string
  features?: PluginFeatures
}

export type SearchCache = {
  query: string
  items: MarketItem[]
  total: number
  at: number
}

// 本地全量目录的元信息（存宿主 SQLite 的 state 表）
export type CatalogMeta = {
  version: number
  syncedAt: number
  chunkCount: number
  count: number
  complete: boolean
}

export type SyncQuery = {
  id: string
  label: string
  text: string
  maxPages: number
}

type Sort = "relevance" | "downloads" | "updated"
type Tab = "all" | "installed" | "favorites"
type Source = "cache" | "online" | "seed" | "full"

export type State = {
  query: string
  catalog: MarketItem[]   // 本地全量目录（种子 + 缓存 + 远程结果合并去重，按周下载量降序）
  displayed: MarketItem[] // 当前 tab + query + 分类 + 排序后的最终列表（异步分块算好，render 直接读）
  total: number
  error: string
  operation: string
  inventory: "loading" | "ready" | "unavailable" | "remote"
  health: "all" | "updates" | "failed"
  installed: Set<string>
  installedInfo: Record<string, InstalledInfo>
  tab: Tab
  sort: Sort
  view: "list" | "detail"
  detail: MarketItem | null
  source: Source
  cachedAt: number
  refreshing: boolean
  syncing: boolean
  syncDone: number
  syncTotal: number
  syncMessage: string
  activeIndex: number
  readme: string | null
  readmeLoading: boolean
  readmeError: string
  favorites: Set<string>
  staleFavorites: string[]  // 收藏里已不在当前目录中的包名（可一键清理）
  notes: Record<string, string>
  category: string          // "" = 全部分类
}
