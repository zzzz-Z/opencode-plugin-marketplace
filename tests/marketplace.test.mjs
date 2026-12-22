import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { registerHooks } from "node:module"
import { test } from "node:test"
import { isCandidate, packageNameFromTarget, starProject, webUrl } from "../src/registry.ts"

// Only the two native modules and host services are simulated. Load the shipped entry and use its UI callbacks.
const hooks = registerHooks({
  resolve(id, context, next) {
    if (id === "@opencode/plugin" || id === "@opencode/ui") {
      const code = id.endsWith("plugin") ? "export default { defineWindow: f => f }" :
        "export default new Proxy({}, {get: (_, kind) => (props, children) => ({kind, props, children})})"
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(code) }
    }
    return next(id.startsWith("./") && !id.endsWith(".ts") ? `${id}.ts` : id, context)
  },
})
const { default: setup } = await import("../src/init.ts")
hooks.deregister()

const flush = () => new Promise((resolve) => setImmediate(resolve))
const signal = () => {
  let listener
  return { Connect: (fn) => { listener = fn }, Fire: (...args) => listener?.(...args), Version: () => 1 }
}
const deferred = () => {
  let resolve
  const promise = new Promise((fn) => { resolve = fn })
  return { promise, resolve }
}
globalThis.task = {
  spawn(fn) { return fn() }, defer(fn) { return setImmediate(fn) }, delay(_, fn) { return setImmediate(fn) },
  cancel(handle) { clearImmediate(handle) }, wait: async () => 0,
}
const pkg = (target, props = {}) => ({ id: "opaque-id", source: "package", target, version: "1.0.0", state: "active", ...props })
const builtin = { source: "builtin", id: "core" }
const name = "opencode-gitlab-auth"
const latest = { ok: true, json: { name, version: "3.0.0" } }
const result = (name) => ({ package: { name, version: "1.2.3", description: "OpenCode plugin", keywords: ["opencode-plugin"] } })

async function host(options = {}) {
  let panel, command, text = ""
  const stores = options.stores || {}
  const runs = [], requests = [], dialogs = [], notices = [], opened = [], copied = []
  const editor = { Changed: signal(), KeyPressed: signal(), Version: () => 1, Text: () => text,
    SetText(value) { text = value; this.Changed.Fire() }, Focus() {} }
  const services = {
    Store: { Value(key, init) {
      const Changed = signal()
      return { Changed, Version: () => 1, Get: () => stores[key] ?? init,
        Set(value) { stores[key] = value; queueMicrotask(() => Changed.Fire(null)) } }
    } },
    Server: { IsLocal: () => !options.remote, CanWrite: () => !options.readonly, Connected: signal() },
    Servers: { Current: () => options.remote ? "remote" : "local", Changed: signal() },
    Plugins: { ListAsync: async () => options.readList?.() ?? options.list ?? [builtin] }, Layout: { Focus() {}, OpenPanel() {} },
    Toast: Object.fromEntries(["Info", "Show", "Error", "Success"].map(k => [k, (...args) => notices.push([k, ...args])])),
    App: { CliCommand: () => ({ program: "/host/cli", args: ["--prefix"] }) },
    System: { OpenExternal: url => opened.push(url), CopyText: text => copied.push(text) },
    Http: { FetchAsync: async ({ url }) => { requests.push(url); return options.fetch?.(url) ?? latest } },
    Process: { RunAsync: async (spec) => { runs.push(spec); return options.run?.(spec) ?? { ok: true } } },
    Dialog: { PromptAsync: async () => options.note, ConfirmAsync: async (spec) => { dialogs.push(spec); return options.confirm ?? false }, AlertAsync: async () => {} },
  }
  setup({ GetService: (k) => services[k], CreateSignal: signal, CreateEditor: () => editor, Disposing: signal(),
    AddPanel: p => { panel = p }, AddCommand: c => { command = c } })
  const view = { Memo: (_, __, build) => build(), Handler: fn => fn }
  function nodes() {
    const out = []
    function visit(node) {
      out.push(node)
      if (Array.isArray(node.children)) node.children.forEach(visit)
      if (node.kind === "virtualList") for (let i = 0; i < Math.min(12, node.props.count); i++) visit(node.props.renderRow(i))
    }
    visit(panel.render(view, { width: 400 }))
    return out
  }
  const button = text => nodes().find(n => n.kind === "button" && n.props.text === text)?.props
  const click = text => {
    const control = button(text)
    assert.ok(control && !control.disabled, `expected enabled button: ${text}`)
    return control.onPress()
  }
  const change = async (kind, value) => { nodes().find(n => n.kind === kind).props.onChange({ value }); await flush() }
  const search = async value => { editor.SetText(value); await flush() }
  const detail = key => nodes().find(n => n.kind === "frame" && n.props.key === key).props.onPress()
  await flush()
  await flush()
  const cards = () => nodes().filter(n => n.kind === "frame" && n.props.key).map(n => n.props.key)
  return { options, services, runs, requests, dialogs, notices, stores, opened, copied, button, click, nodes, change, search, detail, command, editor, cards }
}

test("only npm targets and web links cross host boundaries", () => {
  assert.equal(packageNameFromTarget("@org/foo@^1.2.0"), "@org/foo")
  for (const input of ["--help", "a;exit", "../foo", "file:x", "git+https://github.com/x", "@org/foo@npm:bar", "@opencode/cli", "__proto__"]) {
    assert.equal(packageNameFromTarget(input), "")
  }
  for (const url of ["javascript:x", "file:///a", "https://a@b", "https://a\\b", "https://bad\nhost"]) assert.equal(webUrl(url), "")
  assert.equal(webUrl("https://example.com/a"), "https://example.com/a")
  assert.ok(!isCandidate({ name: "unrelated", keywords: ["opencode"], description: "utility" }))
})

test("offline search, notes, favorites, private diagnostics", async () => {
  const h = await host({ stores: { notes: { [name]: "内部工具" } } })
  await h.search("内部工具 gitlab")
  h.click("☆")
  await h.change("tabs", "favorites")
  assert.deepEqual(h.stores.favorites, [name])
  h.click("诊断")
  assert.doesNotMatch(h.copied[0], /内部工具/)
  assert.equal(h.requests.length, 0)
})

test("local search handles package separators and ranks exact names ahead of scoped names", async () => {
  const h = await host()
  const list = () => h.nodes().find(n => n.kind === "virtualList").props
  const total = list().count
  for (const query of ["GitLabAuth", "git_lab.auth，认证", "git-lab auth"]) {
    await h.search(query)
    assert.deepEqual(h.cards(), [name])
  }
  assert.ok(h.nodes().some(n => n.props === `1 / ${total} 项`))
  await h.search("gitlabauth missingword")
  assert.deepEqual(h.cards(), [])
  await h.search("communityopencode")
  assert.ok(!h.cards().includes("@magpie-community/opencode-workbuddy-auth"))
  await h.search("OPENCODE-MEMORY")
  assert.equal(h.cards()[0], "opencode-memory")
  const key = list().key
  h.click("☆")
  await flush()
  assert.equal(list().key, key)
  await h.change("segmented", "downloads")
  assert.notEqual(list().key, key)
  assert.equal(h.cards()[0], "@aallam/opencode-memory")
  assert.deepEqual(h.requests, [])
})

test("scoped search includes local notes, preserves missing favorites and broadens offline", async () => {
  const local = "local-lab"
  const h = await host({ list: [{ id: local, source: "local" }],
    stores: { favorites: [local, "missing-plugin", name], notes: { [local]: "自用" } } })
  await h.change("tabs", "installed")
  await h.search("locallab 自用")
  assert.deepEqual(h.cards(), [local])
  assert.ok(h.nodes().some(n => n.props === "备注：自用"))
  await h.change("tabs", "favorites")
  assert.deepEqual(h.cards(), [local])
  assert.ok(h.nodes().some(n => n.props === "1 个收藏未收录，可能仍可用"))
  await h.search("gitlabauth")
  assert.deepEqual(h.cards(), [name])
  await h.change("select", "memory")
  assert.deepEqual(h.cards(), [])
  h.click("在全部中查找")
  await flush()
  assert.equal(h.editor.Text(), "gitlabauth")
  assert.equal(h.nodes().find(n => n.kind === "tabs").props.value, "all")
  assert.equal(h.nodes().find(n => n.kind === "select").props.value, "")
  assert.deepEqual(h.cards(), [name])
  await h.change("segmented", "updated")
  assert.ok(h.nodes().some(n => n.kind === "text" && /^发布 \d{4}-\d{2}-\d{2}$/.test(n.props)))
  assert.deepEqual(h.requests, [])
})

test("keyboard navigation waits for the current query, never opening the previous match", async () => {
  const h = await host()
  h.editor.SetText("gitlabauth")
  h.editor.KeyPressed.Fire("Mod+Enter")
  assert.equal(h.button("返回"), undefined)
  await flush()
  h.editor.KeyPressed.Fire("Mod+Enter")
  assert.ok(h.button("返回"))
  assert.ok(h.nodes().some(n => n.props === name))
})

test("the latest catalog index is used for favorite results and cleanup after a dialog", async () => {
  const gate = deferred()
  const key = "opencode-rediscovered"
  const h = await host({ stores: { favorites: [key] }, confirm: gate.promise,
    fetch: () => ({ ok: true, json: { objects: [result(key)] } }) })
  await h.change("tabs", "favorites")
  const cleaning = h.click("查看并移除")
  await h.change("tabs", "all")
  await h.click("联网搜索")
  gate.resolve(true)
  await cleaning
  await h.change("tabs", "favorites")
  assert.deepEqual(h.stores.favorites, [key])
  assert.deepEqual(h.cards(), [key])
  assert.ok(h.button("安装"))
  assert.equal(h.button("查看并移除"), undefined)
})

test("native null store events preserve note edits and favorite toggles after the next render", async () => {
  const h = await host({ note: "现场核对" })
  h.detail(name)
  await h.click("添加")
  await flush()
  assert.ok(h.nodes().some(n => n.kind === "text" && n.props === "现场核对"))
  h.click("☆ 收藏")
  await flush()
  assert.ok(h.button("★ 已收藏"))
  h.click("返回")
  await h.search("现场核对")
  await h.change("tabs", "favorites")
  assert.equal(h.button("★").pressed, true)
  h.click("★")
  await flush()
  assert.deepEqual(h.stores.favorites, [])
  assert.equal(h.button("★"), undefined)
})

test("only a confirmed install runs, using the host CLI once and verifying the new inventory", async () => {
  const gate = deferred()
  const h = await host({ confirm: gate.promise, run: () => { h.options.list = [pkg(name, { version: "3.0.0" })] } })
  await h.search(name)
  const install = h.button("安装")
  const running = install.onPress()
  await flush()
  await install.onPress()
  assert.match(h.dialogs[0].body, /npm 最新 v3.0.0/)
  assert.equal(h.dialogs.length, 1)
  assert.equal(h.runs.length, 0)
  gate.resolve(true)
  await running
  await flush()
  assert.deepEqual(h.runs.map(r => [r.program, r.args]), [["/host/cli", ["--prefix", "plugin", "add", name]]])
  assert.equal(h.notices.at(-1)[0], "Success")
  assert.deepEqual(h.stores["installed-cache"], [name])
})

test("install follows nonempty stale inventories through reconnect, then refreshes details and the installed tab", async () => {
  const installed = pkg(name, { version: "3.0.0" })
  const snapshots = [[builtin], [], [builtin], [installed]]
  const h = await host({ confirm: true, run: () => {
    h.services.Server.Connected.Fire()
    h.options.readList = () => snapshots.shift() ?? [installed]
  } })
  h.detail(name)
  await h.click("安装")
  await flush()
  assert.equal(h.runs.length, 1)
  assert.ok(h.button("卸载"))
  assert.equal(h.button("安装"), undefined)
  assert.deepEqual(h.stores["installed-cache"], [name])
  assert.equal(h.notices.at(-1)[0], "Success")
  h.click("返回")
  await h.change("tabs", "installed")
  assert.ok(h.nodes().some(n => n.kind === "frame" && n.props.key === name))
})

test("update and removal retry stale snapshots without repeating the CLI", async () => {
  const old = pkg(name, { outdated: true })
  const updated = pkg(name, { version: "3.0.0", outdated: false })
  const snapshots = [[old], [old], [{ ...updated, updating: true }], [updated], [updated], [builtin]]
  const h = await host({ confirm: true, readList: () => snapshots.shift() })
  h.detail(name)
  await h.click("更新")
  assert.equal(h.notices.at(-1)[0], "Success")
  assert.equal(h.button("更新"), undefined)
  await h.click("卸载")
  assert.equal(h.notices.at(-1)[0], "Success")
  assert.ok(h.button("安装"))
  assert.deepEqual(h.runs.map(r => r.args.at(-2)), ["update", "remove"])
  assert.equal(snapshots.length, 0)
})

test("post-install checks stop on server change and never confirm stale results", async () => {
  const gate = deferred()
  const h = await host({ confirm: true, run: () => { h.options.readList = () => gate.promise } })
  await h.search(name)
  const installing = h.click("安装")
  await flush()
  h.options.remote = true
  h.services.Servers.Changed.Fire()
  gate.resolve([pkg(name, { version: "3.0.0" })])
  await installing
  assert.deepEqual(h.stores["installed-cache"], [])
  assert.equal(h.button("安装").disabled, true)
  assert.ok(!h.notices.some(n => n[0] === "Success"))
})

test("a stale server has a bounded automatic retry window without false success", async () => {
  let calls = 0
  const h = await host({ confirm: true, readList: () => { calls++; return [builtin] } })
  await h.search(name)
  await h.click("安装")
  assert.ok(calls > 3 && calls < 15)
  assert.equal(h.notices.at(-1)[0], "Info")
  assert.equal(h.runs.length, 1)
})

test("cancel, deprecated package, metadata mismatch and server switch never run CLI", async () => {
  for (const res of [latest, { ok: false, status: 404 }, { ok: true, json: { ...latest.json, deprecated: "old" } },
    { ok: true, json: { ...latest.json, name: "other" } }]) {
    const h = await host({ fetch: () => res, confirm: res !== latest })
    await h.search(name)
    await h.click("安装")
    assert.equal(h.runs.length, 0)
    assert.equal(h.dialogs.length, res === latest ? 1 : 0)
  }
  const gate = deferred()
  const h = await host({ confirm: gate.promise })
  await h.search(name)
  const running = h.click("安装")
  await flush()
  h.options.remote = true
  h.services.Servers.Changed.Fire()
  gate.resolve(true)
  await running
  assert.equal(h.runs.length, 0)
})

test("local, cached, remote and unknown sources have no destructive actions or implicit registry requests", async () => {
  for (const list of [[{ id: name, source: "local" }], [], [{ id: name, source: "sdk" }]]) {
    const h = await host({ list, stores: { "installed-cache": [name] } })
    await h.change("tabs", "installed")
    h.detail(name)
    for (const action of ["安装", "卸载", "更新", "联网加载", "在 npm 打开", "查看 Star"]) assert.equal(h.button(action), undefined)
    assert.equal(h.requests.length, 0)
  }
  const remote = await host({ remote: true })
  assert.equal(remote.button("安装").disabled, true)
})

test("bulk updates are scoped, failures retained and removal uses the exact configured target", async () => {
  const list = [pkg("@org/alpha@latest", { outdated: true }), pkg("beta", { outdated: true, state: "failed" }),
    pkg("pinned@1.0.0", { outdated: true }), pkg("busy", { outdated: true, updating: true }), { id: "private", source: "local", outdated: true }]
  const h = await host({ list, confirm: true, run: spec => ({ ok: spec.args.at(-1) !== "beta", stderr: "failed" }) })
  await h.change("tabs", "installed")
  await h.click("全部更新 (2)")
  assert.deepEqual(h.runs.map(r => r.args.slice(-2)), [["update", "@org/alpha@latest"], ["update", "beta"]])
  assert.match(h.notices.at(-1)[1].description, /beta/)
  await flush()
  h.detail("pinned")
  await h.click("卸载")
  assert.deepEqual(h.runs.at(-1).args.slice(-2), ["remove", "pinned@1.0.0"])
  assert.equal(h.notices.at(-1)[0], "Info")
})

test("a server switch during a bulk update blocks the second command", async () => {
  const list = [pkg("alpha", { outdated: true }), pkg("beta", { outdated: true })]
  const h = await host({ list, confirm: true, run: () => {
    h.options.remote = true
    h.services.Servers.Changed.Fire()
    h.services.Server.Connected.Fire()
  } })
  await h.change("tabs", "installed")
  await h.click("全部更新 (2)")
  await flush()
  assert.deepEqual(h.runs.map(r => r.args.at(-1)), ["alpha"])
  assert.equal(h.button("全部更新 (2)"), undefined)
  assert.ok(!h.notices.some(n => n[0] === "Success"))
})

test("a local and npm target with the same name are read-only in either order", async () => {
  const local = { id: name, source: "local" }
  const npm = pkg(name, { outdated: true })
  for (const list of [[local, npm], [npm, local]]) {
    const h = await host({ list, confirm: true })
    await h.change("tabs", "installed")
    h.detail(name)
    for (const action of ["更新", "卸载", "安装", "查看 Star"]) assert.equal(h.button(action), undefined)
    assert.deepEqual(h.runs, [])
  }
})

test("catalog changes and leaving detail do not interrupt an ongoing inventory check", async () => {
  const gate = deferred()
  const h = await host({ confirm: true, run: () => { h.options.readList = () => gate.promise } })
  h.detail(name)
  const adding = h.click("安装")
  await flush()
  h.click("返回")
  h.options.fetch = () => ({ ok: true, json: { objects: [result(name)] } })
  h.click("同步目录")
  await flush()
  await h.change("tabs", "installed")
  gate.resolve([pkg(name, { version: "3.0.0" })])
  await adding
  await flush()
  assert.equal(h.runs.length, 1)
  assert.equal(h.notices.at(-1)[0], "Success")
  h.detail(name)
  assert.ok(h.button("卸载"))
})

test("invalid search response preserves cache, obsolete requests cannot replace newer results", async () => {
  const pending = deferred()
  const h = await host({ fetch: () => pending.promise })
  const old = h.click("联网搜索")
  await flush()
  await h.search("newer")
  h.options.fetch = () => ({ ok: true, json: { objects: [result("newer"), result("--help")] } })
  await h.click("联网搜索")
  pending.resolve({ ok: true, json: { objects: [result("older")] } })
  await old
  h.options.fetch = () => ({ ok: true, json: {} })
  await h.click("联网搜索")
  assert.deepEqual(h.stores["search-cache"].items.map(i => i.name), ["newer"])
  assert.ok(h.button("重试"))
})

test("README block and header share one request and the whole block retries failures", async () => {
  const gate = deferred()
  const h = await host({ fetch: () => gate.promise })
  h.detail(name)
  const block = () => h.nodes().find(n => n.props?.key === "marketplace-readme-load").props
  const header = h.button("联网加载")
  const reading = block().onPress()
  await header.onPress()
  assert.equal(h.requests.length, 1)
  gate.resolve({ ok: false, status: 429 })
  await reading
  assert.equal(block().role, "button")
  h.options.fetch = () => ({ ok: true, json: { name, readme: "From npm" } })
  await block().onPress()
  assert.equal(h.nodes().find(n => n.kind === "markdown").props.source, "From npm")
  assert.equal(h.requests.length, 2)
})

test("Star queries only use supported public API paths", () => {
  for (const repo of ["git@github.com:org/repo.git", "git+ssh://git@github.com/org/repo.git", "https://github.com/org/repo/tree/main/foo", "github:org/repo"]) {
    assert.equal(starProject(repo).api, "https://api.github.com/repos/org/repo")
  }
  assert.equal(starProject("git+https://gitlab.com/org/team/repo.git").api, "https://gitlab.com/api/v4/projects/org%2Fteam%2Frepo")
  for (const repo of [null, "file:///a/b", "https://github.com.fake.org/a/b", "https://github.com@evil.com/a/b", "https://github.com/a/..", "https://github.com/a/%2f", "https://github.com/a/b/other"]) {
    assert.equal(starProject(repo), undefined)
  }
})

test("seed packages resolve GitHub Stars on demand, cache zero on cards and refresh", async () => {
  const key = "@magpie-community/opencode-workbuddy-auth"
  let count = 0
  const h = await host({ fetch: url => url.includes("npmjs.org") ?
    { ok: true, json: { name: key, repository: { url: "git+https://github.com/org/repo.git" } } } :
    { ok: true, json: { full_name: "Org/Repo", stargazers_count: count } } })
  h.detail(key)
  assert.deepEqual(h.requests, [])
  await h.click("查看 Star")
  assert.deepEqual(h.requests, ["https://registry.npmjs.org/@magpie-community%2fopencode-workbuddy-auth/latest", "https://api.github.com/repos/org/repo"])
  h.click("打开项目")
  assert.deepEqual(h.opened, ["https://github.com/org/repo"])
  h.click("返回")
  assert.ok(h.nodes().some(n => n.kind === "text" && n.props.endsWith("0 Star")))
  h.detail(key)
  assert.equal(h.requests.length, 2)
  count = 3210
  await h.click("刷新 Star")
  assert.ok(h.nodes().some(n => n.props?.text === "GitHub ★ 3210"))
})

test("GitLab Stars use the catalog repository and retain validated counts across failures", async () => {
  const item = { ...result(name).package, publisher: "test", weeklyDownloads: 1000000, updated: "", url: "https://www.npmjs.com/package/" + name, repository: "https://gitlab.com/org/repo" }
  const h = await host({ stores: { "search-cache": { items: [item] } }, fetch: () => ({ ok: false, status: 429 }) })
  h.detail(name)
  await h.click("查看 Star")
  assert.deepEqual(h.requests, ["https://gitlab.com/api/v4/projects/org%2Frepo"])
  h.options.fetch = () => ({ ok: true, json: { path_with_namespace: "org/repo", star_count: 13 } })
  await h.click("重试 Star")
  h.options.fetch = () => ({ ok: true, json: { path_with_namespace: "org/other", star_count: 85 } })
  await h.click("刷新 Star")
  assert.ok(h.button("重试 Star"))
  assert.ok(h.nodes().some(n => n.props?.text === "GitLab ★ 13"))
})

test("leaving a detail cancels Star lookup before the second request", async () => {
  const gate = deferred()
  const h = await host({ fetch: () => gate.promise })
  h.detail(name)
  const running = h.click("查看 Star")
  assert.ok(h.button("查看 Star").disabled)
  h.click("返回")
  h.detail("opencode-poe-auth")
  gate.resolve({ ok: true, json: { name, repository: "https://github.com/org/repo" } })
  await running
  assert.equal(h.requests.length, 1)
  assert.equal(h.button("查看 Star").disabled, false)
})

test("late README cannot replace current detail and errors can be retried", async () => {
  const old = deferred()
  const h = await host({ fetch: () => old.promise })
  h.detail(name)
  const running = h.click("联网加载")
  h.click("返回")
  h.detail("opencode-poe-auth")
  h.options.fetch = () => ({ ok: false, status: 429 })
  await h.click("联网加载")
  h.options.fetch = () => ({ ok: true, json: { name: "opencode-poe-auth", readme: "new" } })
  await h.click("重试")
  old.resolve({ ok: true, json: { name, readme: "old" } })
  await running
  const md = h.nodes().find(n => n.kind === "markdown").props
  assert.equal(md.source, "new")
  md.onLink({ href: "file:///x" })
  assert.deepEqual(h.opened, [])
})

test("manual sync can stop and be restarted; stored results survive another launch", async () => {
  const pending = deferred()
  const h = await host({ fetch: () => pending.promise })
  h.click("同步目录")
  h.click("停止同步")
  pending.resolve({ ok: true, json: { objects: [result("stopped")] } })
  await flush()
  assert.equal(h.requests.length, 1)
  h.options.fetch = () => ({ ok: true, json: { objects: [result("synced")] } })
  h.click("同步目录")
  await flush()
  assert.equal(h.stores["catalog-meta"].complete, true)
  const fresh = await host({ stores: h.stores })
  await fresh.search("synced")
  fresh.detail("synced")
  assert.equal(fresh.requests.length, 0)
})

test("cold server inventory recovers, read-only services block every mutation", async () => {
  let calls = 0
  const h = await host({ readList: () => ++calls === 1 ? [] : [pkg(name, { outdated: true })], readonly: true, confirm: true })
  assert.equal(calls, 2)
  await h.change("tabs", "installed")
  assert.equal(h.button("全部更新 (1)").disabled, true)
  h.detail(name)
  for (const label of ["更新", "卸载"]) {
    assert.equal(h.button(label).disabled, true)
    await h.button(label).onPress()
  }
  assert.equal(h.runs.length, 0)
})

test("cleanup preserves favorites added from another window while the dialog was open", async () => {
  const gate = deferred()
  const h = await host({ stores: { favorites: ["unlisted"] }, confirm: gate.promise })
  await h.change("tabs", "favorites")
  const cleaning = h.click("查看并移除")
  h.stores.favorites = ["unlisted", "also-unlisted", name]
  gate.resolve(true)
  await cleaning
  assert.deepEqual(h.stores.favorites, ["also-unlisted", name])
})

test("partial cache is merged once by name even across repeated syncs and reloads", async () => {
  const entry = { ...result(name).package, publisher: "test", weeklyDownloads: 120, updated: "", url: "https://www.npmjs.com/package/" + name }
  const stores = { "catalog-meta": { version: 2, chunkCount: 1, complete: false, syncedAt: 0 }, "catalog-0": [entry, entry] }
  const fetch = () => ({ ok: true, json: { objects: [result(name), result(name)] } })
  for (let i = 0; i < 2; i++) {
    const h = await host({ stores, fetch })
    h.click("同步目录")
    await flush()
    const meta = stores["catalog-meta"]
    assert.equal(meta.complete, true)
    const items = Array.from({ length: meta.chunkCount }, (_, i) => stores[`catalog-${i}`]).flat()
    assert.equal(items.filter(it => it.name === name).length, 1)
    assert.equal(new Set(items.map(it => it.name)).size, meta.count)
  }
})

test("remote public catalog remains browsable without implicit fetches or leaking a prior local detail", async () => {
  const h = await host({ list: [{ id: name, source: "local" }] })
  h.detail(name)
  h.options.remote = true
  h.services.Servers.Changed.Fire()
  await flush()
  assert.equal(h.button("返回"), undefined)
  h.detail(name)
  assert.equal(h.requests.length, 0)
  assert.equal(h.button("安装").disabled, true)
  await h.click("联网加载")
  assert.deepEqual(h.requests, [`https://registry.npmjs.org/${name}`])
})

test("manifest, package and diagnostic versions agree", () => {
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
  const { version, files } = JSON.parse(read("package.json"))
  assert.ok(read("plugin.toml").includes(`version = "${version}"`))
  assert.ok(read("src/constants.ts").includes(`PLUGIN_VERSION = "${version}"`))
  assert.ok(read("plugin.toml").includes('entry = "src/init.ts"'))
  for (const file of files) assert.ok(read(file).length)
})
