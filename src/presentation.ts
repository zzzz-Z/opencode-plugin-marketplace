const AVATARS = [
  "avatar-orange",
  "avatar-yellow",
  "avatar-cyan",
  "avatar-green",
  "avatar-red",
  "avatar-pink",
  "avatar-blue",
  "avatar-purple",
] as const

export const TITLE = Object.freeze({ size: 13, weight: "semibold", color: "text-strong", truncate: true })
export const MUTED = Object.freeze({ size: 11, color: "text-weak", truncate: true })
export const DESC = Object.freeze({ size: 12, color: "text-weak", maxLines: 2, wrap: true })
export const DESC_ZH = Object.freeze({ size: 12, color: "text-base", maxLines: 2, wrap: true })
export const DESC_FULL = Object.freeze({ size: 12, color: "text-base", wrap: true, lineHeight: 18 })
export const HEADER = Object.freeze({
  direction: "col",
  w: "full",
  px: 12,
  py: 10,
  gap: 8,
  fill: "bg-weak",
  border: "border-weak",
  borderWidth: 1,
})
export const CARD = Object.freeze({
  direction: "row",
  w: "full",
  gap: 10,
  px: 10,
  py: 10,
  fill: "surface-1",
  border: "border-weak",
  borderWidth: 1,
  radius: 10,
  hover: "surface-hover",
})

export function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}m`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

export function formatDate(iso: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
  return d.toISOString().slice(0, 10)
}

export function formatTime(ts: number): string {
  if (!ts) return ""
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
}

export function avatarColor(name: string): (typeof AVATARS)[number] {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0
  return AVATARS[h % AVATARS.length]
}

export function initial(name: string): string {
  const bare = name.split("/").pop()!.replace(/^opencode-(plugin-)?/i, "") || name
  return (bare[0] ?? "?").toUpperCase()
}

// 响应式断点：统一在这里判断，避免散落硬编码
export function layoutMode(props: any): { narrow: boolean; wide: boolean; cols: number; width: number; compact: boolean } {
  const width = typeof props?.width === "number" ? props.width : 400
  const compact = props?.compact === true
  const placement = props?.placement
  const narrow = placement === "mobile" || compact || width < 480
  const wide = !narrow && width >= 720
  const cols = wide ? Math.min(4, Math.floor((width - 16) / 352)) : 1
  return { narrow, wide, cols, width, compact }
}
