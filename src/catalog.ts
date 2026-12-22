import type { MarketItem } from "./types"
import { descriptionZh } from "./data/descriptions"

// 规则化中文翻译兜底：覆盖种子里没有被精确翻译收录的包
function autoZh(description: string): string {
  const d = (description || "").toLowerCase()
  const features: Array<[RegExp, string]> = [
    [/auth|oauth|login|sso|oidc|keycloak|认证|登录/, "认证"],
    [/memory|recall|记忆|knowledge-graph|知识图谱/, "记忆"],
    [/telemetry|observability|tracing|otel|遥测|追踪/, "遥测"],
    [/mcp\b|model.context.protocol/, "MCP"],
    [/subagent/, "子智能体"],
    [/context|上下文|prompt.cache/, "上下文"],
    [/provider|gateway|模型服务|网关/, "模型服务"],
    [/dashboard|monitor|看板|监控/, "监控看板"],
    [/sandbox|沙箱/, "沙箱"],
    [/statusline|状态栏/, "状态栏"],
    [/rules?\b|规则/, "规则"],
    [/harness|框架|adapter|适配器/, "框架适配"],
    [/skill|技能/, "技能"],
    [/token|pruning|cache|优化|缓存/, "Token 优化"],
    [/session|会话/, "会话"],
    [/agent|智能体|orchestrat|编排/, "智能体编排"],
    [/model|模型/, "模型"],
    [/git\b|gitea|gitlab|github/, "Git"],
    [/image|vision|视觉|图片|media|语音|speech/, "多模态"],
    [/notification|通知|bot|机器人|telegram|discord|slack/, "消息通知"],
    [/database|sqlite|vector|向量|rag/, "数据检索"],
    [/security|security|安全|guard|防护/, "安全"],
  ]
  const hits: string[] = []
  for (const [re, zh] of features) {
    if (re.test(d) && !hits.includes(zh)) hits.push(zh)
  }
  const func = hits.slice(0, 3).join("·") || "工具"
  return `${func}插件`
}

// 每个条目只算一次中文简介 / 搜索文本 / 分类（WeakMap 按对象缓存，目录更新换对象即自动失效）。
// 全量目录有数千条，若不缓存，排序时每次比较都重跑 autoZh 的 20 多个正则，单帧会超过 250ms 看门狗。
type ItemMeta = { zh?: string; text?: string; compactName?: string; category?: string; updatedMs?: number }
const ITEM_META = new WeakMap<MarketItem, ItemMeta>()
function itemMeta(item: MarketItem): ItemMeta {
  let m = ITEM_META.get(item)
  if (!m) {
    m = {}
    ITEM_META.set(item, m)
  }
  return m
}

export function itemZh(item: MarketItem): string | undefined {
  const m = itemMeta(item)
  if (m.zh === undefined) m.zh = descriptionZh(item.name) || (item.description && autoZh(item.description)) || ""
  return m.zh || undefined
}

// 最后更新时间转数值时间戳缓存：排序用数值比较，避免数千条 localeCompare
export function itemUpdatedMs(item: MarketItem): number {
  const m = itemMeta(item)
  if (m.updatedMs === undefined) {
    const parsed = Date.parse(item.updated || "")
    m.updatedMs = Number.isFinite(parsed) ? parsed : 0
  }
  return m.updatedMs
}

export function itemSearchText(item: MarketItem): string {
  const m = itemMeta(item)
  if (m.text === undefined) {
    m.text = [
      item.name || "",
      item.description || "",
      itemZh(item) || "",
      (item.keywords || []).join(" "),
      publisherText(item),
    ]
      .join(" ")
      .toLowerCase()
  }
  return m.text
}

export function publisherText(item: MarketItem): string {
  return /^(github actions|gitlab ci\/cd)$/i.test(item.publisher) ? "" : item.publisher || ""
}

export function emptyItem(name: string): MarketItem {
  return {
    name,
    version: "",
    description: "",
    weeklyDownloads: 0,
    updated: "",
    keywords: [],
    url: "",
    publisher: "",
  }
}

// 搜索词拆成多个词，每个词都必须命中（AND），支持中英文混合与多个关键词
export function prepareQuery(raw: string) {
  const words = Array.from(new Set(raw.toLowerCase().split(/[\s,，、;；|]+/).filter(Boolean)))
  const tokens = words.map((word) => {
    const compact = word.replace(/[._-]/g, "")
    return { word, compact: compact.length >= 3 ? compact : "" }
  })
  return { tokens, joined: words.join(""), dashed: words.join("-") }
}

// 仅对包名忽略分隔符，保留 npm 作用域边界。短词和标点仍须原样命中。
function compactName(item: MarketItem) {
  const m = itemMeta(item)
  if (m.compactName === undefined) m.compactName = item.name.toLowerCase().replace(/[._-]/g, "")
  return m.compactName
}

type LocalQuery = ReturnType<typeof prepareQuery>

export function itemMatchesTokens(item: MarketItem, query: LocalQuery, note = ""): boolean {
  const text = itemSearchText(item)
  const memo = note.toLowerCase()
  for (const { word, compact } of query.tokens) {
    if (!text.includes(word) && !memo.includes(word) && !(compact && compactName(item).includes(compact))) return false
  }
  return true
}

export function relevanceScore(item: MarketItem, query: LocalQuery, note = ""): number {
  const { tokens, joined, dashed } = query
  const name = item.name.toLowerCase()
  const bare = name.slice(name.indexOf("/") + 1)
  // 粘贴完整包名时，不能让同名的作用域包因下载量或关键词排到它前面。
  if (tokens.length === 1 && name === tokens[0].word) return 1000
  const memo = note.toLowerCase()
  const keywords = (item.keywords || []).map((k) => k.toLowerCase())
  const desc = (item.description || "").toLowerCase()
  const zh = (itemZh(item) || "").toLowerCase()
  const publisher = publisherText(item).toLowerCase()
  let score = 0
  for (const { word: t, compact } of tokens) {
    if (name === t || bare === t) score += 100
    else if (name.startsWith(t) || bare.startsWith(t)) score += 60
    else if (name.includes(t)) score += 40
    else if (compact && compactName(item).includes(compact)) score += 35
    if (memo.includes(t)) score += 30
    if (keywords.some((k) => k === t)) score += 25
    else if (keywords.some((k) => k.includes(t))) score += 15
    if (desc.includes(t)) score += 10
    if (zh.includes(t)) score += 8
    if (publisher.includes(t)) score += 5
  }
  if (tokens.length > 1 && (name.includes(joined) || name.includes(dashed))) score += 30
  return score
}

export function byDownloads(a: MarketItem, b: MarketItem) {
  return b.weeklyDownloads - a.weeklyDownloads
}

// 按关键词/描述推断分类，用于分类筛选
export const CATEGORIES: Array<{ id: string; label: string; re: RegExp }> = [
  { id: "auth", label: "认证接入", re: /auth|oauth|login|provider|keycloak|gitlab|gemini|antigravity|sso|oidc|account/i },
  { id: "memory", label: "记忆上下文", re: /memory|recall|context|\brag\b|knowledge|向量|记忆|上下文/i },
  { id: "mcp", label: "MCP 工具", re: /mcp|tool|skill|skill-creator|工具|技能/i },
  { id: "agent", label: "智能体编排", re: /agent|subagent|orchestrat|harness|swarm|编排|子智能体/i },
  { id: "telemetry", label: "遥测监控", re: /telemetry|observability|trace|otel|monitor|dashboard|遥测|监控|看板/i },
  { id: "ui", label: "界面主题", re: /theme|\b[gt]?ui\b|statusline|sidebar|panel|hud|主题|界面|状态栏/i },
  { id: "git", label: "Git 评审", re: /git|review|gitlab|gitea|commit|评审/i },
  { id: "notify", label: "通知集成", re: /notify|telegram|slack|discord|bot|message|messaging|通知|消息/i },
  { id: "security", label: "安全沙箱", re: /sandbox|security|guard|permission|沙箱|安全|权限/i },
  { id: "session", label: "会话管理", re: /session|resume|auto-resume|会话|恢复/i },
  { id: "dev", label: "开发运行", re: /dev|runtime|debug|lsp|build|lint|开发|调试|运行/i },
  { id: "fun", label: "娱乐其它", re: /fun|game|latex|media|vision|voice|娱乐|语音|视觉/i },
]

export const CATEGORY_OPTIONS = [
  { value: "", label: "全部分类" },
  ...CATEGORIES.map((c) => ({ value: c.id, label: c.label })),
  { value: "other", label: "未分类" },
]

export function categoryOf(item: MarketItem): string {
  const m = itemMeta(item)
  if (m.category !== undefined) return m.category
  const text = `${item.name} ${item.description || ""} ${(item.keywords || []).join(" ")}`
  m.category = CATEGORIES.find((c) => c.re.test(text))?.id || "other"
  return m.category
}
