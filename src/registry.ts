import type { MarketItem } from "./types"

// npm 数据、旧缓存和宿主目标都需要在进入界面、剪贴板和 CLI 前检查。
export function isPackageName(name: string): boolean {
  return typeof name === "string" && name.length <= 214 &&
    /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name) &&
    !name.startsWith("@opencode/") && !name.startsWith("@opencode-ai/") &&
    name !== "constructor" && name !== "prototype" && name !== "node_modules" && name !== "favicon.ico"
}

export function isRelease(version: string): boolean {
  return typeof version === "string" && version.length <= 100 &&
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)
}

export function packageNameFromTarget(target: string): string {
  const at = target.lastIndexOf("@")
  const name = at > 0 ? target.slice(0, at) : target
  if (!isPackageName(name)) return ""
  if (at > 0) {
    const version = target.slice(at + 1)
    if (!isRelease(version) && !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(version) &&
        !/^[~^]\d+(?:\.\d+){0,2}$/.test(version)) return ""
  }
  return name
}

export function webUrl(input: unknown): string {
  if (typeof input !== "string" || input.length > 2048 || /[\s\\\x00-\x1f\x7f]/.test(input)) return ""
  return /^https?:\/\/[a-z0-9][a-z0-9.-]*(?::\d{1,5})?(?:[/?#]|$)/i.test(input) ? input : ""
}

// 只从包元数据提取项目路径。请求地址固定到公开 API，不向包提供的任意 URL 发请求。
export function starProject(input: unknown) {
  if (typeof input !== "string" || input.length > 2048) return
  const url = input.trim().replace(/^github:/i, "https://github.com/")
    .replace(/^git@(github\.com|gitlab\.com):/i, "https://$1/")
  const match = /^(?:git\+)?(?:https?|git|ssh):\/\/(?:git@)?(github\.com|gitlab\.com)\/([^?#]+)/i.exec(url)
  if (!match) return
  const github = match[1].toLowerCase() === "github.com"
  let path = match[2].replace(/\/$/, "")
  if (github) path = path.replace(/\/(?:tree|blob)\/.+$/, "")
  else path = path.split("/-/")[0]
  path = path.replace(/\.git$/i, "")
  const parts = path.split("/")
  if (parts.length < 2 || (github && parts.length !== 2) ||
      parts.some(p => !/^[a-z0-9_.-]+$/i.test(p) || p === "." || p === "..")) return
  return {
    platform: github ? "GitHub" : "GitLab", path,
    url: `https://${match[1].toLowerCase()}/${path}`,
    api: github ? `https://api.github.com/repos/${path}` : `https://gitlab.com/api/v4/projects/${encodeURIComponent(path)}`,
  }
}

export function cleanText(value: unknown, limit: number): string {
  if (typeof value !== "string") return ""
  return value.slice(0, limit).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, " ").trim()
}

export function isCandidate(item: { name: string; description: string; keywords: string[] }): boolean {
  if (!isPackageName(item.name) || /-(linux|darwin|win32|android|freebsd)-(x64|arm64|ia32|arm|musl)/i.test(item.name)) return false
  if (/not a functional release|bootstrap placeholder|^reserved package|reserved name/i.test(item.description)) return false
  const tags = item.keywords
  if (tags.includes("opencode-plugin") || tags.includes("opencode-gui")) return true
  const text = `${item.name} ${item.description}`
  return /opencode/i.test(text) && (/plugin|extension|插件|扩展/i.test(text) || tags.includes("plugin"))
}

// 过滤官方内置/占位包：这些不是可安装的第三方插件
export function isOfficialPackage(name: string, description: string): boolean {
  // 官方 scope
  if (name.startsWith("@opencode/") || name.startsWith("@opencode-ai/")) return true
  // 官方保留/引导占位包（只匹配明确的占位描述，避免误伤正常插件）
  const d = description.toLowerCase()
  if (
    d.includes("not a functional release") ||
    d.includes("bootstrap placeholder") ||
    d.startsWith("reserved package") ||
    d.includes("reserved name")
  ) {
    return true
  }
  return false
}

// 把 npm 的 repo/homepage 链接规范成可打开的 http(s) 地址；不可用返回 ""
function normalizeHttpUrl(input: unknown): string {
  if (typeof input !== "string") return ""
  let s = input.trim()
  if (!s) return ""
  if (s.startsWith("git+")) s = s.slice(4)
  if (s.startsWith("git@github.com:")) s = "https://github.com/" + s.slice("git@github.com:".length)
  if (s.endsWith(".git")) s = s.slice(0, -4)
  return webUrl(s)
}

// 把过滤后的 npm 搜索接口响应转成 MarketItem；远程搜索与全量同步共用
export function parseSearchObjects(objects: any[]): MarketItem[] {
  const out: MarketItem[] = []
  for (const o of objects ?? []) {
    const p = o?.package ?? {}
    const name = typeof p.name === "string" ? p.name : ""
    const description = cleanText(p.description, 700)
    const keywords = Array.isArray(p.keywords) ? p.keywords.slice(0, 20).map((k: unknown) => cleanText(k, 40)).filter(Boolean) : []
    if (!isCandidate({ name, description, keywords }) || !isRelease(p.version)) continue
    out.push({
      name,
      version: typeof p.version === "string" ? p.version : "",
      description,
      weeklyDownloads: Number.isFinite(o.downloads?.weekly) ? Math.max(0, o.downloads.weekly) : 0,
      updated: typeof p.date === "string" ? p.date : "",
      keywords,
      url: `https://www.npmjs.com/package/${name}`,
      publisher: cleanText(p.publisher?.username, 80),
      repository: normalizeHttpUrl(p.links?.repository),
      homepage: normalizeHttpUrl(p.links?.homepage),
      license: cleanText(p.license, 80),
    })
  }
  return out
}

export function validCached(item: MarketItem): boolean {
  return !!item && typeof item.description === "string" && typeof item.publisher === "string" &&
    typeof item.updated === "string" && Number.isFinite(item.weeklyDownloads) && Array.isArray(item.keywords) &&
    item.keywords.every((k) => typeof k === "string") && isRelease(item.version) && isCandidate(item)
}
