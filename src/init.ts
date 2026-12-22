import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import type { MarketItem, InstalledInfo, State, SearchCache, CatalogMeta } from "./types"
import { SEED_ITEMS } from "./data/seed"
import { descriptionZh } from "./data/descriptions"
import { cleanText, isOfficialPackage, isPackageName, isRelease, packageNameFromTarget, parseSearchObjects, starProject, validCached, webUrl } from "./registry"
import { PLUGIN_VERSION, CATALOG_SCHEMA, CATALOG_CHUNK_SIZE, CATALOG_FRESH_MS, SYNC_PAGE_SIZE, SYNC_DELAY_SECONDS, SYNC_RETRY_SECONDS, SYNC_QUERIES } from "./constants"
import { itemZh, itemUpdatedMs, itemSearchText, publisherText, emptyItem, prepareQuery, itemMatchesTokens, relevanceScore, byDownloads, CATEGORIES, CATEGORY_OPTIONS, categoryOf } from "./catalog"
import { TITLE, MUTED, DESC, DESC_ZH, DESC_FULL, HEADER, CARD, formatNumber, formatDate, formatTime, avatarColor, initial, layoutMode } from "./presentation"

export default plugin.defineWindow((ctx) => {
  const Layout = ctx.GetService("Layout")
  const Http = ctx.GetService("Http")
  const Process = ctx.GetService("Process")
  const Plugins = ctx.GetService("Plugins")
  const Server = ctx.GetService("Server")
  const Servers = ctx.GetService("Servers")
  const Toast = ctx.GetService("Toast")
  const System = ctx.GetService("System")
  const App = ctx.GetService("App")
  const Store = ctx.GetService("Store")
  const Dialog = ctx.GetService("Dialog")

  const searchCache = Store.Value<SearchCache>("search-cache", {
    query: "",
    items: [],
    total: 0,
    at: 0,
  })
  const installedCache = Store.Value<string[]>("installed-cache", [])
  const favoritesStore = Store.Value<string[]>("favorites", [])
  const notesStore = Store.Value<Record<string, string>>("notes", {})
  const catalogMetaStore = Store.Value<CatalogMeta>("catalog-meta", {
    version: CATALOG_SCHEMA,
    syncedAt: 0,
    chunkCount: 0,
    count: 0,
    complete: false,
  })

  // 全量目录分块存到 catalog-0、catalog-1…（动态名，宿主允许未声明）
  const chunkStores = new Map<number, StoreValue<MarketItem[]>>()
  function chunkStore(index: number): StoreValue<MarketItem[]> {
    let s = chunkStores.get(index)
    if (!s) {
      s = Store.Value<MarketItem[]>(`catalog-${index}`, [])
      chunkStores.set(index, s)
    }
    return s
  }

  // 逐帧写回分块：每 2 块让出一次事件循环，避免在 PsychoScript 引擎里一次性序列化 2MB JSON 卡住 >250ms
  async function persistCatalog(items: MarketItem[], meta: { syncedAt: number; complete: boolean }) {
    const oldChunkCount = catalogMetaStore.Get().chunkCount || 0
    const chunks: MarketItem[][] = []
    for (let i = 0; i < items.length; i += CATALOG_CHUNK_SIZE) {
      chunks.push(items.slice(i, i + CATALOG_CHUNK_SIZE))
    }
    const totalChunks = Math.max(oldChunkCount, chunks.length)
    for (let i = 0; i < totalChunks; i++) {
      chunkStore(i).Set(chunks[i] ?? [])
      if (i % 2 === 1) await task.wait(0)
    }
    catalogMetaStore.Set({
      version: CATALOG_SCHEMA,
      syncedAt: meta.syncedAt,
      chunkCount: chunks.length,
      count: items.length,
      complete: meta.complete,
    })
  }

  const changed = ctx.CreateSignal()
  const editor = ctx.CreateEditor()

  const cached = searchCache.Get()
  const cachedInstalled = installedCache.Get()
  // 搜索框初始为空：显示全部本地目录
  editor.SetText("")
  // setup 只合并种子 + 最近一次远程搜索缓存（≤100 条），保证同步代码 < 50ms；
  // SQLite 里的数千条全量分块放到 task 里逐帧读取，读完再替换目录。
  const cachedItems = (Array.isArray(cached?.items) ? cached.items : []).filter(validCached)
  const seedItems = SEED_ITEMS.filter(validCached)
  let catalogMap = new Map<string, MarketItem>()
  for (const it of seedItems) catalogMap.set(it.name, it)
  for (const it of cachedItems) catalogMap.set(it.name, it)
  const catalog = Array.from(catalogMap.values()).sort(byDownloads)

  let state: State = {
    query: "",
    catalog,
    displayed: catalog,
    total: catalog.length,
    error: "",
    operation: "",
    inventory: "loading",
    health: "all",
    installed: new Set<string>(Array.isArray(cachedInstalled) ? cachedInstalled : []),
    installedInfo: {},
    tab: "all",
    sort: "relevance",
    view: "list",
    detail: null,
    source: cachedItems.length ? "cache" : "seed",
    cachedAt: cachedItems.length ? cached.at : 0,
    refreshing: false,
    syncing: false,
    syncDone: 0,
    syncTotal: 0,
    syncMessage: "",
    activeIndex: 0,
    readme: null,
    readmeLoading: false,
    readmeError: "",
    favorites: new Set<string>(favoritesStore.Get()),
    staleFavorites: [],
    notes: notesStore.Get() ?? {},
    category: "",
  }
  let searchAttempt = 0
  let inventorySeq = 0
  let readmeSeq = 0
  let syncRunning = false
  let syncCancelled = false
  let syncTask: TaskHandle | null = null
  let disposed = false
  // 启动读取 SQLite 分块目录的完成信号：手动「同步全部」在读完前点击时必须先等它结束，避免两边互相覆盖 catalog
  let loadDone = false
  let loadWaiters: Array<() => void> = []
  function markLoadDone() {
    if (loadDone) return
    loadDone = true
    const waiters = loadWaiters
    loadWaiters = []
    for (const w of waiters) w()
  }
  function waitForLoad(): Promise<void> {
    if (loadDone) return Promise.resolve()
    return new Promise<void>((resolve) => loadWaiters.push(resolve))
  }

  function fire() {
    if (!disposed) changed.Fire()
  }

  ctx.Disposing.Connect(() => {
    disposed = true
    searchAttempt++
    inventorySeq++
    readmeSeq++
    viewSeq++
    warmSeq++
    syncCancelled = true
    markLoadDone()
    if (syncTask) task.cancel(syncTask)
  })

  // 用新目录替换 catalog；展示列表交给异步分块 recompute，不在同一次同步调用里扫描数千条
  function applyCatalog(map: Map<string, MarketItem>) {
    const catalog = Array.from(map.values()).sort(byDownloads)
    catalogMap = map
    state = { ...state, catalog }
    scheduleRecompute(0)
    scheduleWarm()
  }

  function mergeCatalog(incoming: MarketItem[]) {
    const map = new Map(catalogMap)
    for (const it of incoming) {
      if (it?.name && !isOfficialPackage(it.name, it.description || "")) map.set(it.name, it)
    }
    applyCatalog(map)
  }

  // ===== 分块异步重建展示列表 / 预热元数据缓存 =====
  // PsychoScript 引擎比 V8 慢很多，单次同步执行超过 250ms 宿主会报
  // "Stopped drawing: The program ran longer than 250ms without awaiting."。
  // 所有 O(目录条数) 的扫描/排序都拆成小块，块间 await task.wait(0) 让出帧。
  const VIEW_CHUNK = 300
  const WARM_CHUNK = 120
  let viewSeq = 0
  let displayedSeq = 0
  let displayedFilters = ""
  let listKey = 0
  let viewHandle: TaskHandle | null = null
  let warmSeq = 0

  function scheduleRecompute(delaySeconds = 0) {
    const seq = ++viewSeq
    if (viewHandle) {
      task.cancel(viewHandle)
      viewHandle = null
    }
    const run = () => {
      viewHandle = null
      task.spawn(() => recomputeView(seq))
    }
    if (delaySeconds > 0) viewHandle = task.delay(delaySeconds, run)
    else viewHandle = task.defer(run)
  }

  async function recomputeView(seq: number) {
    const query = prepareQuery(state.query)
    const tab = state.tab
    const category = state.category
    const sort = state.sort
    const notes = state.notes
    const staleFavorites: string[] = []
    let items = state.catalog

    // 先限定搜索范围。已安装和收藏只按包名查索引，未收录的本地条目也能搜到。
    if (tab !== "all") {
      const wanted = Array.from(tab === "installed" ? state.installed : state.favorites)
      const missing: string[] = []
      items = []
      for (let i = 0; i < wanted.length; i += VIEW_CHUNK) {
        const end = Math.min(wanted.length, i + VIEW_CHUNK)
        for (let j = i; j < end; j++) {
          const name = wanted[j]
          const item = catalogMap.get(name)
          if (item) items.push(item)
          else missing.push(name)
        }
        if (end < wanted.length) await task.wait(0)
        if (seq !== viewSeq) return
      }
      items.sort(byDownloads)
      missing.sort()
      for (const name of missing) {
        items.push(emptyItem(name))
        if (tab === "favorites" && !state.installed.has(name)) staleFavorites.push(name)
      }
    }

    // 一次分块扫描完成关键词、分类和安装状态筛选。
    const health = tab === "installed" ? state.health : "all"
    let total = items.length
    if (query.tokens.length || category || health !== "all") {
      total = 0
      const filtered: MarketItem[] = []
      for (let i = 0; i < items.length; i += VIEW_CHUNK) {
        const end = Math.min(items.length, i + VIEW_CHUNK)
        for (let j = i; j < end; j++) {
          const it = items[j]
          if (query.tokens.length && !itemMatchesTokens(it, query, notes[it.name])) continue
          total++
          if (category && categoryOf(it) !== category) continue
          if (health === "failed" && state.installedInfo[it.name]?.state !== "failed") continue
          if (health === "updates" && !canUpdate(it.name)) continue
          filtered.push(it)
        }
        if (items.length >= VIEW_CHUNK) await task.wait(0)
        if (seq !== viewSeq) return
      }
      items = filtered
    }

    // 排序
    let sorted: MarketItem[]
    if (sort === "updated") {
      // 分块取时间戳（缓存），再只做数值排序；不调用 localeCompare
      const keyed: Array<{ it: MarketItem; t: number }> = []
      for (let i = 0; i < items.length; i += VIEW_CHUNK) {
        const end = Math.min(items.length, i + VIEW_CHUNK)
        for (let j = i; j < end; j++) keyed.push({ it: items[j], t: itemUpdatedMs(items[j]) })
        if (end < items.length) await task.wait(0)
        if (seq !== viewSeq) return
      }
      keyed.sort((a, b) => b.t - a.t || b.it.weeklyDownloads - a.it.weeklyDownloads)
      sorted = keyed.map((k) => k.it)
    } else if (sort === "relevance" && query.tokens.length) {
      // 先分块算分，再只做数值比较排序
      const scored: Array<{ it: MarketItem; score: number }> = []
      for (let i = 0; i < items.length; i += VIEW_CHUNK) {
        const end = Math.min(items.length, i + VIEW_CHUNK)
        for (let j = i; j < end; j++) {
          const it = items[j]
          scored.push({ it, score: relevanceScore(it, query, notes[it.name]) })
        }
        if (end < items.length) await task.wait(0)
        if (seq !== viewSeq) return
      }
      scored.sort((a, b) => b.score - a.score || b.it.weeklyDownloads - a.it.weeklyDownloads)
      sorted = scored.map((s) => s.it)
    } else {
      // catalog 本身按周下载量降序；过滤只删元素不改变相对顺序，所以「相关（无搜索词）/热门」无需再排
      sorted = items
    }

    if (seq !== viewSeq) return
    displayedSeq = seq
    // 宿主仅在 scrollToIndex 变化时滚动。筛选后即使仍选第 0 行，也要清除旧滚动位置。
    // 收藏、安装状态刷新等不改变筛选的操作复用原列表；节点 key 不包含搜索词。
    const filters = `${tab}:${category}:${health}:${sort}:${state.query}`
    if (filters !== displayedFilters) {
      displayedFilters = filters
      listKey++
    }
    const nextIndex = Math.max(0, Math.min(state.activeIndex, Math.max(0, sorted.length - 1)))
    state = {
      ...state,
      displayed: sorted,
      total,
      staleFavorites,
      activeIndex: nextIndex,
    }
    fire()
  }

  // 后台逐帧预热中文简介 / 搜索文本缓存，避免用户第一次输入时在单帧里集中跑数千次正则
  function scheduleWarm() {
    const seq = ++warmSeq
    task.spawn(async () => {
      const list = state.catalog
      for (let i = 0; i < list.length; i += WARM_CHUNK) {
        const end = Math.min(list.length, i + WARM_CHUNK)
        for (let j = i; j < end; j++) itemSearchText(list[j])
        await task.wait(0)
        if (seq !== warmSeq) return
      }
    })
  }

  // 启动时逐帧读取 SQLite 里的全量分块目录，读完再替换 catalog（避免 setup 里一次性读 42 块）
  async function loadStoredCatalog() {
    try {
      const meta = catalogMetaStore.Get()
      if (meta.version !== CATALOG_SCHEMA || (meta.chunkCount || 0) <= 0) return
      const map = new Map(catalogMap)
      let loaded = 0
      for (let i = 0; i < meta.chunkCount; i++) {
        const chunk = chunkStore(i).Get()
        if (Array.isArray(chunk)) {
          for (const it of chunk) {
            if (validCached(it)) {
              map.set(it.name, it)
              loaded++
            }
          }
        }
        await task.wait(0)
        if (disposed) return
      }
      if (loaded === 0) return
      if (cached.at > meta.syncedAt) for (const it of cachedItems) map.set(it.name, it)
      applyCatalog(map)
      state = {
        ...state,
        source: "full",
        cachedAt: meta.complete ? meta.syncedAt : 0,
      }
      fire()
    } catch {
      Toast.Error("本地目录读取失败", "已保留内置清单，可重新同步目录")
    } finally {
      markLoadDone()
    }
  }

  async function fetchSyncPage(query: string, from: number, attempt = 0): Promise<any | null> {
    if (syncCancelled) return null
    const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(query)}&size=${SYNC_PAGE_SIZE}&from=${from}`
    let retryable = false
    try {
      const res = await Http.FetchAsync({ url, headers: { accept: "application/json" }, timeout: 30 })
      if (syncCancelled) return null
      if (res.ok) {
        const json = res.json
        if (json && Array.isArray(json.objects)) return json
        retryable = true // 200 但返回体不是搜索结构（如网关挑战页）
      } else if (res.status === 429 || res.status === 403 || res.status >= 500) {
        retryable = true
      } else {
        return null
      }
    } catch {
      retryable = true
    }
    if (retryable && attempt < SYNC_RETRY_SECONDS.length) {
      const wait = SYNC_RETRY_SECONDS[attempt]
      state = { ...state, syncMessage: `npm 限流或网络波动，${wait}s 后重试…` }
      fire()
      for (let i = 0; i < wait && !syncCancelled; i++) await task.wait(1)
      return fetchSyncPage(query, from, attempt + 1)
    }
    return null
  }

  // 全量同步：遍历 SYNC_QUERIES 的所有分页，逐页并入目录并写回 SQLite 分块 Store
  async function syncCatalog() {
    if (syncRunning) return
    // 启动分块目录还没读完时先等它结束，避免旧的 SQLite 快照覆盖刚同步的新目录
    if (!loadDone) await waitForLoad()
    if (syncRunning || disposed) return
    syncRunning = true
    syncCancelled = false
    let complete = true
    state = { ...state, syncing: true, syncDone: 0, syncTotal: 0, syncMessage: "正在读取 npm 插件目录…" }
    fire()
    try {
      for (const q of SYNC_QUERIES) {
        if (syncCancelled) { complete = false; break }
        let from = 0
        let total = 0
        let page = 0
        let fetched = 0
        // 一个查询的所有分页先攒在内存里，查询结束（或中断）时只合并排序一次，避免每页都对 5000 条排序
        const pending: MarketItem[] = []
        for (;;) {
          if (page > 0) await task.wait(SYNC_DELAY_SECONDS)
          if (syncCancelled) { complete = false; break }
          const data = await fetchSyncPage(q.text, from, 0)
          if (syncCancelled || !data || !Array.isArray(data.objects)) { complete = false; break }
          const objects: any[] = data.objects
          if (page === 0) {
            total = typeof data.total === "number" ? data.total : objects.length
            state = { ...state, syncDone: 0, syncTotal: Math.min(total, q.maxPages * SYNC_PAGE_SIZE) }
          }
          const parsed = parseSearchObjects(objects)
          for (const it of parsed) pending.push(it)
          from += objects.length
          fetched += objects.length
          page++
          state = {
            ...state,
            syncDone: Math.min(state.syncTotal, state.syncDone + objects.length),
            syncMessage: `${SYNC_QUERIES.indexOf(q) + 1}/3 · ${q.label} · ${fetched}/${state.syncTotal}`,
          }
          fire()
          if (objects.length < SYNC_PAGE_SIZE || from >= total || page >= q.maxPages) break
        }
        // 合并本组分页（即使中途失败也保留已获取部分）并落盘，进程中断也不丢已完成部分
        if (pending.length > 0) mergeCatalog(pending)
        if (pending.length && (!complete || q !== SYNC_QUERIES[SYNC_QUERIES.length - 1])) {
          await persistCatalog(state.catalog, { syncedAt: 0, complete: false })
          state = { ...state, source: "full", cachedAt: 0 }
        }
        if (!complete) break
      }
      if (complete && !syncCancelled) {
        const at = Date.now()
        await persistCatalog(state.catalog, { syncedAt: at, complete: true })
        state = {
          ...state,
          syncing: false,
          syncDone: state.syncTotal,
          syncTotal: state.syncTotal,
          syncMessage: "",
          source: "full",
          cachedAt: at,
        }
        fire()
        Toast.Success("目录已缓存", `${state.catalog.length} 个插件已保存到本地，离线也能搜索`)
      } else {
        state = { ...state, syncing: false, syncMessage: "" }
        fire()
        if (!syncCancelled) {
          Toast.Error("目录同步未完成", "已保留当前目录，请稍后重试")
        }
      }
    } catch {
      state = { ...state, syncing: false, syncMessage: "" }
      Toast.Error("同步失败", "请检查网络和本地存储后重试")
      fire()
    } finally {
      syncRunning = false
      syncTask = null
      if (syncCancelled) {
        state = { ...state, syncing: false, syncMessage: "" }
        fire()
      }
    }
  }

  function isBusy(): boolean {
    return !!state.operation
  }

  function focusSearch() {
    task.delay(0, () => editor.Focus())
  }

  function toggleFavorite(name: string) {
    const fav = new Set(favoritesStore.Get())
    if (fav.has(name)) fav.delete(name)
    else fav.add(name)
    favoritesStore.Set(Array.from(fav))
    state = { ...state, favorites: fav }
    if (state.tab === "favorites") scheduleRecompute()
    fire()
  }

  // 清理收藏里已不在当前目录中的包（借鉴 DSH 市场收藏页的“已不在目录中”一键清理）
  async function clearStaleFavorites() {
    if (state.staleFavorites.length === 0) return
    const selected = state.staleFavorites.slice()
    const ok = await Dialog.ConfirmAsync({
      title: `移除 ${selected.length} 个收藏？`,
      body: `目录可能收录不全，以下包仍可能存在。此操作只移除收藏。\n\n${selected.join("\n")}`,
      confirmLabel: "移除收藏", cancelLabel: "取消", destructive: true,
    })
    if (!ok || disposed || !loadDone || state.syncing || state.inventory !== "ready") return
    // 确认期间目录可能已更新，按最新索引复核。
    const stale = new Set<string>()
    selected.forEach((name) => {
      if (!catalogMap.has(name) && !state.installed.has(name)) stale.add(name)
    })
    if (stale.size === 0) {
      state = { ...state, staleFavorites: [] }
      scheduleRecompute(0)
      fire()
      return
    }
    const fav = new Set<string>()
    favoritesStore.Get().forEach((name) => {
      if (!stale.has(name)) fav.add(name)
    })
    favoritesStore.Set(Array.from(fav))
    state = { ...state, favorites: fav, staleFavorites: [] }
    scheduleRecompute(0)
    fire()
    Toast.Success("已移除收藏", `移除了 ${stale.size} 个不在当前目录中的收藏`)
  }

  // 诊断信息（借鉴 DSH 市场的诊断/导出日志）：汇总目录、缓存、筛选与安装状态并复制到剪贴板
  function openDiagnostics() {
    const meta = catalogMetaStore.Get()
    // 失效收藏数按当前目录实时核对（staleFavorites 只在收藏 Tab 重算）
    let staleCount = 0
    state.favorites.forEach((name) => {
      if (!catalogMap.has(name) && !state.installed.has(name)) staleCount++
    })
    const lines = [
      `OpenCode 插件市场 ${PLUGIN_VERSION} 诊断信息`,
      `数据来源: ${state.source} · 同步时间: ${state.cachedAt ? new Date(state.cachedAt).toISOString() : "无"}`,
      `SQLite 全量缓存: ${meta.count} 个 / ${meta.chunkCount} 块 · ${meta.complete ? "完整" : "未完成"} · 结构版本 ${meta.version}`,
      `当前目录: ${state.catalog.length} 个 · 当前显示: ${state.displayed.length} 个 · 当前标签搜索匹配: ${state.total} 个`,
      `已安装: ${state.installed.size} 个 · 收藏: ${state.favorites.size} 个（未收录 ${staleCount}）· 备注: ${Object.keys(state.notes).length} 条`,
      `筛选: 标签=${state.tab} · 分类=${state.category || "全部"} · 排序=${state.sort} · 安装状态=${state.inventory}`,
      `同步中: ${state.syncing ? "是" : "否"} · 联网刷新中: ${state.refreshing ? "是" : "否"}`,
    ]
    const text = lines.join("\n")
    System.CopyText(text)
    try {
      void Dialog.AlertAsync({ title: "诊断信息（已复制到剪贴板）", body: text, okLabel: "好的" }).catch(() => {})
    } catch {
      // 诊断文本已复制；弹窗不可用时静默降级
    }
  }

  async function editNote(name: string) {
    const existing = state.notes[name] || ""
    const note = await Dialog.PromptAsync({
      title: "插件备注",
      body: `给 ${name} 写一行备注（留空删除）：`,
      initial: existing,
      placeholder: "例如：项目必需，用于…",
      confirmLabel: "保存",
      cancelLabel: "取消",
    })
    if (note === null || note === undefined) return
    const notes = { ...notesStore.Get() }
    if (note.trim()) notes[name] = cleanText(note, 150)
    else delete notes[name]
    notesStore.Set(notes)
    state = { ...state, notes }
    scheduleRecompute()
    fire()
  }

  // 展示列表由 recomputeView 分块算好放在 state.displayed；render 与键盘导航只读它，不在渲染帧里扫描目录
  function visibleItems(): MarketItem[] {
    return state.displayed
  }

  // 本地实时过滤：按名称 / 描述 / 中文 / 关键词 / 发布者匹配，不联网。
  // 只更新搜索词并安排异步分块重建，不在按键回调里同步 filter 数千条。
  function filterCatalog(q: string) {
    if (state.query !== q) {
      searchAttempt++
      state = { ...state, refreshing: false, error: "" }
    }
    state = { ...state, query: q, activeIndex: 0 }
    scheduleRecompute(0)
  }

  // 搜索框输入：实时过滤本地缓存（catalog），不再自动联网
  editor.Changed.Connect(() => {
    filterCatalog(editor.Text())
  })

  // 键盘导航：搜索框内 ↑/↓ 移动高亮项，Mod+Enter 打开详情；Esc 由详情页根节点处理
  editor.KeyPressed.Connect((key: string) => {
    if (state.view === "detail") return
    // 分块筛选完成前仍可能显示上一组结果，避免快捷键打开旧条目。
    if (key !== "Escape" && displayedSeq !== viewSeq) return
    if (key === "Mod+Enter" || key === "mod+Enter") {
      const target = visibleItems()[state.activeIndex]
      if (target) openDetail(target, state.activeIndex)
      return
    }
    if (key === "Escape") {
      // 列表内 Esc：依次退出搜索词 → 分类 → 非「全部」标签
      if (state.query.trim()) {
        editor.SetText("")
        filterCatalog("")
      } else if (state.category) {
        state = { ...state, category: "", activeIndex: 0 }
        scheduleRecompute(0)
        fire()
      } else if (state.tab === "installed" && state.health !== "all") {
        state = { ...state, health: "all", activeIndex: 0 }
        scheduleRecompute()
        fire()
      } else if (state.tab !== "all") {
        state = { ...state, tab: "all", activeIndex: 0 }
        scheduleRecompute(0)
        fire()
      }
      return
    }
    if (key !== "ArrowDown" && key !== "ArrowUp") return
    const displayed = visibleItems()
    if (displayed.length === 0) return
    const delta = key === "ArrowDown" ? 1 : -1
    const next = Math.max(0, Math.min(displayed.length - 1, state.activeIndex + delta))
    state = { ...state, activeIndex: next }
    fire()
  })

  // Desktop 1.22 对数组和对象的 Changed 回调可能传 null，以 Store 中的新值为准。
  favoritesStore.Changed.Connect(() => {
    state = { ...state, favorites: new Set(favoritesStore.Get()) }
    if (state.tab === "favorites") scheduleRecompute()
    fire()
  })
  notesStore.Changed.Connect(() => {
    state = { ...state, notes: notesStore.Get() ?? {} }
    scheduleRecompute()
    fire()
  })

  let inventoryServer = Servers.Current()
  let applyingChanges = false
  // CLI 返回时，服务可能仍在加载新的配置，非空列表也可能是旧快照。
  async function refreshInstalled(matches?: (infos: Record<string, InstalledInfo>) => boolean) {
    const seq = ++inventorySeq
    const previous = inventoryServer
    inventoryServer = Servers.Current()
    const local = Server.IsLocal()
    if (previous !== inventoryServer) {
      readmeSeq++
      state = { ...state, view: "list", detail: null, readme: null, readmeLoading: false, installed: new Set() }
    }
    if (!matches) state = { ...state, inventory: local ? "loading" : "remote", installedInfo: {} }
    if (!local) state = { ...state, installed: new Set(), health: "all" }
    scheduleRecompute()
    fire()
    if (!local) return
    const current = () => seq === inventorySeq && !disposed && Server.IsLocal() && Servers.Current() === inventoryServer
    const delays = matches ? [0, 0.4, 0.8, 1.5, 2, 3, 4, 5] : [0, 0.6, 1.5, 3]
    let snapshot: Record<string, InstalledInfo> | undefined
    for (const delay of delays) {
      if (delay) await task.wait(delay)
      if (!current()) return
      const list = await Plugins.ListAsync().catch(() => [])
      if (!current()) return
      // 服务不可用时也会返回 []，不能把它当成已经卸载的证据。
      if (!list?.length) {
        snapshot = undefined
        continue
      }
      const infos: Record<string, InstalledInfo> = {}
      for (const p of list) {
        if (p.source === "builtin") continue
        const target = p.source === "package" ? p.target || "" : ""
        const name = packageNameFromTarget(target) || p.id
        if (!name || name in Object.prototype || isOfficialPackage(name, "")) continue
        // 同名的多个来源不能安全地映射到单个 CLI 目标。
        const duplicate = !!infos[name]
        infos[name] = {
          version: p.version || "", source: duplicate ? "multiple" : p.source,
          target: duplicate ? "" : target, outdated: p.outdated, updating: p.updating,
          state: p.state, error: p.error || "", features: p.features,
        }
      }
      snapshot = infos
      if (!matches || matches(infos)) break
    }
    if (snapshot) {
      const names = Object.keys(snapshot)
      installedCache.Set(names)
      state = { ...state, installed: new Set(names), installedInfo: snapshot, inventory: "ready" }
    } else {
      state = { ...state, installedInfo: {}, inventory: "unavailable", health: "all" }
    }
    scheduleRecompute()
    fire()
    return snapshot
  }

  Servers.Changed.Connect(() => {
    if (Servers.Current() !== inventoryServer) void refreshInstalled()
  })
  Server.Connected.Connect(() => {
    // 同一服务重连时由本次操作负责复核；不要用一次普通刷新打断它。
    if (!applyingChanges || !Server.IsLocal() || Servers.Current() !== inventoryServer) void refreshInstalled()
  })

  function manageable(name: string): boolean {
    const info = state.installedInfo[name]
    return state.inventory === "ready" && info?.source === "package" && !info.updating &&
      !!info.target && packageNameFromTarget(info.target) === name
  }

  function canUpdate(name: string): boolean {
    return manageable(name) && state.installedInfo[name].outdated &&
      !isRelease(state.installedInfo[name].target.slice(name.length + 1))
  }

  async function doSearch(q?: string) {
    // 搜索按钮走远程：q 为空时用 opencode 作为默认远程词；结果并入本地 catalog
    const raw = (q ?? editor.Text()).trim()
    if (raw.length > 214) {
      Toast.Info("搜索词过长", "请缩短到 214 个字符以内再联网搜索")
      return
    }
    const query = raw || "opencode"
    const attempt = ++searchAttempt

    state = { ...state, refreshing: true, error: "" }
    fire()

    try {
      const text = /opencode/i.test(query) ? query : `opencode ${query}`
      const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(text)}&size=100`
      await waitForLoad()
      if (attempt !== searchAttempt) return
      const res = await Http.FetchAsync({
        url,
        headers: { accept: "application/json" },
        timeout: 20,
      })
      if (attempt !== searchAttempt) return

      if (!res.ok) throw new Error(res.status === 429 ? "npm 限流，请稍后重试" : "无法连接 npm，已保留本地结果")
      if (!Array.isArray(res.json?.objects)) throw new Error("npm 响应异常，已保留本地结果")
      const fresh = parseSearchObjects(res.json.objects)

      // 合并到 catalog 并去重（远程数据优先）；search-cache 只保留本次远程结果，全量目录由分块缓存负责
      const at = Date.now()
      searchCache.Set({ query: "", items: fresh, total: fresh.length, at })
      mergeCatalog(fresh)
      state = { ...state, source: "online", cachedAt: at, refreshing: false }
      Toast.Info("联网搜索完成", fresh.length ? `已合并 ${fresh.length} 个候选包，保留当前筛选` : "未找到相关插件，保留本地结果")
      fire()
    } catch (e: any) {
      if (attempt !== searchAttempt) return
      state = { ...state, refreshing: false, error: e?.message || "联网搜索失败" }
      fire()
    }
  }

  type Action = "add" | "remove" | "update"
  const verbs = { add: "安装", remove: "卸载", update: "更新" }

  function actionTarget(action: Action, name: string): string {
    if (!isPackageName(name) || state.inventory !== "ready") return ""
    if (action === "add") {
      const item = state.catalog.find((it) => it.name === name)
      return item && isRelease(item.version) && !state.installed.has(name) ? name : ""
    }
    if (!manageable(name) || (action === "update" && !canUpdate(name))) return ""
    return state.installedInfo[name].target
  }

  // 锁覆盖弹窗、命令和状态复核。批量更新逐个传入确认过的目标，避免无参更新波及其他配置。
  async function manage(action: Action, names: string[]) {
    if (isBusy() || !names.length || disposed) return
    const verb = verbs[action]
    const cli = App.CliCommand()
    const seq = inventorySeq
    const targets = names.map((name) => actionTarget(action, name))
    const current = () => !disposed && seq === inventorySeq && Server.IsLocal() && Server.CanWrite() && Servers.Current() === inventoryServer
    if (!cli || !current() || targets.some((t) => !t)) {
      Toast.Error(`无法${verb}`, "请检查本机 CLI 和安装状态后重试")
      return
    }
    state = { ...state, operation: action === "add" ? "正在核实 npm 最新发布…" : `等待确认${verb}` }
    fire()
    const failures: string[] = []
    const completed: string[] = []
    try {
      const item = action === "add" ? state.catalog.find((it) => it.name === names[0]) : undefined
      let release = ""
      let preview: string[] = []
      if (item) {
        const res = await Http.FetchAsync({ url: `https://registry.npmjs.org/${item.name.replace(/\//g, "%2f")}/latest`, timeout: 20 })
        if (disposed) return
        if (!current()) throw new Error("安装状态已变化，请刷新后重试")
        const pkg = res.json
        if (!res.ok || pkg?.name !== item.name || !isRelease(pkg.version)) {
          throw new Error(res.status === 404 ? "npm 未找到此包，请联网搜索确认" : "无法核实 npm 最新发布，请检查网络后重试")
        }
        if (pkg.deprecated) throw new Error(`发布者已弃用此包：${cleanText(pkg.deprecated, 120)}`)
        release = pkg.version
        preview = [
          `npm 最新 v${release} · 目录 v${item.version}`,
          `发布者：${cleanText(pkg._npmUser?.name, 80) || "未知"} · 许可：${cleanText(pkg.license, 60) || "未知"}`,
          `https://www.npmjs.com/package/${item.name}`, cleanText(pkg.description, 160),
          "按包名安装，实际版本由 CLI 解析，可手动更新。",
        ]
        state = { ...state, operation: "等待确认安装" }
        fire()
      }
      const ok = await Dialog.ConfirmAsync({
        title: names.length > 1 ? `更新 ${names.length} 个插件` : `${verb}插件`,
        body: [
          `本机全局配置 · ${verb}以下 npm 包：`, ...targets,
          ...preview,
          action === "remove" ? "只移除全局配置中的目标，本地目录和项目配置不受影响。" :
            "OpenCode 将加载并运行第三方代码。请核实来源和兼容性，仅在信任时继续。",
        ].join("\n"),
        confirmLabel: `确认${verb}`, cancelLabel: "取消", destructive: action === "remove",
      })
      if (!ok || disposed) return
      for (let i = 0; i < names.length; i++) {
        if (!current() || targets[i] !== actionTarget(action, names[i])) {
          failures.push("安装状态或版本已变化，请刷新后重新确认")
          break
        }
        state = { ...state, operation: `正在${verb} ${i + 1}/${names.length} · ${names[i]}` }
        fire()
        applyingChanges = true
        try {
          const out = await Process.RunAsync({ program: cli.program, args: [...cli.args, "plugin", action, targets[i]], timeout: 180 })
          if (out.ok) completed.push(names[i])
          else failures.push(`${names[i]}：${out.timedOut ? "执行超时，请先刷新安装状态" : cleanText(out.stderr || out.error || out.stdout, 180) || `退出码 ${out.code}`}`)
        } catch (e: any) {
          failures.push(`${names[i]}：${cleanText(e?.message, 180) || "CLI 执行失败"}`)
        }
        if (disposed) return
      }
      const done = completed.length
      let snapshot: Record<string, InstalledInfo> | undefined
      if (applyingChanges && seq === inventorySeq && Server.IsLocal() && Servers.Current() === inventoryServer) {
        state = { ...state, operation: "正在核对安装状态…" }
        snapshot = await refreshInstalled(done ? (infos) => completed.every((name) => {
          const info = infos[name]
          if (action === "remove") return !info
          if (info?.source !== "package" || info.updating) return false
          if (action === "update" && info.outdated) return false
          return info.state === "active" || info.state === "failed"
        }) : undefined)
      }
      if (disposed) return
      if (failures.length) {
        Toast.Show({ title: `${verb}未全部完成 · 成功 ${done}/${names.length}`, description: failures.slice(0, 3).join("\n"), variant: "error",
          actions: names.length === 1 ? [{ label: "重试", run: () => void manage(action, names), variant: "primary" }] : [] })
      } else {
        const verified = snapshot && names.every((name) => {
          const info = snapshot[name]
          if (action === "remove") return !info
          return info?.source === "package" && !info.updating && info.state === "active" &&
            (action === "add" ? info.version === release : !info.outdated)
        })
        if (verified) Toast.Success(`${verb}成功`, `${done} 个插件的状态已刷新`)
        else Toast.Info(`${verb}命令已完成`, "运行状态尚未确认，请在「已安装」刷新或查看加载错误")
      }
    } catch (e: any) {
      if (!disposed) Toast.Error(`无法${verb}`, e?.message || "请刷新安装状态后重试")
    } finally {
      applyingChanges = false
      state = { ...state, operation: "" }
      fire()
    }
  }

  const readmeCache = new Map<string, string>()
  function hasRegistryPage(item: MarketItem): boolean {
    return !!item.url && isPackageName(item.name) && (!state.installed.has(item.name) ||
      packageNameFromTarget(state.installedInfo[item.name]?.target || "") === item.name)
  }

  type Stars = { platform: string; url: string; path: string; count: number }
  const starCache = new Map<string, Stars>()
  let starRequest = 0
  let starLoading = false
  let starError = ""

  function starKey(item: MarketItem) {
    return `${item.name}:${item.repository || item.homepage || item.version}`
  }

  async function loadStars(item: MarketItem) {
    if (starLoading || state.detail !== item || !hasRegistryPage(item)) return
    const seq = ++starRequest
    const current = () => !disposed && seq === starRequest && state.detail === item && hasRegistryPage(item)
    starLoading = true
    starError = ""
    fire()
    try {
      let project = starProject(item.repository || item.homepage)
      if (!project && !item.repository) {
        // 内置目录没有仓库字段，仅在用户主动查看时补查 npm。
        const meta = await Http.FetchAsync({ url: `https://registry.npmjs.org/${item.name.replace(/\//g, "%2f")}/latest`, timeout: 15 })
        if (!current()) return
        if (!meta.ok || meta.json?.name !== item.name) throw new Error("无法从 npm 获取仓库信息，请稍后重试")
        const repo = meta.json.repository
        project = starProject(repo?.url || repo || meta.json.homepage)
      }
      if (!project) throw new Error("未找到公开的 GitHub 或 GitLab.com 仓库")
      const res = await Http.FetchAsync({ url: project.api, timeout: 15,
        headers: { accept: "application/json", "user-agent": "OpenCode-Marketplace" } })
      if (!current()) return
      if (res.status === 403 || res.status === 429) throw new Error(`${project.platform} 访问受限，请稍后重试`)
      const github = project.platform === "GitHub"
      const path = github ? res.json?.full_name : res.json?.path_with_namespace
      const count = github ? res.json?.stargazers_count : res.json?.star_count
      if (!res.ok || typeof path !== "string" || path.toLowerCase() !== project.path.toLowerCase() ||
          !Number.isSafeInteger(count) || count < 0) throw new Error(`无法核实 ${project.platform} 仓库的 Star 数`)
      starCache.set(starKey(item), { ...project, count })
    } catch (e: any) {
      if (current()) starError = e?.message || "无法获取 Star 数，请检查网络后重试"
    } finally {
      if (!disposed && seq === starRequest) {
        starLoading = false
        fire()
      }
    }
  }

  async function loadReadme(item: MarketItem) {
    if (state.readmeLoading || state.detail !== item || !hasRegistryPage(item)) return
    const seq = ++readmeSeq
    const name = item.name
    state = { ...state, readme: null, readmeLoading: true, readmeError: "" }
    fire()
    try {
      const res = await Http.FetchAsync({ url: `https://registry.npmjs.org/${name.replace(/\//g, "%2f")}`, timeout: 20 })
      if (seq !== readmeSeq || disposed) return
      if (!res.ok || !res.json || res.json.name !== name) throw new Error(res.status === 429 ? "npm 限流，请稍后重试" : "README 加载失败，请检查网络后重试")
      const raw = typeof res.json.readme === "string" ? res.json.readme : ""
      const text = raw.length > 8000 ? raw.slice(0, 8000) + "\n\n…请在 npm 查看全文" : raw
      if (readmeCache.size >= 24) readmeCache.delete(readmeCache.keys().next().value!)
      readmeCache.set(name, text)
      state = { ...state, readme: text, readmeLoading: false }
    } catch (e: any) {
      if (seq !== readmeSeq || disposed) return
      state = { ...state, readmeLoading: false, readmeError: e?.message || "README 加载失败，请重试" }
    }
    fire()
  }

  function openDetail(item: MarketItem, index: number) {
    readmeSeq++
    starRequest++
    starLoading = false
    starError = ""
    state = { ...state, view: "detail", detail: item, activeIndex: index,
      readme: readmeCache.get(item.name) ?? null, readmeLoading: false, readmeError: "" }
    fire()
    task.delay(0, () => Layout.Focus("marketplace-detail-root"))
  }

  function closeDetail() {
    readmeSeq++
    state = { ...state, view: "list", detail: null }
    fire()
    task.delay(0, () => Layout.Focus("marketplace-search"))
  }

  function renderDescriptionFull(item: MarketItem): any[] {
    const zh = itemZh(item)
    const en = item.description || "（无描述）"
    if (zh) {
      return [
        ui.text(zh, DESC_FULL),
        ui.text(en, DESC_FULL),
      ]
    }
    return [ui.text(en, DESC_FULL)]
  }

  function renderAvatar(name: string, size = 36) {
    return ui.frame(
      {
        w: size,
        h: size,
        minW: size,
        radius: Math.round(size / 4),
        fill: avatarColor(name),
        border: "avatar-ring",
        borderWidth: 1,
        align: "center",
        justify: "center",
      },
      [
        ui.text(initial(name), {
          size: Math.round(size * 0.42),
          weight: "semibold",
          color: "avatar-text",
        }),
      ],
    )
  }

  function renderAction(view: View, item: MarketItem, detail = false): UiNode[] {
    const installed = state.installed.has(item.name)
    const update = canUpdate(item.name)
    if (installed && !manageable(item.name)) return []
    if (!installed && !hasRegistryPage(item)) return []
    const action = (kind: Action) => ui.button({
      text: verbs[kind], size: "small", variant: kind === "remove" ? "ghost" : "primary",
      disabled: isBusy() || state.inventory !== "ready" || !Server.CanWrite(),
      help: state.inventory === "ready" ? `本机全局配置 · ${verbs[kind]}` : "请先刷新本机安装状态",
      onPress: view.Handler(() => manage(kind, [item.name])),
    })
    if (!installed) return [action("add")]
    return [...(update ? [action("update")] : []), ...(detail ? [action("remove")] : [])]
  }

  function renderCard(
    view: View,
    item: MarketItem,
    compact: boolean,
    index: number,
    selected: boolean,
  ) {
    const name = item.name
    const fav = state.favorites.has(name)
    const info = state.installedInfo[name]
    const installed = state.installed.has(name)
    const registry = hasRegistryPage(item)
    const stars = registry && starCache.get(starKey(item))
    const version = installed ? info?.version : item.version
    const scope = name.includes("/") ? name.split("/")[0] : ""
    const title = scope ? name.slice(scope.length + 1) : name
    const subtitle = [scope || (registry ? publisherText(item) : ""), version ? `v${version}` : ""].filter(Boolean).join("  ·  ")
    const category = CATEGORIES.find((c) => c.id === categoryOf(item))?.label
    const description = state.notes[name] ? `备注：${state.notes[name]}` : (registry ? descriptionZh(name) || item.description : "")
    const metric = state.sort === "updated" ? (itemUpdatedMs(item) ? `发布 ${formatDate(item.updated)}` : "发布日期未知")
      : `周下载 ${formatNumber(item.weeklyDownloads)}`
    const status = !info ? "待核实" : info.state === "failed" ? "加载失败" : info.updating ? "更新中" :
      info.source === "local" ? "本地" : info.outdated ? "有更新" : "已安装"
    return ui.frame({
      ...CARD, key: name, direction: "col", gap: 8, focusable: true, selected,
      border: selected ? "border-focus" : "border-weak",
      onPress: view.Handler(() => openDetail(item, index)),
    }, [
      ui.row({ w: "full", align: "center", gap: 10 }, [
        renderAvatar(name, 34),
        ui.col({ grow: 1, shrink: true, minW: 0, gap: 3 }, [
          ui.text(title, TITLE),
          ...(subtitle ? [ui.text(subtitle, MUTED)] : []),
        ]),
        ui.button({ text: fav ? "★" : "☆", size: "small", variant: "ghost", pressed: fav,
          help: fav ? "取消收藏" : "收藏", onPress: view.Handler(() => toggleFavorite(name)) }),
      ]),
      ...(!compact && description ? [ui.text(description, DESC_ZH, { minH: 32 })] : []),
      ui.row({ w: "full", align: "center", gap: 8, wrap: true }, [
        ...(installed ? [ui.badge({ text: status, variant: info?.state === "failed" ? "danger" : info?.outdated ? "warning" : "subtle" })]
          : [ui.badge({ text: registry ? category || "未分类" : "目录未收录", variant: "subtle" })]),
        ui.text(registry ? `${metric}${stars ? ` · ${formatNumber(stars.count)} Star` : ""}` : "", MUTED, { grow: 1, shrink: true }),
        ...renderAction(view, item),
      ]),
    ])
  }

  function openWeb(value: string) {
    const url = webUrl(value)
    if (url) System.OpenExternal(url)
    else Toast.Info("无法打开链接", "仅支持完整的 HTTP 或 HTTPS 地址")
  }

  function renderReadme(view: View, item: MarketItem): any[] {
    if (state.readmeLoading) {
      return [
        ui.col({ w: "full", center: true, gap: 8, py: 20 }, [
          ui.progressBar({ indeterminate: true, w: 160 }),
          ui.text("正在加载 README…", MUTED),
        ]),
      ]
    }
    if (!state.readme) {
      const retry = !!state.readmeError
      return [
        ui.frame(
          {
            key: "marketplace-readme-load", role: "button", focusable: true, cursor: "pointer",
            label: retry ? "重试加载 README" : "从 npm 加载 README",
            onPress: view.Handler(() => loadReadme(item)),
            w: "full",
            px: 12,
            py: 14,
            fill: "surface-1",
            border: "border-weak",
            borderWidth: 1,
            radius: 8,
            align: "center",
          },
          [ui.text(retry ? `${state.readmeError}，点击重试` : state.readme === null ? "点击加载，从 npm 获取项目说明" : "npm 暂未提供 README，点击刷新", DESC_FULL)],
        ),
      ]
    }
    return [
      ui.frame(
        {
          w: "full",
          maxH: 420,
          scrollY: true,
          px: 10,
          py: 8,
          fill: "surface-1",
          border: "border-weak",
          borderWidth: 1,
          radius: 8,
        },
        [
          ui.markdown({
            source: state.readme,
            size: "small",
            selectable: true,
            onLink: (ev: any) => {
              if (ev.href) openWeb(ev.href)
            },
          }),
        ],
      ),
    ]
  }

  // 已安装插件的来源、运行状态与能力徽章（借鉴 DSH 市场展示插件能力/来源）
  function renderInstalledInfo(info: InstalledInfo): any[] {
    const featureChips: any[] = []
    if (info.features?.gui) featureChips.push(ui.badge({ text: "GUI", variant: "accent" }))
    if (info.features?.server) featureChips.push(ui.badge({ text: "Server", variant: "neutral" }))
    if (info.features?.tui) featureChips.push(ui.badge({ text: "TUI", variant: "neutral" }))
    if (info.features?.rpc) featureChips.push(ui.badge({ text: "RPC", variant: "neutral" }))
    return [
      ui.frame(
        {
          w: "full",
          direction: "col",
          gap: 6,
          px: 10,
          py: 8,
          fill: "surface-1",
          border: "border-weak",
          borderWidth: 1,
          radius: 8,
        },
        [
          ui.text("已安装信息", { size: 12, weight: "semibold", color: "text-strong" }),
          ui.row({ w: "full", justify: "between", align: "center" }, [
            ui.text("来源", MUTED),
            ui.text(`${info.source || "package"}${info.target ? ` · ${info.target}` : ""}`, {
              size: 12,
              color: "text-base",
              truncate: true,
            }),
          ]),
          ui.row({ w: "full", justify: "between", align: "center" }, [
            ui.text("运行状态", MUTED),
            ui.text(info.state || "—", {
              size: 12,
              color: info.state === "failed" ? "status-danger" : "text-base",
            }),
          ]),
          ...(featureChips.length > 0
            ? [
                ui.row({ w: "full", justify: "between", align: "center" }, [
                  ui.text("能力", MUTED),
                  ui.row({ gap: 4, wrap: true }, featureChips),
                ]),
              ]
            : []),
        ],
      ),
    ]
  }

  function renderDetail(view: View, item: MarketItem) {
    const installed = state.installed.has(item.name)
    const info = state.installedInfo[item.name]
    const localOnly = installed && info?.source === "local"
    const outdated = installed && info?.outdated === true
    const failed = installed && info?.state === "failed"
    const registry = hasRegistryPage(item)
    const stars = registry && starCache.get(starKey(item))
    const command = `opencode plugin add ${item.name}`
    return ui.frame(
      {
        key: "marketplace-detail-root",
        direction: "col",
        w: "full",
        h: "full",
        gap: 12,
        px: 12,
        py: 10,
        fill: "bg-base",
        scrollY: true,
        focusable: true,
        keys: ["Escape"],
        onKey: view.Handler((ev: any) => {
          if (ev.keyName === "Escape") closeDetail()
        }),
      },
      [
      ui.row({ w: "full", align: "center", gap: 8 }, [
        ui.button({
          text: "返回",
          icon: "arrow-left",
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => closeDetail()),
        }),
        ui.text("", MUTED, { grow: 1 }),
        ui.button({
          text: state.favorites.has(item.name) ? "★ 已收藏" : "☆ 收藏",
          size: "small",
          variant: "ghost",
          pressed: state.favorites.has(item.name),
          onPress: view.Handler(() => toggleFavorite(item.name)),
        }),
      ]),
      ui.frame(
        {
          w: "full",
          direction: "row",
          gap: 12,
          px: 12,
          py: 12,
          fill: "surface-1",
          border: "border-weak",
          borderWidth: 1,
          radius: 10,
        },
        [
        renderAvatar(item.name, 44),
        ui.col({ gap: 6, grow: 1, shrink: true }, [
          ui.text(item.name, { size: 16, weight: "semibold", color: "text-strong", wrap: true }),
          ui.row({ gap: 6, align: "center", wrap: true }, [
            ...(registry ? [ui.badge({ text: `目录 v${item.version}`, variant: "subtle", mono: true })] : []),
            ...(installed
              ? [ui.badge({
                  text: localOnly ? "本地" : !info ? "待核实" : info.version ? `已安装 v${info.version}` : "已安装",
                  variant: localOnly ? "neutral" : "success",
                  icon: localOnly ? "folder" : "check-small",
                })]
              : []),
            ...(outdated ? [ui.badge({ text: "有更新", variant: "warning", icon: "arrow-undo-down" })] : []),
            ...(failed ? [ui.badge({ text: "加载失败", variant: "danger", icon: "warning" })] : []),
          ]),
          ...(registry && item.publisher ? [ui.text(publisherText(item) ? `发布者 · ${item.publisher}` : `发布渠道 · ${item.publisher}`, MUTED)] : []),
        ]),
        ],
      ),
      ui.row({ w: "full", align: "center", gap: 8, wrap: true }, [
        ...renderAction(view, item, true),
        ...(registry ? [ui.button({ text: "在 npm 打开", icon: "globe", size: "small", variant: "ghost",
          onPress: view.Handler(() => openWeb(`https://www.npmjs.com/package/${item.name}`)) })] : []),
        ...(registry ? [ui.button({ text: starError ? "重试 Star" : stars ? "刷新 Star" : "查看 Star",
          size: "small", variant: "ghost", loading: starLoading, disabled: starLoading,
          help: "联网查看 GitHub 或 GitLab.com 仓库的 Star 数", onPress: view.Handler(() => loadStars(item)) })] : []),
        ...(state.inventory !== "ready" ? [inventoryButton(view)] : []),
      ]),
      ...(stars ? [ui.row({ w: "full", align: "center", gap: 8, wrap: true }, [
        ui.badge({ text: `${stars.platform} ★ ${stars.count}`, variant: "subtle" }),
        ui.text(stars.path, DESC_FULL, { grow: 1, shrink: true }),
        ui.button({ text: "打开项目", size: "small", variant: "ghost", icon: "globe", onPress: view.Handler(() => openWeb(stars.url)) }),
      ])] : []),
      ...(registry && starError ? [ui.text(starError, DESC_FULL)] : []),
      ...(state.operation || inventoryHint() ? [ui.text(state.operation || inventoryHint(), DESC)] : []),
      ...(registry ? renderDescriptionFull(item) : []),
      ...(failed && info?.error
        ? [ui.frame(
            {
              w: "full",
              direction: "col",
              gap: 4,
              px: 10,
              py: 8,
              fill: "status-danger-bg",
              border: "status-danger",
              borderWidth: 1,
              radius: 8,
            },
            [
              ui.text("插件加载失败", { size: 12, weight: "semibold", color: "status-danger-strong" }),
              ui.text(info.error, DESC_FULL),
            ],
          )]
        : []),
      ...(localOnly
        ? [ui.text("此插件由本地目录加载，请在插件目录中管理。", DESC_FULL)]
        : installed && info && !manageable(item.name) ? [ui.text(info.updating ? "宿主正在更新此包" : "当前来源或配置目标无法安全识别，仅供查看。", DESC_FULL)]
        : !registry ? [ui.text("本地目录未收录这个包。", DESC_FULL)] : []),
      ...(installed && info ? renderInstalledInfo(info) : []),
      ui.divider({}),
      ui.row({ w: "full", gap: 8, wrap: true }, [
        ...(registry ? [
        ui.frame(
          { direction: "col", gap: 3, px: 10, py: 8, fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 8, grow: 1, minW: 92 },
          [
            ui.text("周下载量", MUTED),
            ui.text(formatNumber(item.weeklyDownloads), { size: 15, weight: "semibold", color: "text-strong", tabular: true }),
          ],
        ),
        ui.frame(
          { direction: "col", gap: 3, px: 10, py: 8, fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 8, grow: 1, minW: 92 },
          [
            ui.text("最后更新", MUTED),
            ui.text(formatDate(item.updated) || "—", { size: 13, weight: "semibold", color: "text-strong" }),
          ],
        ),
        ] : []),
        ui.frame(
          { direction: "col", gap: 3, px: 10, py: 8, fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 8, grow: 1, minW: 120 },
          [
            ui.text("备注", MUTED),
            ui.row({ gap: 6, align: "center" }, [
              ui.text(state.notes[item.name] || "未添加", { size: 12, color: state.notes[item.name] ? "text-base" : "text-weaker", truncate: true, grow: 1 }),
              ui.button({
                text: state.notes[item.name] ? "编辑" : "添加",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => editNote(item.name)),
              }),
            ]),
          ],
        ),
      ]),
      ...(state.notes[item.name]
        ? [ui.text(state.notes[item.name], { size: 12, color: "text-base", wrap: true })]
        : []),
      ...(registry ? [
      ui.col({ gap: 6 }, [
        ui.text("关键词", MUTED),
        ui.row({ gap: 6, wrap: true }, [
          ...(item.keywords.length > 0
            ? item.keywords.slice(0, 8).map((k) => ui.badge({ text: k, variant: "neutral" }))
            : [ui.text("无", MUTED)]),
        ]),
      ]),
      ...(item.license || item.repository || item.homepage
        ? [
            ui.col({ gap: 6 }, [
              ...(item.license
                ? [
                    ui.row({ w: "full", justify: "between", align: "center" }, [
                      ui.text("许可证", MUTED),
                      ui.text(item.license, { size: 12, color: "text-base" }),
                    ]),
                  ]
                : []),
              ...(item.repository
                ? [
                    ui.row({ w: "full", justify: "between", align: "center" }, [
                      ui.text("源码仓库", MUTED),
                      ui.button({
                        text: "打开仓库",
                        icon: "globe",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => openWeb(item.repository!)),
                      }),
                    ]),
                  ]
                : []),
              ...(item.homepage
                ? [
                    ui.row({ w: "full", justify: "between", align: "center" }, [
                      ui.text("主页", MUTED),
                      ui.button({
                        text: "打开主页",
                        icon: "globe",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => openWeb(item.homepage!)),
                      }),
                    ]),
                  ]
                : []),
            ]),
          ]
        : []),
      ...(!installed ? [ui.frame(
        {
          w: "full",
          direction: "row",
          gap: 8,
          align: "center",
          px: 10,
          py: 6,
          fill: "surface-2",
          border: "border-weak",
          borderWidth: 1,
          radius: 8,
        },
        [
          ui.text(`$ ${command}`, {
            size: 11,
            mono: true,
            color: "text-interactive",
            selectable: true,
            grow: 1,
            wrap: true,
          }),
          ui.iconButton({
            icon: "copy",
            size: "small",
            variant: "ghost",
            help: "复制安装命令",
            label: "复制安装命令",
            onPress: view.Handler(() => {
              System.CopyText(command)
              Toast.Success("已复制", "安装命令已复制到剪贴板")
            }),
          }),
        ],
      )] : []),
      ui.divider({}),
      ui.row({ w: "full", gap: 8, align: "center" }, [
        ui.text("README", { size: 13, weight: "semibold", color: "text-strong", grow: 1 }),
        ui.button({
          text: state.readmeError ? "重试" : state.readme === null ? "联网加载" : "刷新",
          icon: "refresh",
          size: "small",
          variant: "ghost",
          loading: state.readmeLoading,
          onPress: view.Handler(() => loadReadme(item)),
        }),
      ]),
      ...renderReadme(view, item),
      ] : []),
      ],
    )
  }

  function inventoryHint() {
    if (state.inventory === "loading") return "正在读取本机安装状态…"
    if (state.inventory === "remote") return "远程会话仅供浏览，请切换到本机管理插件"
    if (state.inventory === "unavailable") return "无法核实安装状态，当前仅供浏览"
    if (!Server.CanWrite()) return "当前服务只读，无法修改插件"
    return ""
  }

  function inventoryButton(view: View) {
    return ui.button({ text: "刷新状态", icon: "refresh", size: "small", variant: "ghost",
      help: "重新读取本机插件列表和运行状态", disabled: isBusy() || state.inventory === "loading",
      onPress: view.Handler(() => refreshInstalled()) })
  }

  function resetFilters() {
    editor.SetText("")
    state = { ...state, category: "", health: "all" }
    filterCatalog("")
    focusSearch()
  }

  function renderEmpty(view: View) {
    const filtered = !!state.query.trim() || !!state.category || (state.tab === "installed" && state.health !== "all")
    const installed = state.tab === "installed"
    const canBroaden = !!state.query.trim() && (state.tab !== "all" || !!state.category)
    const title = installed && state.inventory !== "ready" ? "安装状态暂不可用" : filtered ? "没有匹配的插件" :
      installed ? "还没有安装第三方插件" : state.tab === "favorites" ? "把常用插件收在这里" : "当前目录为空"
    return ui.col({ w: "full", center: true, gap: 10, py: 32 }, [
      ui.icon("extensions", { size: 28, color: "icon-weaker" }),
      ui.text(title, TITLE),
      ui.text(canBroaden ? "保留关键词，在全部本地目录中查找" : filtered ? "试试减少关键词或重置筛选条件" : state.tab === "favorites" ? "在卡片上点 ☆，之后就能在这里找到它" : "可在「全部」中浏览和搜索插件", DESC),
      ...(canBroaden ? [ui.button({ text: "在全部中查找", size: "small", variant: "primary",
        onPress: view.Handler(() => {
          state = { ...state, tab: "all", category: "", health: "all", activeIndex: 0 }
          scheduleRecompute()
          fire()
          focusSearch()
        }) })] : []),
      ui.button({ text: filtered ? "重置筛选" : "浏览全部", size: "small", variant: "outline",
        onPress: view.Handler(() => {
          if (!filtered) state = { ...state, tab: "all" }
          resetFilters()
        }) }),
    ])
  }

  function renderFooter(view: View, count: number) {
    const size = state.tab === "installed" ? state.installed.size : state.tab === "favorites" ? state.favorites.size : state.catalog.length
    const countText = displayedSeq !== viewSeq ? "筛选中…" : count === size ? `${count} 项` : `${count} / ${size} 项`
    const old = state.cachedAt && Date.now() - state.cachedAt > CATALOG_FRESH_MS
    const source = state.source === "seed" ? "内置目录" : state.source === "online" ? "已联网" :
      state.cachedAt ? "本地缓存" : "部分缓存"
    const label = state.syncing ? (syncCancelled ? "正在停止，保留已获取内容…" : state.syncMessage) :
      `${source}${state.cachedAt ? " · " + formatTime(state.cachedAt) : ""}${old ? " · 较旧" : ""}`
    return ui.col({ w: "full", px: 12, pb: 8, gap: 4 }, [
      ...(state.error ? [ui.row({ w: "full", align: "center", gap: 6 }, [
        ui.text(state.error, DESC, { grow: 1 }),
        ui.button({ text: "重试", size: "small", variant: "ghost", onPress: view.Handler(() => doSearch()) }),
      ])] : []),
      ...(state.operation || inventoryHint() ? [ui.row({ w: "full", align: "center", gap: 6 }, [
        ui.text(state.operation || inventoryHint(), MUTED, { grow: 1, shrink: true }),
        ...(state.inventory === "unavailable" && state.tab !== "installed" ? [inventoryButton(view)] : []),
      ])] : []),
      ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
        ui.text(countText, MUTED), ui.text(label, MUTED, { grow: 1, shrink: true }),
        ui.button({ text: state.syncing ? "停止同步" : "同步目录", size: "small", variant: "ghost",
          icon: state.syncing ? undefined : "download", disabled: state.syncing && syncCancelled,
          help: "从 npm 分页获取插件并缓存，可能需要几分钟",
          onPress: view.Handler(() => {
            if (state.syncing) { syncCancelled = true; fire() }
            else if (!syncTask) syncTask = task.spawn(syncCatalog)
          }) }),
        ui.button({ text: "诊断", size: "small", variant: "ghost", help: "复制不含搜索词的诊断信息", onPress: view.Handler(openDiagnostics) }),
      ]),
      ...(state.syncing ? [ui.progressBar({ w: "full", height: 3, indeterminate: !state.syncTotal, value: state.syncDone, max: state.syncTotal || 1 })] : []),
    ])
  }

  ctx.AddCommand({
    id: "open",
    title: "插件市场：打开面板",
    description: "从 npm 搜索、安装 OpenCode 插件（可跟关键词，如 /marketplace reviewer）",
    bind: "mod+shift+m",
    slash: { name: "marketplace" },
    run: (input?: string) => {
      const q = typeof input === "string" ? input.trim() : ""
      if (q) {
        editor.SetText(q)
        readmeSeq++
        state = { ...state, view: "list", detail: null, tab: "all", category: "", health: "all" }
        filterCatalog(q)
        void doSearch(q)
        Layout.OpenPanel("main")
      } else {
        Layout.TogglePanel("main")
      }
    },
  })

  ctx.AddPanel({
    id: "main",
    title: "插件市场",
    icon: "extensions",
    description: "发现第三方插件，管理已安装的版本与收藏",
    width: 400,
    mobile: { title: "插件市场", order: 1, kind: "tab", cached: true },
    render: (view: View, props: PanelProps) => {
      const mode = layoutMode(props)
      const dims = `${mode.width}:${mode.compact}:${props?.placement ?? ""}`

      if (state.view === "detail" && state.detail) {
        return view.Memo(
          "marketplace-detail",
          `${changed.Version()}:${state.detail.name}:${dims}:${mode.narrow}:${state.readmeLoading}:${state.readme ? state.readme.length : 0}`,
          () => renderDetail(view, state.detail!),
        )
      }

      const displayed = visibleItems()

      return view.Memo(
        "marketplace-list",
        `${changed.Version()}:${state.tab}:${state.category}:${state.sort}:${editor.Version()}:${searchCache.Version()}:${installedCache.Version()}:${favoritesStore.Version()}:${notesStore.Version()}:${dims}:${mode.cols}`,
        () => {
          const installed = state.tab === "installed"
          const updates = Object.keys(state.installedInfo).filter(canUpdate)
          const failed = Object.keys(state.installedInfo).filter((name) => state.installedInfo[name].state === "failed")
          const header = ui.frame(HEADER, [
            ui.row({ w: "full", gap: 8, align: "center" }, [
              ui.field({
                key: "marketplace-search",
                editor,
                placeholder: state.tab === "all" ? "搜名称、功能或备注，回车联网" : "在当前列表中筛选",
                icon: "magnifying-glass",
                clearable: true,
                grow: 1,
                w: "full",
                keys: ["ArrowDown", "ArrowUp", "Escape", "Mod+Enter"],
                onSubmit: view.Handler((ev) => {
                  if (state.tab === "all") void doSearch(ev.text)
                }),
              }),
              ...(state.tab === "all" ? [ui.button({
                text: "联网搜索",
                size: "small",
                variant: "primary",
                loading: state.refreshing,
                help: "将搜索词发送至 npm，合并到本地目录",
                onPress: view.Handler(() => doSearch()),
              })] : installed ? [inventoryButton(view)] : []),
            ]),
            ui.tabs({
              value: state.tab,
              variant: "underline",
              size: "small",
              items: [
                { id: "all", label: "全部", badge: String(state.catalog.length) },
                { id: "installed", label: "已安装", badge: String(state.installed.size) },
                { id: "favorites", label: "收藏", badge: String(state.favorites.size) },
              ],
              onChange: view.Handler((ev: any) => {
                const v = ev.value
                state = {
                  ...state,
                  tab: v === "installed" ? "installed" : v === "favorites" ? "favorites" : "all",
                  health: "all",
                  activeIndex: 0,
                }
                scheduleRecompute(0)
                fire()
                focusSearch()
              }),
            }),
            ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
              ui.select({
                key: "marketplace-category",
                value: state.category,
                options: CATEGORY_OPTIONS,
                placeholder: "全部分类",
                w: mode.narrow ? 108 : 132,
                help: "按关键词与描述自动分类",
                onChange: view.Handler((ev: any) => {
                  state = {
                    ...state,
                    category: typeof ev.value === "string" ? ev.value : "",
                    activeIndex: 0,
                  }
                  scheduleRecompute(0)
                  fire()
                  focusSearch()
                }),
              }),
              ui.segmented({
                value: state.sort,
                showLabels: true,
                items: [
                  { id: "relevance", label: "相关", icon: mode.narrow ? undefined : "magnifying-glass-menu" },
                  { id: "downloads", label: "热门", icon: mode.narrow ? undefined : "download" },
                  { id: "updated", label: "最新", icon: mode.narrow ? undefined : "clock" },
                ],
                onChange: view.Handler((ev: any) => {
                  const v = ev.value
                  state = {
                    ...state,
                    sort: v === "downloads" ? "downloads" : v === "updated" ? "updated" : "relevance",
                    activeIndex: 0,
                  }
                  scheduleRecompute(0)
                  fire()
                  focusSearch()
                }),
              }),
              ...(state.category || state.query || (installed && state.health !== "all") ? [ui.button({
                text: "重置", size: "small", variant: "ghost", onPress: view.Handler(resetFilters),
              })] : []),
            ]),
            ...(installed ? [ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
              ui.segmented({ value: state.health, showLabels: true, items: [
                { id: "all", label: "全部状态" }, { id: "updates", label: `可更新 ${updates.length}` }, { id: "failed", label: `失败 ${failed.length}` },
              ], onChange: view.Handler((ev) => {
                state = { ...state, health: ev.value === "updates" || ev.value === "failed" ? ev.value : "all", activeIndex: 0 }
                scheduleRecompute()
                fire()
              }) }),
              ...(updates.length ? [ui.button({ text: `全部更新 (${updates.length})`, size: "small", variant: "primary", disabled: isBusy() || !Server.CanWrite(),
                onPress: view.Handler(() => manage("update", updates)) })] : []),
            ])] : []),
          ])

          let body: UiNode
          if (displayed.length === 0) {
            body = renderEmpty(view)
          } else if (mode.cols > 1) {
            // 宽面板：多列网格，仍用虚拟列表保持 windowing
            const rowCount = Math.ceil(displayed.length / mode.cols)
            body = ui.virtualList({
              key: `marketplace-grid-${listKey}`,
              w: "full",
              grow: 1,
              count: rowCount,
              estimatedRowHeight: 130,
              version: `${changed.Version()}:${displayed.length}:${state.sort}:${state.activeIndex}:${dims}:grid`,
              gap: 8,
              scrollToIndex: Math.floor(state.activeIndex / mode.cols),
              renderRow: (r: number) =>
                ui.row(
                  { w: "full", gap: 8 },
                  displayed
                    .slice(r * mode.cols, r * mode.cols + mode.cols)
                    .map((it, c) =>
                      ui.col({ grow: 1, shrink: true, minW: 0 }, [
                        renderCard(
                          view,
                          it,
                          mode.compact,
                          r * mode.cols + c,
                          r * mode.cols + c === state.activeIndex,
                        ),
                      ]),
                    ),
                ),
              rowKey: (r: number) =>
                displayed.slice(r * mode.cols, r * mode.cols + mode.cols).map((it) => it.name).join("|"),
            })
          } else {
            body = ui.virtualList({
              key: `marketplace-list-${listKey}`,
              w: "full",
              grow: 1,
              count: displayed.length,
              estimatedRowHeight: mode.compact ? 90 : 130,
              version: `${changed.Version()}:${displayed.length}:${state.sort}:${state.activeIndex}:${dims}:list`,
              gap: 8,
              scrollToIndex: state.activeIndex,
              renderRow: (i: number) =>
                renderCard(
                  view,
                  displayed[i],
                  mode.compact,
                  i,
                  i === state.activeIndex,
                ),
              rowKey: (i: number) => displayed[i].name,
            })
          }

          const staleBanner =
            state.tab === "favorites" && loadDone && !state.syncing && state.inventory === "ready" && state.staleFavorites.length > 0
              ? ui.frame(
                  {
                    w: "full",
                    direction: "row",
                    gap: 8,
                    align: "center",
                    wrap: true,
                    px: 10,
                    py: 6,
                    fill: "surface-2",
                    border: "border-weak",
                    borderWidth: 1,
                    radius: 8,
                  },
                  [
                    ui.icon("warning", { size: 14, color: "text-weak" }),
                    ui.text(`${state.staleFavorites.length} 个收藏未收录，可能仍可用`, MUTED, { grow: 1 }),
                    ui.button({
                      text: "查看并移除",
                      size: "small",
                      variant: "ghost",
                      onPress: view.Handler(() => clearStaleFavorites()),
                    }),
                  ],
                )
              : null

          return ui.col({ w: "full", h: "full", fill: "bg-base", gap: 0 }, [
            header,
            ui.col({ w: "full", grow: 1, px: 12, py: 8, gap: 8 }, [
              ...(staleBanner ? [staleBanner] : []),
              body,
            ]),
            renderFooter(view, displayed.length),
          ])
        },
      )
    },
  })

  void refreshInstalled()
  task.spawn(loadStoredCatalog)
})
