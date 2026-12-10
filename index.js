// dsh-gadget — 会话级工具开关 / 指令透视 / 摘要手记 / 构想淬炼（Host 半侧）
//
// 目标：让用户在某个会话里自己决定「这一轮对话中，模型能用哪些工具」。
//
// 机制：
//   1. `ctx.tools.restrict({ allow })` 是 DSH 已有的按 agent 遮罩 API：只有
//      在 agent 作用域上下文（agent.ctx）里调用才会只影响该 agent。遮罩会从
//      模型可见的 schema 集合、PTC 绑定与执行集合里同时移除工具，因此隐藏的
//      工具既不进提示词，也无法被调用（返回 UNKNOWN_TOOL）。
//   2. 本插件按 sessionId 记住「被关闭的工具名」，在 agent 创建时、以及工具
//      注册表变化（MCP 服务器晚到、插件热插拔）时重新计算 allow 掩码并重装。
//   3. 浏览器半侧（lib/client.js）通过本文件注册的 HTTP 路由读取/写入选择；
//      路由挂在框架自带的 webServer 上，页面与它是同源（桌面外壳会带 cookie
//      转发），因此不需要额外的鉴权通道。
//
// 语义说明：只记「关闭」集合而不是「开启」集合，这样后到的工具默认可用，
// 新增 MCP 工具不会被悄悄藏起来。

import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  MAIN_ZONE,
  TITLE_LIMIT,
  activeZone,
  allocateNote,
  clip,
  createZone,
  findNoteZone,
  hasMeta,
  listNotes,
  moveNote,
  oneLine,
  readNote,
  removeNote,
  removeZoneDeep,
  renameZone,
  // [NEW refine-prompt] 四档提示词存在会话自己的 meta.json 里。
  readRefinePrompts,
  setActiveZone,
  setRefinePrompt,
  setZoneDesc,
  writeNote,
  zoneDescs,
  zoneSummary,
} from './lib/memory.js'
import { parseUsageNote, seedUsageNote } from './lib/usage-note.js'

export const name = 'dsh-gadget'

/** Cordis：这两个服务不存在时插件不激活。 */
export const inject = ['tools', 'agents']

/** 浏览器半侧使用的路由（同源，精确匹配）。 */
export const ROUTE = '/gadget/state'

/** [NEW prompt-source] 系统提示词来源的只读路由。 */
export const PROMPT_ROUTE = '/gadget/prompts'

/** [NEW notes-ui] 摘要手记的浏览/管理路由：GET 列表，POST 动作。 */
export const NOTES_ROUTE = '/gadget/notes'

/** [NEW refine] 构想淬炼的生成路由。 */
export const REFINE_ROUTE = '/gadget/refine'

/**
 * [NEW refine] 滑块的四档「方向」，每档自带一段**独立的 system 提示词**。
 * 淬炼调用的上下文完全由这里和三块注入组成，不经过 DSH 的系统提示词装配。
 */
// [NEW refine-prompt] 自定义提示词上限：按码点截，够长又不至于把上下文撑爆。
const REFINE_PROMPT_LIMIT = 8000

export const REFINE_DIRECTIONS = [
  {
    id: 'restructure',
    label: '编排重构',
    hint: '推翻原有顺序，按逻辑重新搭骨架，必要时换体裁',
    prompt: `不要在原结构上修补：先判断核心论点与支撑关系，再从零搭建骨架——可以换叙事顺序（结论先行/时间线/问题-方案/因果链），拆段、并段、加小标题、改成列表或表格。原结构不合理就直接废弃。保留全部原意与关键点，不新增信息。篇幅不超过原文的 1.5 倍。
只输出改写后的正文：不要复述或评论草稿，不要解释你做了什么，不要加总标题、前言或代码围栏。保持原文语言。`,
  },
  {
    id: 'expand',
    label: '要素补齐',
    hint: '补出省略的主语、默认的适用范围、隐含前提和边界，不编事实',
    prompt: `把省略的要素补出来：主语宾语、默认的适用范围、隐含的前提与时间、指代对象、成立条件与边界；必要时补一句必要背景。不得编造事实、数据、引文；篇幅不超过原文的 2 倍。
只输出改写后的正文：不要复述或评论草稿，不要解释你做了什么，不要加总标题、前言或代码围栏。保持原文语言。`,
  },
  {
    id: 'clarify',
    label: '冲突消解',
    hint: '把所有歧义、省略、指代不明全部展开写死，不让读者猜',
    prompt: `把含糊处写死：补全主语宾语、展开代词指代、拆开省略成分、把模糊量词换成能判定的说法、把隐含前提摆到明面上；前后矛盾时保留更合理的一版。只能基于原文推断，推断处标注「推测」。篇幅不超过原文的 1.5 倍。
只输出改写后的正文：不要复述或评论草稿，不要解释你做了什么，不要加总标题、前言或代码围栏。保持原文语言。`,
  },
  {
    id: 'tighten',
    label: '瘦身剪裁',
    hint: '砍到只剩骨架：删句、并句、去修饰，能短一半就短一半',
    prompt: `把草稿砍到只剩骨架：删重复、铺垫、客套和可删限定词，合并可合并的句子。篇幅不超过原文一半。只删不增，不改事实与数字。只输出改写后的正文，不复述或评论草稿，不解释，不加总标题、前言或代码围栏。保持原文语言。`,
  },
]
// [NEW refine-prompt] 给每档补上下标：页面「提示词」模式按档位读写覆盖，服务端也按同一下标校验。
REFINE_DIRECTIONS.forEach((direction, index) => {
  direction.index = index
})

/** 请求体上限，避免误传大文件。 */
const MAX_BODY_BYTES = 64 * 1024

/** 工具名长度上限（防止脏状态文件把 restrict 撑爆）。 */
const MAX_NAME_LENGTH = 200

/** 最多给多少个会话留提示词快照 / agent 引用（只用于只读页面）。 */
const MAX_PROMPT_SESSIONS = 32

/** [NEW tool-profiles] 方案名上限与方案数量上限。 */
const MAX_PROFILE_NAME_LENGTH = 40
const MAX_TOOL_PROFILES = 50

/**
 * 模型可调用的开关工具名；它自己永远不会被关掉，否则唯一的 headless 入口就没了。
 * [MOD gadget-tool] 从 tool_switch 改名成 gadget_tool，和记忆工具 gadget_* 同一前缀。
 */
const SWITCH_TOOL_NAME = 'gadget_tool'

// ---------------------------------------------------------------------------
// 分组规则：先按内置能力分类，MCP 工具按服务器单独成组，认不出来的再按
// 名字前缀兜底（community 插件通常用 <产物>_<动作> 命名，例如 x_post、
// comfyui_run），这样 300+ 个工具也不会挤进一个「其他」。
// ---------------------------------------------------------------------------

// [MOD groups] 分组重排：BillionContext 单独成组放最前 + 任务编排组收纳子代理/workflow/
// 团队工具 + 修正 wait_agent 落单。原来的顺序是「按能力从底层到高层」，但实测
// groupOf() 的前缀兜底会把没命中正则的工具拆成 acp / search / team / wait 等
// 碎片组，用起来反而找不到。现在按「用户改这个开关时真正在意的边界」重排。
const CORE_GROUPS = [
  // BillionContext 的上下文管理工具：默认全关最有价值的一组，放最前面。
  {
    id: 'acp',
    label: 'BillionContext',
    order: 11,
    test: (name) =>
      /^(compress|decompress|acp_status|acp_cache|acp_read_original_image|search_context)$/.test(name),
  },
  {
    id: 'session',
    label: '会话与计划',
    order: 1,
    test: (name) =>
      /^(todo_write|create_goal|get_goal|update_goal|ask_user_question|present|skill|exit_plan_mode)$/.test(name) ||
      /^schedule_/.test(name),
  },
  { id: 'shell', label: '终端与执行', order: 2, test: (name) => /^(pwsh|bash|run_code|shell|terminal|exec)$/.test(name) || /^job_/.test(name) },
  {
    id: 'fs',
    label: '文件与检索',
    order: 3,
    test: (name) =>
      /^(read|write|edit|glob|grep|read_image|read_animation)$/.test(name) ||
      /^(ls|list_dir|list_files|move|copy|remove|mkdir)/.test(name) ||
      name === 'load_workspace_dependencies',
  },
  { id: 'web', label: '网络检索', order: 4, test: (name) => /^(web_search|web_fetch)$/.test(name) },
  // [MOD groups] 子代理一组：补上 wait_agent / team_* 与 workflow。
  {
    id: 'agent',
    label: '子代理与编排',
    order: 5,
    test: (name) =>
      /^(subagent|subagent_fork|send_message|list_agents|wait_agent|interrupt_agent|workflow)$/.test(name) ||
      /^list_subagent_/.test(name) ||
      /^team_/.test(name),
  },
  { id: 'office', label: '文档与演示', order: 6, test: (name) => /^(office_|ppt)/.test(name) },
  { id: 'media', label: '图像与音视频', order: 7, test: (name) => /^(comfyui_|image_generate)/.test(name) },
  {
    id: 'mcp-resource',
    label: 'MCP 资源',
    order: 8,
    test: (name) => /^(list_mcp_resource|list_mcp_resources|list_mcp_resource_templates|read_mcp_resource)$/.test(name),
  },
  { id: 'social', label: '社交与发布', order: 9, test: (name) => /^x_(post|delete|search|timeline|thread|status|probe)$/.test(name) },
  {
    id: 'toolchain',
    label: '工具链与维护',
    order: 10,
    // [MOD groups] 只留「维护类」工具；gadget_* 已单列成 gadget 组。
    test: (name) =>
      /^(purge_|install_local_workbench|plugin_manager|working_directory|gain_qq_tools|ops_|tool_switch)$/.test(
        name,
      ),
  },
  {
    id: 'gadget',
    label: 'gadget',
    order: 12,
    // [MOD groups] 本插件的工具（含不可关闭的 gadget_tool）单独成组。
    // 注意：这里仍按名字前缀硬编码——DSH 的 tools 注册表只按名字存全局层，
    // 注册项只有 { definition, when }，没有「注册者插件」信息，做不到按插件自动分组。
    test: (name) => /^gadget_/.test(name),
  },
]

const MCP_PATTERN = /^mcp__([A-Za-z0-9_.-]+)__/

/** 把工具名归到一个分组。 */
function groupOf(name) {
  const mcp = MCP_PATTERN.exec(name)
  if (mcp !== null) {
    const server = mcp[1]
    return { id: `mcp:${server}`, label: `${server} · MCP`, order: 100, tool: name.slice(mcp[0].length) }
  }
  for (const group of CORE_GROUPS) {
    if (group.test(name)) return { id: group.id, label: group.label, order: group.order, tool: name }
  }
  const underscore = name.indexOf('_')
  if (underscore > 0) {
    const prefix = name.slice(0, underscore)
    return { id: `x:${prefix}`, label: prefix, order: 800, tool: name }
  }
  return { id: 'other', label: '其他', order: 900, tool: name }
}

// ---------------------------------------------------------------------------
// 选择持久化：~/.dsh/dsh-gadget/state.json
// 旧版（包名还叫 dsh-tool-switch 时）在 ~/.dsh-tool-switch/state.json，启动时若新文件不存在会自动搬一次
// ---------------------------------------------------------------------------

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

/**
 * [MOD state-dir] 旧版状态在 ~/.dsh-tool-switch/state.json（只认这个历史目录，别改），现在收进
 * ~/.dsh/dsh-gadget/state.json（跟 dsh-pet、dsh-market 同级）。
 * 只在新文件不存在时搬一次；旧文件保留，确认无误后可自行删除。
 */
function migrateLegacyState(stateFile) {
  try {
    if (fs.existsSync(stateFile)) return
    const legacy = path.join(os.homedir(), '.dsh-tool-switch', 'state.json')
    if (!fs.existsSync(legacy)) return
    const data = readJson(legacy, undefined)
    if (data === null || typeof data !== 'object') return
    fs.mkdirSync(path.dirname(stateFile), { recursive: true })
    fs.writeFileSync(stateFile, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  } catch {
    /* 迁移失败按空状态跑，不影响本次运行 */
  }
}

function sessionIdOf(agent) {
  const sessionId = agent?.session?.id ?? agent?.id
  return typeof sessionId === 'string' ? sessionId : undefined
}

// ---------------------------------------------------------------------------
// 记忆工具共用的小工具。
// ---------------------------------------------------------------------------

/** 单次 ingest 返回的正文上限，防止把整段历史灌进上下文。 */
const MAX_INGEST_CHARS = 20000

/** [NEW refine] 草稿一次最多喂多少字；超出截断，避免一次请求过重。 */
const MAX_REFINE_CHARS = 8000

/** 第一个冒号（半角/全角）或换行的位置，取最早的一个；都没有返回 -1。 */
function noteSeparator(text) {
  const raw = String(text ?? '')
  let index = -1
  for (const mark of [':', '：', '\n']) {
    const found = raw.indexOf(mark)
    if (found >= 0 && (index < 0 || found < index)) index = found
  }
  return index
}

/** 手记时间：本地 MM-DD HH:MM；时间缺失/非法时返回空串。 */
function noteTime(iso) {
  const date = new Date(String(iso ?? ''))
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 自定义提示词正文上限；超出按码点截断。 */
const MAX_CUSTOM_PROMPT_CHARS = 4000

/**
 * 自定义提示词的注入消息：包成 <system-reminder>，和 AGENTS.md 同级（都是
 * user 消息），并且在「注入消息」页里可以单独认出来。
 */
function createCustomPromptMessage(text) {
  return {
    role: 'user',
    content: [{ type: 'text', text: `<system-reminder>\n${text}\n</system-reminder>` }],
    source: { kind: 'gadget-custom-prompt', form: 'notice' },
    id: randomUUID(),
  }
}

// [MOD m21284] createReminderMessage 已删除：自动提醒整条移除（和自定义提示词功能重叠）。
class SelectionStore {
  constructor(file) {
    this.file = file
    const loaded = readJson(file, undefined)
    this.data =
      loaded !== null && typeof loaded === 'object' && typeof loaded.sessions === 'object' && loaded.sessions !== null
        ? loaded
        : { version: 1, sessions: {} }
    if (this.data.version !== 1) this.data.version = 1
  }

  /** 该会话被关闭的工具名集合。 */
  disabled(sessionId) {
    const entry = this.data.sessions[sessionId]
    const list = Array.isArray(entry?.disabled) ? entry.disabled : []
    const result = new Set()
    for (const name of list) {
      if (typeof name !== 'string') continue
      if (name.length === 0 || name.length > MAX_NAME_LENGTH) continue
      result.add(name)
    }
    return result
  }

  /** 覆盖该会话的关闭集合；空集合等于「全部启用」。 */
  set(sessionId, disabled) {
    const cleaned = new Set()
    for (const name of disabled) {
      if (typeof name !== 'string') continue
      if (name.length === 0 || name.length > MAX_NAME_LENGTH) continue
      cleaned.add(name)
    }
    const list = [...cleaned].sort()
    if (list.length === 0) delete this.data.sessions[sessionId]
    else this.data.sessions[sessionId] = { disabled: list, updatedAt: new Date().toISOString() }
    this.flush()
    return cleaned
  }

  flush() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8')
    } catch {
      /* 持久化失败不影响本次运行内的效果 */
    }
  }

  /** [NEW global-settings] 工具窗口宽度：全局一项，不属于某个会话。 */
  windowWidth(fallback = 440) {
    const value = Number(this.data.settings?.windowWidth ?? fallback)
    return Number.isFinite(value) ? Math.min(1500, Math.max(320, Math.round(value))) : fallback
  }

  setWindowWidth(value) {
    const number = Number(value)
    if (!Number.isFinite(number)) return null
    const clamped = Math.min(1500, Math.max(320, Math.round(number)))
    this.data.settings = { ...(this.data.settings ?? {}), windowWidth: clamped }
    this.flush()
    return clamped
  }

  /** [NEW global-settings] 工具窗口高度：与宽度一起存进 settings，运行时可改。 */
  windowHeight(fallback = 480) {
    const value = Number(this.data.settings?.windowHeight ?? fallback)
    return Number.isFinite(value) ? Math.min(1000, Math.max(240, Math.round(value))) : fallback
  }

  setWindowHeight(value) {
    const number = Number(value)
    if (!Number.isFinite(number)) return null
    const clamped = Math.min(1000, Math.max(240, Math.round(number)))
    this.data.settings = { ...(this.data.settings ?? {}), windowHeight: clamped }
    this.flush()
    return clamped
  }

  /** [NEW window-offset] 窗口偏移：只加到最终 left/bottom 上，不参与任何夹取逻辑。 */
  windowOffsetX(fallback = 0) {
    const value = Number(this.data.settings?.windowOffsetX ?? fallback)
    return Number.isFinite(value) ? Math.min(2000, Math.max(-2000, Math.round(value))) : fallback
  }

  windowOffsetY(fallback = 0) {
    const value = Number(this.data.settings?.windowOffsetY ?? fallback)
    return Number.isFinite(value) ? Math.min(2000, Math.max(-2000, Math.round(value))) : fallback
  }

  setWindowOffsetX(value) {
    const number = Number(value)
    if (!Number.isFinite(number)) return null
    const clamped = Math.min(2000, Math.max(-2000, Math.round(number)))
    this.data.settings = { ...(this.data.settings ?? {}), windowOffsetX: clamped }
    this.flush()
    return clamped
  }

  setWindowOffsetY(value) {
    const number = Number(value)
    if (!Number.isFinite(number)) return null
    const clamped = Math.min(2000, Math.max(-2000, Math.round(number)))
    this.data.settings = { ...(this.data.settings ?? {}), windowOffsetY: clamped }
    this.flush()
    return clamped
  }

  /** [NEW tool-profiles] 全局工具配置方案：一组命名好的「关掉哪些工具」。 */
  toolProfiles() {
    const list = Array.isArray(this.data.settings?.toolProfiles) ? this.data.settings.toolProfiles : []
    const result = []
    for (const item of list) {
      const name = typeof item?.name === 'string' ? item.name.trim() : ''
      if (name === '') continue
      const disabled = Array.isArray(item?.disabled)
        ? item.disabled.filter((entry) => typeof entry === 'string' && entry.length > 0 && entry.length <= MAX_NAME_LENGTH)
        : []
      result.push({ name, disabled: [...new Set(disabled)].sort() })
    }
    return result
  }

  /** 同名覆盖；返回落地后的方案，名字为空返回 null。 */
  saveToolProfile(name, disabled) {
    const cleanName = String(name ?? '').trim().slice(0, MAX_PROFILE_NAME_LENGTH)
    if (cleanName === '') return null
    const list = this.toolProfiles().filter((item) => item.name !== cleanName)
    const cleaned = (Array.isArray(disabled) ? disabled : []).filter(
      (item) => typeof item === 'string' && item.length > 0 && item.length <= MAX_NAME_LENGTH,
    )
    list.push({ name: cleanName, disabled: [...new Set(cleaned)].sort() })
    this.data.settings = { ...(this.data.settings ?? {}), toolProfiles: list.slice(-MAX_TOOL_PROFILES) }
    this.flush()
    return list[list.length - 1]
  }

  /** 会话最近一次套用的方案名（纯展示用）。 */
  sessionProfile(sessionId) {
    const value = this.data.profileBySession?.[sessionId]
    return typeof value === 'string' && value !== '' ? value : null
  }

  setSessionProfile(sessionId, name) {
    const map = { ...(this.data.profileBySession ?? {}) }
    if (typeof name === 'string' && name !== '') map[sessionId] = name
    else delete map[sessionId]
    this.data.profileBySession = map
    this.flush()
  }

  writeToolProfiles(list) {
    this.data.settings = { ...(this.data.settings ?? {}), toolProfiles: list }
    this.flush()
  }

  /** 改名；新名字为空/重复/不存在返回 null。 */
  renameToolProfile(from, to) {
    const clean = String(to ?? '').trim().slice(0, MAX_PROFILE_NAME_LENGTH)
    if (clean === '' || clean === from) return null
    const list = this.toolProfiles()
    if (!list.some((item) => item.name === from)) return null
    if (list.some((item) => item.name === clean)) return null
    this.writeToolProfiles(list.map((item) => (item.name === from ? { ...item, name: clean } : item)))
    const map = { ...(this.data.profileBySession ?? {}) }
    let changed = false
    for (const [session, name] of Object.entries(map)) {
      if (name === from) {
        map[session] = clean
        changed = true
      }
    }
    if (changed) {
      this.data.profileBySession = map
      this.flush()
    }
    return clean
  }

  removeToolProfile(name) {
    const list = this.toolProfiles()
    if (!list.some((item) => item.name === name)) return null
    this.writeToolProfiles(list.filter((item) => item.name !== name))
    const map = { ...(this.data.profileBySession ?? {}) }
    let changed = false
    for (const [session, current] of Object.entries(map)) {
      if (current === name) {
        delete map[session]
        changed = true
      }
    }
    if (changed) {
      this.data.profileBySession = map
      this.flush()
    }
    return name
  }

  /** [NEW prompt-capture] 指令透视是否继续捕获装配结果；默认开。只影响「记录」，不影响装配与请求。 */
  promptCaptureEnabled(sessionId) {
    return this.data.promptCaptureOff?.[sessionId] !== true
  }

  setPromptCapture(sessionId, enabled) {
    const map = { ...(this.data.promptCaptureOff ?? {}) }
    if (enabled) delete map[sessionId]
    else map[sessionId] = true
    this.data.promptCaptureOff = map
    this.flush()
  }

  // [MOD m21284] distillAnchor / setDistillAnchor 已删除：自动提醒整条移除。
  /** 自定义提示词：每会话一条，`{ text, enabled, every }`，every=每几轮发一次（1–10）。 */
  customPrompt(sessionId) {
    const entry = this.data.customPrompts?.[sessionId]
    const text = typeof entry?.text === 'string' ? entry.text : ''
    const every = Number(entry?.every)
    return {
      text,
      enabled: entry?.enabled === true,
      every: Number.isFinite(every) ? Math.min(10, Math.max(1, Math.floor(every))) : 1,
    }
  }

  setCustomPrompt(sessionId, patch) {
    const next = { ...this.customPrompt(sessionId) }
    if (typeof patch?.text === 'string') {
      next.text = Array.from(patch.text).slice(0, MAX_CUSTOM_PROMPT_CHARS).join('')
    }
    if (typeof patch?.enabled === 'boolean') next.enabled = patch.enabled
    if (patch?.every !== undefined) {
      const number = Number(patch.every)
      if (!Number.isFinite(number)) return null
      next.every = Math.min(10, Math.max(1, Math.floor(number)))
    }
    this.data.customPrompts = { ...(this.data.customPrompts ?? {}), [sessionId]: next }
    // 内容/开关/频率一变就重来：下一次 step 1 立刻插，不用等原来的轮次。
    if (this.data.customPromptAnchors !== undefined) {
      const anchors = { ...this.data.customPromptAnchors }
      delete anchors[sessionId]
      this.data.customPromptAnchors = anchors
    }
    this.flush()
    return next
  }

  /** 上次插自定义提示词的轮次；0 表示还没插过。 */
  customPromptAnchor(sessionId) {
    const value = this.data.customPromptAnchors?.[sessionId]
    return Number.isInteger(value) && value >= 0 ? value : 0
  }

  setCustomPromptAnchor(sessionId, turn) {
    this.data.customPromptAnchors = { ...(this.data.customPromptAnchors ?? {}), [sessionId]: turn }
    this.flush()
  }

  /** 上次看到的手记签名（`{zone, max, count}`）；没记录过返回 null。 */
  notesSeen(sessionId) {
    const entry = this.data.notesSeen?.[sessionId]
    if (entry === null || typeof entry !== 'object') return null
    if (typeof entry.zone !== 'string') return null
    return { zone: entry.zone, max: Number(entry.max) || 0, count: Number(entry.count) || 0 }
  }

  setNotesSeen(sessionId, signature) {
    const seen = { ...(this.data.notesSeen ?? {}) }
    if (signature === null) {
      delete seen[sessionId]
    } else {
      seen[sessionId] = { zone: signature.zone, max: signature.max, count: signature.count }
    }
    this.data.notesSeen = seen
    this.flush()
  }

  /** [NEW notes-move] 待注入的手记变化通知；取一次就清，避免重复提醒。 */
  takePendingNotesNotice(sessionId) {
    const pending = { ...(this.data.notesPending ?? {}) }
    const text = pending[sessionId]
    if (typeof text !== 'string' || text === '') return ''
    delete pending[sessionId]
    this.data.notesPending = pending
    this.flush()
    return text
  }

  setPendingNotesNotice(sessionId, text) {
    const pending = { ...(this.data.notesPending ?? {}) }
    if (typeof text === 'string' && text !== '') pending[sessionId] = text
    else delete pending[sessionId]
    this.data.notesPending = pending
    this.flush()
  }
}

// ---------------------------------------------------------------------------
// 插件入口
// ---------------------------------------------------------------------------

export function apply(ctx, config) {
  const settings = config ?? {}
  const stateDir = settings.stateDir ? String(settings.stateDir) : path.join(os.homedir(), '.dsh', 'dsh-gadget')
  const stateFile = path.join(stateDir, 'state.json')
  const warn = (message, cause) => {
    try {
      ctx.logger?.warn?.(`[gadget] ${message}${cause === undefined ? '' : `: ${String(cause?.message ?? cause)}`}`)
    } catch {
      /* logger 不可用就算了 */
    }
  }
  migrateLegacyState(stateFile)
  const store = new SelectionStore(stateFile)
  // [MOD m21284] defaultDistillEvery 已删除：自动提醒整条移除。

  // [NEW notes-notice] 手记的「区 + 最大编号 + 条数」签名。模型自己写/删之后会
  // 主动刷新它，所以只有用户手动改文件才会和基线不一样。
  function notesSignature(sessionId) {
    try {
      const { zone } = activeZone(stateDir, sessionId)
      if (zone === null) return null
      const notes = listNotes(stateDir, sessionId, zone)
      let max = 0
      for (const note of notes) max = Math.max(max, note.n)
      return { zone, max, count: notes.length }
    } catch {
      return null
    }
  }

  // 新增笔记的编号 + 标题，最多列 5 条（再多就只报数量）。
  function newNotesText(sessionId, zone, afterNumber) {
    const notes = listNotes(stateDir, sessionId, zone).filter((note) => note.n > afterNumber)
    if (notes.length === 0) return { count: 0, text: '' }
    const shown = notes.slice(0, 5).map((note) => `#${note.n} ${oneLine(note.title)}`)
    const more = notes.length > shown.length ? ` 等 ${notes.length} 条` : ''
    return { count: notes.length, text: shown.join('、') + more }
  }

  function createNotesNoticeMessage(text) {
    return {
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'gadget-notes-update', form: 'notice' },
      id: randomUUID(),
    }
  }

  /**
   * 每轮第一步的注入入口（注入的是「自定义提示词」和「手记变化通知」）。
   * 只在 step 1 注入；注入内容都是 user 消息（和 time-context 一样会落进会话日志）。
   */
  // [MOD m21284] 注释同步：原来的「每 N 轮提醒记手记」已删除。
  ctx.on('agent/pre-step', async ({ agent, turn, step }, next) => {
    const decision = await next()
    if (decision.kind === 'reject') return decision
    if (step !== 1) return decision
    const session = agent?.session
    if (session === undefined || session.header?.origin === 'subagent') return decision
    const sessionId = sessionIdOf(agent)
    if (sessionId === undefined) return decision
    const extra = []

    // [FIX usage-note] 兜底：有的路径不在 agent/created 里种子化（或事件顺序靠后）。
    // 先看磁盘上有没有 meta.json（绝大多数会话都有，直接跳过，不扫事件历史）；
    // 只在「还没有任何已完成轮次」时补种，老会话不会被 retro 加 #0。
    if (usageNoteEnabled && !isSubSession(agent) && !hasMeta(stateDir, sessionId)) {
      try {
        //if (latestCompletedTurn(session) === null) {
          const seeded = seedUsageNote(stateDir, sessionId, usageNoteTemplate())
          if (seeded.ok !== true) warn(`usage note not seeded (pre-step): ${seeded.error}`)
        //}
      } catch (error) {
        warn('seeding the usage note in pre-step failed', error)
      }
    }

    // [NEW prompt-diff] 注入消息的对比基线：这一轮第一步开始前，历史里已有的
    // 注入消息（不含本轮即将追加的那条）。页面打开时拿最新一条消息的 id 判断
    // 「这一轮有没有重新注入」。
    try {
      promptInjectedBaseline.set(
        sessionId,
        describeInjectedMessages(agent).map((entry) => ({ name: entry.name, chars: entry.chars, id: entry.id })),
      )
      while (promptInjectedBaseline.size > MAX_PROMPT_SESSIONS) {
        promptInjectedBaseline.delete(promptInjectedBaseline.keys().next().value)
      }
    } catch {
      /* 基线只是锦上添花，失败不影响注入 */
    }

    // 自定义提示词：每 every 轮插一条；第一次（anchor=0）当轮就插，不等。
    const custom = store.customPrompt(sessionId)
    if (custom.enabled && custom.text.trim() !== '') {
      const anchor = store.customPromptAnchor(sessionId)
      if (anchor === 0 || turn - anchor >= custom.every) {
        store.setCustomPromptAnchor(sessionId, turn)
        extra.push(createCustomPromptMessage(custom.text))
      }
    }

    // [NEW notes-notice] 手记变化通知。
    // 只有「换区」或「新增」才提醒；删除只更新基线，不打扰模型。
    const signature = notesSignature(sessionId)
    const seen = store.notesSeen(sessionId)
    if (seen === null) {
      if (signature !== null) store.setNotesSeen(sessionId, signature)
    } else if (signature !== null) {
      const zoneChanged = seen.zone !== signature.zone
      const fresh = zoneChanged
        ? { count: 0, text: '' }
        : newNotesText(sessionId, signature.zone, seen.max)
      if (zoneChanged || fresh.count > 0) {
        const text = zoneChanged
          ? fresh.count > 0
            ? `（gadget 手记更新）当前分区从「${seen.zone}」切到「${signature.zone}」；新增 ${fresh.count} 条：${fresh.text}。`
            : `（gadget 手记更新）当前分区从「${seen.zone}」切到「${signature.zone}」，没有新增。`
          : `（gadget 手记更新）当前分区「${signature.zone}」；新增 ${fresh.count} 条：${fresh.text}。`
        extra.push(createNotesNoticeMessage(text))
        store.setNotesSeen(sessionId, signature)
      } else if (seen.max !== signature.max || seen.count !== signature.count) {
        store.setNotesSeen(sessionId, signature)
      }
    }

    // [NEW notes-move] 移动笔记不会改编号，签名看不出「新增」，所以移动动作单独
    // 记一条 pending；这里注入后立即清掉，只提醒一次。
    const movedNotice = store.takePendingNotesNotice(sessionId)
    if (movedNotice !== '') extra.push(createNotesNoticeMessage(movedNotice))

    if (extra.length === 0) return decision
    return { ...decision, messages: [...decision.messages, ...extra] }
  })

  /** sessionId -> 活着的 agent */
  const live = new Map()
  /** sessionId -> { signature, dispose } */
  const installed = new Map()

  function viewOf(agent) {
    try {
      return ctx.tools.view(agent)
    } catch (error) {
      warn('tools.view() failed', error)
      return undefined
    }
  }

  /** 该 agent 真正可以被 restrict 遮掉的名字（全局继承层的工具）。 */
  function restrictableOf(agent) {
    const view = viewOf(agent)
    const names = view?.restrictableNames
    return names instanceof Set ? names : new Set()
  }

  /**
   * 重算并重装该会话的遮罩。
   * 只有「关闭集合非空且 allow 掩码变了」才会真的动注册表，避免无谓的
   * tools/change 抖动（每次重装都会让提示词前缀失效一次）。
   */
  function syncSession(sessionId) {
    const agent = live.get(sessionId)
    if (agent === undefined) {
      installed.delete(sessionId)
      return
    }
    const disabled = store.disabled(sessionId)
    const restrictable = restrictableOf(agent)
    const allow = [...restrictable].filter((name) => !disabled.has(name))
    const signature = disabled.size === 0 ? 'all' : `allow:${allow.slice().sort().join('\u0000')}`
    const current = installed.get(sessionId)
    if (current !== undefined && current.signature === signature) return

    if (current !== undefined) {
      try {
        current.dispose()
      } catch (error) {
        warn(`lifting previous restriction failed (${sessionId})`, error)
      }
      installed.delete(sessionId)
    }
    if (disabled.size === 0) return

    try {
      // 关键一行：必须走 agent.ctx，遮罩才只作用于这个 agent。
      const dispose = agent.ctx.tools.restrict({ allow })
      installed.set(sessionId, { signature, dispose })
    } catch (error) {
      warn(`restrict() failed (${sessionId})`, error)
    }
  }

  function track(agent) {
    const sessionId = sessionIdOf(agent)
    if (sessionId === undefined) return
    live.set(sessionId, agent)
    syncSession(sessionId)
  }

  function forget(agent) {
    const sessionId = sessionIdOf(agent)
    if (sessionId === undefined) return
    live.delete(sessionId)
    installed.delete(sessionId)
    promptSnapshots.delete(sessionId)
    promptAgents.delete(sessionId)
  }

  // --- 系统提示词来源（记结构 + 正文，只读） ------------------------------
  //
  // [NEW prompt-source] 系统提示词每步现拼，会话日志里不留 system 文本，所以
  // 只能被动观察装配结果：挂 system-prompt/assemble 瀑布，记下这一步有哪些
  // section / 动态 context、各自顺序、字数和装配出来的正文。
  //
  // [NEW prompt-expand] 正文直接存进快照（一次装配通常 10–30KB，只留每个会话
  // 最近一次）。展开时不再重新装配：装配要活着的 agent，还依赖 toolSet /
  // modelSelection 等当步状态，事后现算既可能抛错，拿到的也不是这一步实际
  // 发出去的文本。
  //
  // 路由之后由 GET /gadget/prompts?session=<id> 读取；没有快照说明插件
  // 加载后这个会话还没跑过模型请求。

  const promptSnapshots = new Map()
  // 打开页面时要用 deriveMessages() 捞注入消息，得留住这一步的 agent。
  const promptAgents = new Map()
  // [NEW prompt-diff] 注入消息的「本轮开始前」基线（见 pre-step 钩子）。
  const promptInjectedBaseline = new Map()
  // 上一轮页面里被判成 outdate 的注入消息 kind；用来把「回归」标成 new。
  const promptInjectedOutdated = new Map()

  function describePromptEntries(entries) {
    const list = Array.isArray(entries) ? entries : []
    return list
      .map((entry) => ({
        name: String(entry?.name ?? ''),
        order: Number.isFinite(Number(entry?.order)) ? Number(entry.order) : 0,
        chars: typeof entry?.text === 'string' ? entry.text.length : 0,
        text: typeof entry?.text === 'string' ? entry.text : '',
        complete: entry?.complete === true,
      }))
      .filter((entry) => entry.name !== '')
      .sort((a, b) => a.order - b.order)
  }

  function describeToolEntries(toolSet, agent) {
    // 工具声明不走 system 文本，而是随请求单独发（provider-owned），所以从
    // 这一步的 toolSet 里取：名字 + 描述 + 参数 schema 原文。
    try {
      if (typeof toolSet?.view !== 'function' || agent === undefined || agent === null) return []
      const visible = toolSet.view(agent)
      if (!(visible instanceof Map)) return []
      return [...visible.entries()]
        .map(([name, definition]) => {
          const description = typeof definition?.description === 'string' ? definition.description : ''
          let schema = ''
          try {
            schema = JSON.stringify(definition?.parameters ?? {})
          } catch {
            schema = ''
          }
          return { name: String(name), chars: description.length + schema.length, description, parameters: schema, tool: true }
        })
        .sort((a, b) => a.name.localeCompare(b.name))
    } catch {
      return []
    }
  }

  function messageText(message) {
    const blocks = Array.isArray(message?.content) ? message.content : []
    return blocks
      .filter((block) => typeof block?.text === 'string')
      .map((block) => block.text)
      .join('\n')
  }

  // [NEW prompt-derived] 系统提示词之外，还有一类东西是「以 user 消息的形式」进
  // 历史的：AGENTS.md、运行时/时间上下文。它们不进
  // system，也不在 assembly 里，只能从会话的派生历史里捞。deriveMessages() 走
  // surface 缓存，只读、只增长，打开页面时调一次足够。
  function describeInjectedMessages(agent) {
    try {
      const session = agent?.session
      if (typeof session?.deriveMessages !== 'function') return []
      const messages = session.deriveMessages()
      const out = new Map()
      for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index]
        if (message?.role !== 'user') continue
        const text = messageText(message)
        if (text.trim() === '') continue
        const kind = typeof message.source?.kind === 'string' ? message.source.kind : ''
        // 主人自己敲的话 source.kind === 'user'；其余 kind（runtime-context、
        // time-context、gadget-custom-prompt…）都算注入。AGENTS.md 那类没有
        // 专用 kind，用 <system-reminder> 开头认。
        const named = kind !== '' && kind !== 'user'
        if (!named && !/^<system-reminder>/i.test(text.trim())) continue
        const name = named ? kind : 'system-reminder'
        // 同一类注入每步都会重发一份，只留最新的一条，避免页面被时间戳刷屏。
        // id 用来判断「这一条是不是本轮新注入的」，没有 id 的退化成数组下标。
        out.set(name, { name, chars: text.length, text, id: typeof message.id === 'string' ? message.id : `#${index}` })
      }
      return [...out.values()]
    } catch {
      return []
    }
  }

  // [NEW prompt-outdate] 和上一轮装配比：字数变了 / 新出现 / 这一轮消失，分开标。
  // 消失的条目不再直接从列表里删掉，而是带着上一轮的字数和正文标成 missing
  // （页面画成灰色的 outdate）；之前就是 missing 的条目这一轮又出现，算 isNew。
  // outdate 只是页面标记，不随轮数清理；真卸载的插件条目会一直留到下次装配出现为止。
  function withPromptDiff(entries, previousEntries) {
    // 没有上一轮（插件刚加载后的第一次装配）时不标任何东西，避免整页 new。
    if (!Array.isArray(previousEntries)) {
      return entries.map((entry) => ({ ...entry, prevChars: null, changed: false, isNew: false, missing: false, missingFor: 0 }))
    }
    const previous = new Map()
    for (const entry of previousEntries) {
      if (typeof entry?.name === 'string' && entry.name !== '') previous.set(entry.name, entry)
    }
    const seen = new Set()
    const out = entries.map((entry) => {
      seen.add(entry.name)
      const before = previous.get(entry.name)
      // 上一轮就是 outdate 的，这一轮回来了：按「新出现」处理。
      if (before === undefined || before.missing === true) {
        return { ...entry, prevChars: null, changed: false, isNew: true, missing: false, missingFor: 0 }
      }
      const beforeChars = Number(before.chars) || 0
      return {
        ...entry,
        prevChars: beforeChars,
        changed: beforeChars !== entry.chars,
        isNew: false,
        missing: false,
        missingFor: 0,
      }
    })
    for (const [name, before] of previous) {
      if (seen.has(name)) continue
      out.push({
        name,
        order: Number(before.order) || 0,
        chars: Number(before.chars) || 0,
        text: typeof before.text === 'string' ? before.text : '',
        complete: before.complete === true,
        description: before.description,
        parameters: before.parameters,
        tool: before.tool === true,
        // 只有「这一轮刚消失」时才把它上一轮的字数算进「上一轮合计」；上一轮它
        // 就已经是 outdate 的话，上一轮装配里也没有它，不能重复算，否则栏头会
        // 一直停在「1000→0」。
        prevChars: before.missing === true ? 0 : Number(before.chars) || 0,
        changed: false,
        isNew: false,
        missing: true,
        // 连续第几轮没出现：1 = 这一轮刚变灰（页面才打 outdate），>1 = 早就灰了。
        missingFor: (Number(before.missingFor) || 0) + 1,
      })
    }
    return out.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  }

  function capturePrompt(assembly, context) {
    const agent = context?.agent ?? context?.scope
    const sessionId = sessionIdOf(agent ?? {})
    if (sessionId === undefined) return
    // [NEW prompt-capture] 捕获的唯一入口就在这里：关掉开关后整段跳过，不记快照、不推进变动标记。
    // 装配本身不受影响（这里只是观察者），请求也照常发。
    if (!store.promptCaptureEnabled(sessionId)) return
    // 上一轮的结构先留着做对比，再覆盖（Map 的插入序当 LRU 用）。
    const previous = promptSnapshots.get(sessionId)
    const sections = withPromptDiff(describePromptEntries(assembly?.sections), previous?.sections)
    const contexts = withPromptDiff(describePromptEntries(assembly?.contexts), previous?.contexts)
    const tools = withPromptDiff(describeToolEntries(context?.toolSet, context?.agent), previous?.tools)
    promptSnapshots.delete(sessionId)
    promptSnapshots.set(sessionId, {
      at: new Date().toISOString(),
      sections,
      contexts,
      tools,
    })
    if (agent !== undefined && agent !== null) {
      promptAgents.delete(sessionId)
      promptAgents.set(sessionId, agent)
    }
    // 两个 Map 都只留最近 MAX_PROMPT_SESSIONS 个会话；Map 的插入序就是新旧序。
    for (const map of [promptSnapshots, promptAgents]) {
      while (map.size > MAX_PROMPT_SESSIONS) {
        const oldest = map.keys().next().value
        if (oldest === undefined || oldest === sessionId) break
        map.delete(oldest)
      }
    }
  }

  // [NEW usage-note] 新会话的「使用说明」手记：模板在 gadget/assets/usage-note.txt。
  // 按 mtime 缓存，改完模板立刻对之后新建的会话生效（不用重启 Host）。
  // 配置里写 `usageNote: false` 可以整条关掉。
  const usageNoteEnabled = settings.usageNote !== false
  const usageNoteFile = new URL('./assets/usage-note.txt', import.meta.url)
  let usageNoteCache = { mtimeMs: -1, template: null }

  function usageNoteTemplate() {
    try {
      const stat = fs.statSync(usageNoteFile)
      if (usageNoteCache.template !== null && usageNoteCache.mtimeMs === stat.mtimeMs) {
        return usageNoteCache.template
      }
      const template = parseUsageNote(fs.readFileSync(usageNoteFile, 'utf8'))
      usageNoteCache = { mtimeMs: stat.mtimeMs, template }
      return template
    } catch (error) {
      warn('reading assets/usage-note.txt failed', error)
      return null
    }
  }

  function isSubSession(agent) {
    const session = agent?.session ?? {}
    const parent = session?.header?.parentSession ?? session?.parentSession ?? agent?.parentSession
    return typeof parent === 'string' && parent !== ''
  }

  function seedUsageNoteFor(agent) {
    if (!usageNoteEnabled) return
    if (isSubSession(agent)) return
    const sessionId = sessionIdOf(agent)
    if (!sessionId) return
    const result = seedUsageNote(stateDir, sessionId, usageNoteTemplate())
    if (result.ok !== true) warn(`usage note not seeded: ${result.error}`)
  }

  // 只观察，不改装配结果：拿 next() 的返回值，记完原样交回去。
  ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const result = typeof next === 'function' ? await next() : assembly
    try {
      capturePrompt(result ?? assembly, context)
    } catch (error) {
      warn('capturing the assembled prompt failed', error)
    }
    return result
  })

  // --- 生命周期接线 -------------------------------------------------------

  ctx.on('agent/created', (payload) => {
    const agent = payload?.agent ?? payload
    if (agent === undefined || agent === null) return
    try {
      track(agent)
    } catch (error) {
      warn('tracking a created agent failed', error)
    }
    try {
      seedUsageNoteFor(agent)
    } catch (error) {
      warn('seeding the usage note failed', error)
    }
  })

  ctx.on('agent/disposed', (payload) => {
    const agent = payload?.agent ?? payload
    if (agent === undefined || agent === null) return
    try {
      forget(agent)
    } catch (error) {
      warn('forgetting a disposed agent failed', error)
    }
  })

  // 工具集合变化（MCP 服务器连接、插件启停）后 allow 掩码可能过期：重算一次。
  let resyncTimer
  ctx.effect(() => () => clearTimeout(resyncTimer), 'gadget: resync timer')

  ctx.on('tools/change', () => {
    clearTimeout(resyncTimer)
    resyncTimer = setTimeout(() => {
      for (const sessionId of [...live.keys()]) {
        try {
          syncSession(sessionId)
        } catch (error) {
          warn(`resync after tools/change failed (${sessionId})`, error)
        }
      }
    }, 250)
    resyncTimer.unref?.()
  })

  // 插件卸载时把遮罩全部撤掉：插件不在，就不该继续改会话能力。
  ctx.effect(
    () => () => {
      for (const [, record] of installed) {
        try {
          record.dispose()
        } catch {
          /* 关闭路径不抛 */
        }
      }
      installed.clear()
      live.clear()
    },
    'gadget: restrictions',
  )

  // 插件激活前就已经存在的会话也要接上。
  try {
    const existing = ctx.agents.list?.() ?? []
    for (const agent of existing) track(agent)
  } catch (error) {
    warn('enumerating live agents failed', error)
  }

  // --- 只读目录 / 读写状态 ------------------------------------------------

  function descriptionOf(name, fallback) {
    const raw = typeof fallback === 'string' && fallback.length > 0 ? fallback : ''
    const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() ?? ''
    if (firstLine.length === 0) return ''
    return firstLine.length > 160 ? `${firstLine.slice(0, 157)}…` : firstLine
  }

  function buildState(sessionId) {
    const agent = live.get(sessionId)
    const view = agent === undefined ? undefined : viewOf(agent)

    const descriptions = new Map()
    let globalNames = []
    try {
      const definitions = ctx.tools.definitions()
      if (Array.isArray(definitions)) {
        globalNames = definitions.map((definition) => definition?.name).filter((entry) => typeof entry === 'string')
        for (const definition of definitions) {
          if (typeof definition?.name === 'string') descriptions.set(definition.name, definition.description ?? '')
        }
      }
    } catch (error) {
      warn('reading the tool catalog failed', error)
    }

    const knownNames = view?.knownNames instanceof Set ? [...view.knownNames] : globalNames
    const restrictable = view?.restrictableNames instanceof Set ? view.restrictableNames : new Set(globalNames)
    const disabled = store.disabled(sessionId)

    const groups = new Map()
    let enabledCount = 0
    let fixedCount = 0
    const missing = []
    for (const name of disabled) if (!knownNames.includes(name)) missing.push(name)

    for (const name of [...knownNames].sort()) {
      const isRestrictable = restrictable.has(name)
      const enabled = !isRestrictable || !disabled.has(name)
      if (enabled) enabledCount += 1
      if (!isRestrictable) fixedCount += 1
      const group = groupOf(name)
      let bucket = groups.get(group.id)
      if (bucket === undefined) {
        bucket = { id: group.id, label: group.label, order: group.order, tools: [] }
        groups.set(group.id, bucket)
      }
      bucket.tools.push({
        name,
        label: group.tool,
        description: descriptionOf(name, descriptions.get(name)),
        enabled,
        locked: !isRestrictable,
      })
    }

    const ordered = [...groups.values()].sort((left, right) => left.order - right.order || left.label.localeCompare(right.label))
    for (const group of ordered) group.tools.sort((left, right) => left.label.localeCompare(right.label))

    return {
      ok: true,
      session: sessionId,
      live: agent !== undefined,
      mode: disabled.size === 0 ? 'all' : 'custom',
      disabled: [...disabled].sort(),
      missing,
      counts: { total: knownNames.length, enabled: enabledCount, disabled: knownNames.length - enabledCount, fixed: fixedCount },
      // [MOD m21284] distillEvery 不再下发：自动提醒整条移除。
      // [NEW global-settings] 全局设置（目前只有窗口宽度），不属于会话。
      windowWidth: store.windowWidth(),
      windowHeight: store.windowHeight(),
      // [NEW window-offset] 窗口偏移：只影响客户端最终定位，默认 0。
      windowOffsetX: store.windowOffsetX(),
      windowOffsetY: store.windowOffsetY(),
      // [NEW tool-profiles] 工具配置方案：只回名字和条数，应用时按名字查。
      toolProfiles: store.toolProfiles().map((item) => ({ name: item.name, count: item.disabled.length })),
      sessionProfile: store.sessionProfile(sessionId),
      customPrompt: store.customPrompt(sessionId),
      groups: ordered,
      updatedAt: new Date().toISOString(),
    }
  }

  // --- HTTP 路由 ---------------------------------------------------------

  function send(res, status, payload) {
    const body = `${JSON.stringify(payload)}\n`
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    res.end(body)
  }

  async function readJsonBody(req) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_BODY_BYTES) throw new Error('请求体过大')
      chunks.push(chunk)
    }
    const text = Buffer.concat(chunks).toString('utf8').trim()
    if (text.length === 0) return {}
    const parsed = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object') throw new Error('请求体必须是 JSON 对象')
    return parsed
  }

  // [NEW local-guard] 这几条路由是给本机页面用的，但 DSH 不为 webServer 路由做同源校验，
  // 浏览器里任意网页都能向 127.0.0.1 发请求。这里自己挡：Host 必须是回环地址、
  // 跨站请求拒绝、带 Origin 时必须与 Host 同源（同时防 DNS rebinding）。
  const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])
  function localRequestError(req) {
    const headers = req?.headers ?? {}
    const host = typeof headers.host === 'string' ? headers.host.trim() : ''
    if (host === '') return '缺少 Host 头'
    let authority
    try {
      authority = new URL(`http://${host}`)
    } catch {
      return 'Host 头不合法'
    }
    const name = authority.hostname
    if (!LOOPBACK_HOSTNAMES.has(name) && !name.startsWith('127.')) return '只接受本机回环地址'
    const site = String(headers['sec-fetch-site'] ?? '').toLowerCase()
    if (site === 'cross-site' || site === 'same-site') return '拒绝跨站请求'
    const origin = headers.origin
    if (origin === 'null') return '拒绝无来源的跨站请求'
    if (typeof origin === 'string' && origin !== '') {
      let parsed
      try {
        parsed = new URL(origin)
      } catch {
        return 'Origin 不合法'
      }
      if (parsed.host !== authority.host) return 'Origin 与 Host 不同源'
    }
    return ''
  }

  // [NEW host-admission] 市场提交要求路由接入 DSH 宿主准入层（connection 服务）：
  // 它做 Host/Origin fence + 浏览器会话/API 认证，返回 403/401 数字状态码。
  // connection 不存在（CLI、测试、被裁掉的 profile）时返回 null，回落到上面的自写检查。
  let connectionService = null
  function hostRejection(req) {
    const service = connectionService
    if (service === null || typeof service.requestRejection !== 'function') return null
    try {
      const rejection = service.requestRejection(req)
      return typeof rejection === 'number' ? rejection : null
    } catch {
      return null
    }
  }

  // [NEW notes-ui] 手记浏览/管理的数据源。列表只带 120 字预览，正文按 &n= 单条取。
  function notePreview(body) {
    const lines = String(body ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '')
    return clip(oneLine(lines.slice(0, 2).join(' ')), 120)
  }

  function buildNotesState(sessionId, zoneName) {
    const { zones, zone: active } = activeZone(stateDir, sessionId)
    const requested = String(zoneName ?? '').trim()
    const zone = requested !== '' && zones.includes(requested) ? requested : active
    // [NEW zone-desc] 分区备注是纯 UI 文本：只随快照给界面，不进模型工具。
    const descs = zoneDescs(stateDir, sessionId)
    const summaries = zones.map((name) => ({ ...zoneSummary(stateDir, sessionId, name), desc: descs[name] ?? '' }))
    const notes =
      zone === null
        ? []
        : listNotes(stateDir, sessionId, zone)
            .map((note) => ({
              n: note.n,
              title: oneLine(note.title),
              at: note.at,
              turn: note.turn,
              tag: note.tag,
              preview: notePreview(note.body),
              // [NEW notes-search] 搜索要能搜正文：listNotes 只读到头部窗口（4096 字节），
              // 长笔记超出部分搜不到，但日常手记都在窗口内。
              body: String(note.body ?? ''),
            }))
            .sort((left, right) => right.n - left.n)
    return {
      ok: true,
      session: sessionId,
      active: active ?? null,
      zones: summaries,
      zone: zone ?? null,
      zoneInfo: summaries.find((item) => item.name === zone) ?? null,
      notes,
      updatedAt: new Date().toISOString(),
    }
  }

  // [NEW notes-ui] 动作成功后直接回一份完整快照，客户端不用再补一次 GET。
  function applyNotesAction(sessionId, body) {
    const action = String(body.action ?? '').trim()
    const zone = typeof body.zone === 'string' ? body.zone.trim() : ''
    const n = Number(body.n)
    const tag = body.tag === 'critical' || body.tag === 'junk' ? body.tag : null
    const fail = (error) => ({ ok: false, error })
    switch (action) {
      case 'activate': {
        const result = setActiveZone(stateDir, sessionId, zone)
        if (!result.ok) return fail(result.error)
        return buildNotesState(sessionId, zone)
      }
      case 'createZone': {
        const result = createZone(stateDir, sessionId, body.name)
        if (!result.ok) return fail(result.error)
        return buildNotesState(sessionId, result.name)
      }
      case 'renameZone': {
        // [NEW zone-inline-edit] 主页卡片上点分区名就地改名；目录跟着改，当前区不变。
        const result = renameZone(stateDir, sessionId, zone, body.name)
        if (!result.ok) return fail(result.error)
        return buildNotesState(sessionId, result.name)
      }
      case 'removeZone': {
        const result = removeZoneDeep(stateDir, sessionId, zone)
        if (!result.ok) return fail(result.error)
        return buildNotesState(sessionId, '')
      }
      case 'createNote': {
        const { zone: active } = activeZone(stateDir, sessionId)
        const target = zone !== '' ? zone : (active ?? '')
        if (target === '') return fail('还没有分区：先建一个分区')
        const title = oneLine(body.title)
        if (title === '') return fail('标题不能为空（模型会拿标题当索引）')
        const id = allocateNote(stateDir, sessionId)
        writeNote(stateDir, sessionId, target, id, { title, body: String(body.body ?? '') })
        return buildNotesState(sessionId, target)
      }
      case 'updateNote': {
        const existing = readNote(stateDir, sessionId, zone, n)
        if (existing === null) return fail(`分区「${zone}」里没有 #${body.n}`)
        const title = oneLine(body.title)
        if (title === '') return fail('标题不能为空（模型会拿标题当索引）')
        writeNote(stateDir, sessionId, zone, existing.n, {
          title,
          body: typeof body.body === 'string' ? body.body : existing.body,
          at: existing.at,
          turn: existing.turn,
          tag: existing.tag,
        })
        return buildNotesState(sessionId, zone)
      }
      case 'removeNote': {
        if (zone === '') return fail('缺分区名')
        if (!removeNote(stateDir, sessionId, zone, n)) return fail(`分区「${zone}」里没有 #${body.n}`)
        return buildNotesState(sessionId, zone)
      }
      case 'moveNote': {
        const result = moveNote(stateDir, sessionId, body.from, body.to, n)
        if (!result.ok) return fail(result.error)
        const { zone: active } = activeZone(stateDir, sessionId)
        // 只有挪进当前分区才会被模型看见；其它分区不打扰。
        if (active !== null && result.to === active) {
          store.setPendingNotesNotice(sessionId, `（gadget 手记更新）笔记 #${result.n} 已移到当前分区「${result.to}」。`)
        }
        return buildNotesState(sessionId, result.to)
      }
      // [NEW zone-desc] 分区备注（纯 UI 文本，模型看不到）。
      case 'setZoneDesc': {
        const result = setZoneDesc(stateDir, sessionId, zone, body.text)
        if (!result.ok) return fail(result.error)
        return buildNotesState(sessionId, zone)
      }
      // [NEW note-tag] 三档：critical / 普通(null) / junk；client 算好目标档位传过来。
      case 'setTag': {
        const existing = readNote(stateDir, sessionId, zone, n)
        if (existing === null) return fail(`分区「${zone}」里没有 #${body.n}`)
        writeNote(stateDir, sessionId, zone, existing.n, {
          title: existing.title,
          body: existing.body,
          at: existing.at,
          turn: existing.turn,
          tag: tag ?? undefined,
        })
        return buildNotesState(sessionId, zone)
      }
      default:
        return fail(`未知操作：${action || '（空）'}`)
    }
  }

  const notesHandler = async (req, res) => {
    try {
      const denied = hostRejection(req)
      if (denied !== null) {
        send(res, denied, { ok: false, error: denied === 401 ? 'unauthorized' : 'forbidden' })
        return
      }
      const rejected = localRequestError(req)
      if (rejected !== '') {
        send(res, 403, { ok: false, error: rejected })
        return
      }
      const url = new URL(req.url ?? NOTES_ROUTE, 'http://localhost')
      if (req.method === 'GET' || req.method === 'HEAD') {
        const sessionId = url.searchParams.get('session') ?? ''
        if (sessionId.length === 0) {
          send(res, 400, { ok: false, error: 'missing ?session=<id>' })
          return
        }
        const snapshot = buildNotesState(sessionId, url.searchParams.get('zone') ?? '')
        const rawN = url.searchParams.get('n')
        if (rawN !== null && snapshot.zone !== null) {
          const note = readNote(stateDir, sessionId, snapshot.zone, Number(rawN))
          if (note === null) {
            send(res, 404, { ok: false, error: `分区「${snapshot.zone}」里没有 #${rawN}` })
            return
          }
          snapshot.note = note
        }
        send(res, 200, snapshot)
        return
      }
      if (req.method !== 'POST') {
        const body = `${JSON.stringify({ ok: false, error: `method not allowed: ${req.method}` })}\n`
        res.writeHead(405, {
          allow: 'GET, HEAD, POST',
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        })
        res.end(body)
        return
      }
      const body = await readJsonBody(req)
      const sessionId = typeof body.session === 'string' ? body.session : ''
      if (sessionId.length === 0) {
        send(res, 400, { ok: false, error: 'missing session' })
        return
      }
      send(res, 200, applyNotesAction(sessionId, body))
    } catch (error) {
      try {
        send(res, 500, { ok: false, error: String(error?.message ?? error) })
      } catch {
        /* 响应已经开始写了 */
      }
    }
  }

  const handler = async (req, res) => {
    try {
      const denied = hostRejection(req)
      if (denied !== null) {
        send(res, denied, { ok: false, error: denied === 401 ? 'unauthorized' : 'forbidden' })
        return
      }
      const rejected = localRequestError(req)
      if (rejected !== '') {
        send(res, 403, { ok: false, error: rejected })
        return
      }
      const url = new URL(req.url ?? ROUTE, 'http://localhost')
      if (req.method === 'GET' || req.method === 'HEAD') {
        const sessionId = url.searchParams.get('session') ?? ''
        if (sessionId.length === 0) {
          send(res, 400, { ok: false, error: 'missing ?session=<id>' })
          return
        }
        send(res, 200, buildState(sessionId))
        return
      }
      if (req.method !== 'POST') {
        const body = `${JSON.stringify({ ok: false, error: `method not allowed: ${req.method}` })}\n`
        res.writeHead(405, {
          allow: 'GET, HEAD, POST',
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        })
        res.end(body)
        return
      }

      const body = await readJsonBody(req)
      const sessionId = typeof body.session === 'string' ? body.session : ''
      if (sessionId.length === 0) {
        send(res, 400, { ok: false, error: 'missing session' })
        return
      }
      // [MOD m21284] distillEvery 的设置通道已删除（自动提醒整条移除）。
      // [NEW custom-prompt] 自定义提示词：保存文本 / 开关 / 频率都走这里，部分字段即可。
      if (body.customPrompt !== undefined) {
        if (body.customPrompt === null || typeof body.customPrompt !== 'object' || Array.isArray(body.customPrompt)) {
          send(res, 400, { ok: false, error: 'customPrompt must be an object' })
          return
        }
        if (store.setCustomPrompt(sessionId, body.customPrompt) === null) {
          send(res, 400, { ok: false, error: 'customPrompt.every must be a number' })
          return
        }
      }
      // [NEW prompt-capture] 指令透视的捕获开关：切换只写状态，不碰装配缓存。
      if (body.promptCapture !== undefined) {
        if (typeof body.promptCapture !== 'boolean') {
          send(res, 400, { ok: false, error: 'promptCapture must be a boolean' })
          return
        }
        store.setPromptCapture(sessionId, body.promptCapture)
      }
      // [NEW global-settings] 工具窗口宽度：全局设置，不属于会话。
      if (body.windowWidth !== undefined) {
        if (store.setWindowWidth(body.windowWidth) === null) {
          send(res, 400, { ok: false, error: 'windowWidth must be a number' })
          return
        }
      }
      // [NEW global-settings] 工具窗口高度：同一套读写路径。
      if (body.windowHeight !== undefined) {
        if (store.setWindowHeight(body.windowHeight) === null) {
          send(res, 400, { ok: false, error: 'windowHeight must be a number' })
          return
        }
      }
      // [NEW tool-profiles] 工具配置方案：从当前会话的开关捕获成命名方案 / 把方案应用到当前会话。
      if (body.profileCapture !== undefined) {
        if (typeof body.profileCapture !== 'string') {
          send(res, 400, { ok: false, error: 'profileCapture must be a name' })
          return
        }
        const saved = store.saveToolProfile(body.profileCapture, [...store.disabled(sessionId)])
        if (saved === null) {
          send(res, 400, { ok: false, error: 'profileCapture must be a name' })
          return
        }
        store.setSessionProfile(sessionId, saved.name)
      }
      if (body.profileApply !== undefined) {
        if (typeof body.profileApply !== 'string') {
          send(res, 400, { ok: false, error: 'profileApply must be a name' })
          return
        }
        const profile = store.toolProfiles().find((item) => item.name === body.profileApply)
        if (profile === undefined) {
          send(res, 400, { ok: false, error: 'unknown profile' })
          return
        }
        const next = applySelection(sessionId, profile.disabled)
        store.setSessionProfile(sessionId, profile.name)
        send(res, 200, next)
        return
      }
      // [NEW window-offset] 窗口偏移：同一套读写路径，范围 ±2000。
      if (body.windowOffsetX !== undefined) {
        if (store.setWindowOffsetX(body.windowOffsetX) === null) {
          send(res, 400, { ok: false, error: 'windowOffsetX must be a number' })
          return
        }
      }
      if (body.windowOffsetY !== undefined) {
        if (store.setWindowOffsetY(body.windowOffsetY) === null) {
          send(res, 400, { ok: false, error: 'windowOffsetY must be a number' })
          return
        }
      }
      if (body.profileRemove !== undefined) {
        if (typeof body.profileRemove !== 'string' || store.removeToolProfile(body.profileRemove) === null) {
          send(res, 400, { ok: false, error: 'unknown profile' })
          return
        }
      } else if (body.profileRename !== undefined) {
        const { from, to } = body.profileRename ?? {}
        if (typeof from !== 'string' || typeof to !== 'string' || store.renameToolProfile(from, to) === null) {
          send(res, 400, { ok: false, error: 'rename failed (empty, duplicate, or missing)' })
          return
        }
      }
      if (!Array.isArray(body.disabled)) {
        if (
          body.customPrompt === undefined &&
          body.promptCapture === undefined &&
          body.windowWidth === undefined &&
          body.windowHeight === undefined &&
          body.windowOffsetX === undefined &&
          body.windowOffsetY === undefined &&
          body.profileCapture === undefined &&
          body.profileApply === undefined &&
          body.profileRemove === undefined &&
          body.profileRename === undefined
        ) {
          send(res, 400, { ok: false, error: 'missing disabled[]' })
          return
        }
        send(res, 200, buildState(sessionId))
        return
      }
      // 走同一个写入路径：过滤掉「永远不许关」的 gadget_tool，再重装遮罩。
      send(res, 200, applySelection(sessionId, body.disabled))
    } catch (error) {
      try {
        send(res, 500, { ok: false, error: String(error?.message ?? error) })
      } catch {
        /* 响应已经开始写了 */
      }
    }
  }

  // [NEW prompt-source] 只读：系统段落/动态上下文/工具声明来自最近一次装配的
  // 快照；注入型 user 消息（AGENTS.md、时间上下文、gadget 提醒）在打开页面时
  // 用 deriveMessages() 现拉一次，不常驻。
  const promptHandler = async (req, res) => {
    try {
      const denied = hostRejection(req)
      if (denied !== null) {
        send(res, denied, { ok: false, error: denied === 401 ? 'unauthorized' : 'forbidden' })
        return
      }
      const rejected = localRequestError(req)
      if (rejected !== '') {
        send(res, 403, { ok: false, error: rejected })
        return
      }
      if (req.method === 'POST') {
        // [NEW refine-prompt] 淬炼「提示词」模式保存：把这一档改过的提示词存进会话的 meta.json。
        const body = await readJsonBody(req)
        const sessionId = typeof body.session === 'string' ? body.session : ''
        if (sessionId.length === 0) {
          send(res, 400, { ok: false, error: 'missing session' })
          return
        }
        if (body.refinePrompt === undefined) {
          send(res, 400, { ok: false, error: 'missing refinePrompt { direction, text }' })
          return
        }
        const saved = setRefinePromptOverride(sessionId, body.refinePrompt?.direction, body.refinePrompt?.text)
        if (saved.ok !== true) {
          send(res, 400, { ok: false, error: saved.error })
          return
        }
        send(res, 200, { ok: true, refinePrompts: saved })
        return
      }
      // [FIX refine-prompt] 之前这里还挂了一段「另一个 POST 分支」，永远走不到，已删。
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        send(res, 405, { ok: false, error: `method not allowed: ${req.method}` })
        return
      }
      const url = new URL(req.url ?? PROMPT_ROUTE, 'http://localhost')
      const sessionId = url.searchParams.get('session') ?? ''
      if (sessionId.length === 0) {
        send(res, 400, { ok: false, error: 'missing ?session=<id>' })
        return
      }
      const snapshot = promptSnapshots.get(sessionId)
      const agent = promptAgents.get(sessionId) ?? live.get(sessionId)
      // [NEW refine-prompt] 页面「提示词」按钮按下时用这个：直接现算这一轮会发出去的整份提示词。
      // 现算失败就给空串（页面显示「拿不到」），不拿旧快照糊弄。
      let snapshotText = typeof snapshot?.text === 'string' ? snapshot.text : ''
      if (snapshotText === '' && agent !== undefined) {
        try {
          const assembled = await ctx.systemPrompt?.assemble?.({ scope: agent, agent })
          snapshotText = assembleSnapshotText(assembled ?? {})
        } catch {
          snapshotText = ''
        }
      }
      // [NEW prompt-outdate] 注入消息按「这一轮有没有重新注入」判定（不是按历史里还
      // 在不在）：基线记的是本轮第一步开始前历史里已有的消息 id。页面打开时，最新
      // 一条同 kind 消息的 id 还在基线里 → 本轮没再注入它，标 outdate；不在基线里
      // 就是本轮新注入的。没有基线（插件刚加载、还没跑过一轮）时全部按当前处理。
      const injectedMessages = describeInjectedMessages(agent)
      const injectedBaseline = promptInjectedBaseline.get(sessionId)
      const injectedIds = new Set((injectedBaseline ?? []).map((entry) => entry.id))
      const injectedByName = new Map((injectedBaseline ?? []).map((entry) => [entry.name, entry]))
      const previouslyOutdated = promptInjectedOutdated.get(sessionId) ?? new Set()
      const injected =
        injectedBaseline === undefined
          ? injectedMessages.map((entry) => ({
              ...entry,
              prevChars: null,
              changed: false,
              isNew: false,
              missing: false,
              missingFor: 0,
            }))
          : injectedMessages.map((entry) => {
              if (injectedIds.has(entry.id)) {
                const wasOutdated = previouslyOutdated.has(entry.name)
                return {
                  ...entry,
                  // 上一轮页面上就已经灰了 → 上一轮合计里不能重复算它，否则栏头会一直是 1000→0。
                  prevChars: wasOutdated ? 0 : entry.chars,
                  changed: false,
                  isNew: false,
                  missing: true,
                  // 只有第一次变灰时打 outdate 字样；之前页面里就灰着的记为 2。
                  missingFor: wasOutdated ? 2 : 1,
                }
              }
              const before = injectedByName.get(entry.name)
              // 上一轮页面里它就是 outdate、这一轮又注入了 → 按 new 处理。
              if (previouslyOutdated.has(entry.name)) {
                return { ...entry, prevChars: null, changed: false, isNew: true, missing: false, missingFor: 0 }
              }
              return {
                ...entry,
                prevChars: before === undefined ? null : before.chars,
                changed: before !== undefined && before.chars !== entry.chars,
                isNew: before === undefined,
                missing: false,
                missingFor: 0,
              }
            })
      promptInjectedOutdated.set(
        sessionId,
        new Set(injected.filter((entry) => entry.missing === true).map((entry) => entry.name)),
      )
      while (promptInjectedOutdated.size > MAX_PROMPT_SESSIONS) {
        promptInjectedOutdated.delete(promptInjectedOutdated.keys().next().value)
      }
      const customPrompt = store.customPrompt(sessionId)
      const captureEnabled = store.promptCaptureEnabled(sessionId)
      if (snapshot === undefined && injected.length === 0) {
        send(res, 200, {
          ok: false,
          reason: 'no-snapshot',
          error: '这个会话还没有装配记录：插件加载后还没跑过模型请求，发一条消息后再打开这里。',
          customPrompt,
          captureEnabled,
          snapshotText,
          refinePrompts: refinePromptOverrides(sessionId),
        })
        return
      }
      send(res, 200, {
        ok: true,
        ...(snapshot ?? { at: null }),
        injected,
        customPrompt,
        captureEnabled,
        snapshotText,
        refinePrompts: refinePromptOverrides(sessionId),
      })
    } catch (error) {
      try {
        send(res, 500, { ok: false, error: String(error?.message ?? error) })
      } catch {
        /* 响应已经开始写了 */
      }
    }
  }

  // ---------------------------------------------------------------------------
  // [NEW refine] 构想淬炼
  //
  // 输入框草稿 → 静默调一次模型改写 → 结果回给页面。不写会话日志、不产生新
  // 轮次；模型路由优先用该会话最近一次请求的 provider/model，取不到再落回插件
  // 配置。三个开关的语义：上下文=最近几轮对话（限量）、手记=当前分区标题
  // （限量）、工具=暂未接入（客户端会显示提示）。
  // ---------------------------------------------------------------------------

  let llmService

  function refineAgent(sessionId) {
    return promptAgents.get(sessionId) ?? live.get(sessionId) ?? null
  }

  function refineModelRoute(sessionId) {
    const agent = refineAgent(sessionId)
    let header
    try {
      header = agent?.session?.requestHeader?.()
    } catch {
      header = undefined
    }
    const config = header?.config ?? {}
    const provider = typeof config.provider === 'string' ? config.provider : ''
    const model = typeof config.model === 'string' ? config.model : ''
    if (provider !== '' && model !== '') return { provider, model }
    const fallbackProvider = typeof settings.provider === 'string' ? settings.provider : ''
    const fallbackModel = typeof settings.model === 'string' ? settings.model : ''
    if (fallbackProvider !== '' && fallbackModel !== '') return { provider: fallbackProvider, model: fallbackModel }
    return null
  }

  // 最近几轮对话：从后往前收，单条截 1200 字、总量 4000 字；注入消息不算。
  function recentConversationText(sessionId, budget = 4000) {
    const agent = refineAgent(sessionId)
    if (typeof agent?.session?.deriveMessages !== 'function') return ''
    let messages
    try {
      messages = agent.session.deriveMessages()
    } catch {
      return ''
    }
    const lines = []
    let used = 0
    for (let index = messages.length - 1; index >= 0 && used < budget; index -= 1) {
      const message = messages[index]
      if (message?.role !== 'user' && message?.role !== 'assistant') continue
      if (message.role === 'user' && message.source?.kind !== undefined) continue
      const text = clip(messageText(message).trim(), 1200)
      if (text === '') continue
      const block = `${message.role === 'user' ? '用户' : '助手'}：${text}`
      if (used + block.length > budget) break
      lines.unshift(block)
      used += block.length
    }
    return lines.join('\n')
  }

  // [MOD refine-note] 只注入用户点选的那一条手记；编号不在当前分区或已删除就静默跳过。
  function noteInjectionText(sessionId, rawNumber) {
    const n = Number(rawNumber)
    if (!Number.isInteger(n) || n < 0) return ''
    try {
      const { zone } = activeZone(stateDir, sessionId)
      if (zone === null) return ''
      const note = readNote(stateDir, sessionId, zone, n)
      if (note === null) return ''
      return `手记 #${note.n}「${oneLine(note.title)}」（只作参考，不要复述）：\n${clip(note.body, 4000)}`
    } catch {
      return ''
    }
  }

  // [MOD refine-context] 四档各用各的 system 提示词；开关只影响「参考信息」这条 user 消息，
  // 当前草稿单独作为最后一条 user 消息。DSH 的系统提示词不参与这次调用。
  function buildRefineMessages(sessionId, input) {
    const rawDirection = Number(input.direction)
    const direction = REFINE_DIRECTIONS[Number.isFinite(rawDirection) ? Math.max(0, Math.min(REFINE_DIRECTIONS.length - 1, Math.floor(rawDirection))) : 1]
    // [NEW refine-prompt] 这一档保存过的覆盖（会话级，存在该会话的 meta.json 里）；
    // 没有就用内置默认。提示词模式下也是这一份生效，上框的编辑只有点了「保存」才写回。
    const savedPrompt = readRefinePrompts(stateDir, sessionId, REFINE_DIRECTIONS.length)[direction.index]
    const saved = typeof input.prompt === 'string' && input.prompt.trim() !== '' ? clip(input.prompt, REFINE_PROMPT_LIMIT) : ''
    const system = saved !== '' ? saved : savedPrompt !== '' ? savedPrompt : direction.prompt
    const injections = []
    if (input.useContext === true) {
      const context = recentConversationText(sessionId)
      if (context !== '') injections.push(`最近的对话（只作参考，不要复述）：\n${context}`)
    }
    const noteText = noteInjectionText(sessionId, input.injectNote)
    if (noteText !== '') injections.push(noteText)
    // [FIX refine-prompt] promptMode 必须跟着返回：handler 只加 text，callRefine 靠它决定
    // 不追加草稿 user、只试一档关闭思考。
    return { direction, system, injections: injections.join('\n\n'), promptMode: input.promptMode === true }
  }

  // [NEW refine-prompt] 整份提示词拼成一段纯文本：段与段之间空一行。
  // section 在前、context（动态上下文）在后；只认字符串 text。
  function renderAssembledText(assembly) {
    const parts = []
    for (const entry of [...(assembly?.sections ?? []), ...(assembly?.contexts ?? [])]) {
      const text = typeof entry?.text === 'string' ? entry.text.trim() : ''
      if (text !== '') parts.push(text)
    }
    return parts.join('\n\n')
  }

  // [NEW refine-prompt] 这一轮会发出去的完整提示词：system 段落 + 动态上下文 + 工具声明。
  // 页面「提示词」按钮按下时把它整段填进上框。
  function assembleSnapshotText(assembly) {
    if (typeof assembly?.system === 'string' && assembly.system.trim() !== '') return assembly.system
    const parts = []
    for (const entry of [...(assembly?.sections ?? []), ...(assembly?.contexts ?? [])]) {
      const text = typeof entry?.text === 'string' ? entry.text.trim() : ''
      if (text !== '') parts.push(text)
    }
    for (const tool of assembly?.tools ?? []) {
      const name = typeof tool?.name === 'string' ? tool.name : ''
      const description = typeof tool?.description === 'string' ? tool.description.trim() : ''
      if (name !== '') parts.push(`${name}: ${description}`)
    }
    return parts.join('\n\n')
  }
  function refinePromptOverrides(sessionId) {
    // [MOD refine-prompt] 提示词改存会话自己的 meta.json（`sessions/<sid>/meta.json` 的 refines 数组），
    // 和手记一起跟着会话目录走；state.json 那边不再存。
    const list = readRefinePrompts(stateDir, sessionId, REFINE_DIRECTIONS.length)
    return {
      prompts: list,
      // 没有覆盖时给默认值，页面「提示词」按钮按下就能直接编辑。
      defaults: REFINE_DIRECTIONS.map((direction) => direction.prompt),
    }
  }

  function setRefinePromptOverride(sessionId, directionIndex, text) {
    const index = Number(directionIndex)
    if (!Number.isInteger(index) || index < 0 || index >= REFINE_DIRECTIONS.length) {
      return { ok: false, error: `档位必须是 0~${REFINE_DIRECTIONS.length - 1}` }
    }
    // 空文本 = 清掉覆盖，这一档回到内置默认（不是存一个空串）。
    const value = typeof text === 'string' ? clip(text.trim(), REFINE_PROMPT_LIMIT) : ''
    const result = setRefinePrompt(stateDir, sessionId, index, value)
    if (!result.ok) return result
    return {
      ok: true,
      prompts: readRefinePrompts(stateDir, sessionId, REFINE_DIRECTIONS.length),
      defaults: REFINE_DIRECTIONS.map((direction) => direction.prompt),
    }
  }



  async function callRefine(route, request, signal, onDelta, onReasoning) {
    if (llmService === undefined || typeof llmService.stream !== 'function') {
      throw new Error('当前 DSH 没有提供 llm 服务，生成不可用')
    }
    // [FIX refine-content] content 必须是 block 数组：宿主/提供方会按数组做 .some 等处理，
    // 传纯字符串会抛「content.some is not a function」。
    const messages = [{ role: 'system', content: [{ type: 'text', text: request.system }] }]
    if (request.injections !== '') {
      messages.push({ role: 'user', content: [{ type: 'text', text: `参考信息：\n${request.injections}` }] })
    }
    // [MOD refine-prompt] 提示词模式：草稿本身已是 system，不再追加一条 user。
    if (request.promptMode !== true) {
      messages.push({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `用户的草稿:\n${request.text}`,
          },
        ],
      })
    }
    // [NEW refine-fast] 淬炼只改文字：先要 off 档；提供方没有这个等级（Ollama 等）
    // 就走通常路线，能不能不思考交给端点默认。同步抛错或流里报 reasoning 错误都回退一次。
    const options = {
      provider: route.provider,
      model: route.model,
      signal,
      messages,
      // [NEW refine-limit] 改写不需要长篇；封顶避免慢模型无限生成，温度略低更贴合原文。
      temperature: 0.4,
      maxTokens: 2400,
    }
    const consume = async (streamOptions) => {
      const stream = llmService.stream(streamOptions)
      let text = ''
      let usage = null
      let reasoningChars = 0
      for await (const chunk of stream) {
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
          text += chunk.text
          // [NEW refine-stream] 逐块回推给页面，慢模型也能看到字在出来。
          if (typeof onDelta === 'function') onDelta(chunk.text)
        } else if (chunk?.type === 'reasoning-delta' && typeof chunk.text === 'string') {
          // [NEW refine-think] 思考内容不走正文：只报累计字数，让页面知道模型没卡死。
          reasoningChars += chunk.text.length
          if (typeof onReasoning === 'function') onReasoning(chunk.text, reasoningChars)
        } else if (chunk?.type === 'usage' && chunk.usage) usage = chunk.usage
        else if (chunk?.type === 'finish') {
          if (chunk.reason?.kind === 'aborted') throw new Error('已停止')
          if (chunk.reason?.kind === 'error') throw new Error(String(chunk.reason?.failure?.message ?? '模型调用失败'))
        }
      }
      return { text, usage, reasoningChars }
    }
    // [NEW refine-none] 关思考要按端点支持的写法逐档试：
    //   1) 'none' —— Ollama 的 /v1 只认这个值（实测 <400ms 出正文）；
    //   2) 'off'  —— DSH 的标准档位，OpenAI 兼容网关通常认；
    //   3) 不带   —— 端点两个都不认时退回默认（可能仍会思考）。
    // 只有报错文本像「不支持的 reasoning/effort」才换下一档，其它错误直接抛。
    // [NEW refine-prompt] 提示词模式：这份提示词回不回得出东西还没人验证过，直接关思考代价最小
    // （短输出、看完就改）；只试这一档，不来回降级。正常生成才走 none→off→不传。
    const attempts = request.promptMode === true ? [{ reasoningEffort: 'none' }] : [{ reasoningEffort: 'none' }, { reasoningEffort: 'off' }, null]
    let result = null
    let lastError = null
    for (const attempt of attempts) {
      try {
        result = await consume(attempt === null ? options : { ...options, ...attempt })
        lastError = null
        break
      } catch (cause) {
        const message = String(cause?.message ?? cause)
        if (!/reasoning|effort|thinking/i.test(message)) throw cause
        lastError = cause
      }
    }
    if (result === null) throw lastError
    if (result.text.trim() === '') {
      // [NEW refine-think] 只有思考没有正文时，别报含糊的「没有返回内容」。
      if (result.reasoningChars > 0) {
        throw new Error(`模型只输出了 ${result.reasoningChars} 字思考内容，没有正文；换「跟随会话」之外的模型或调低思考档位再试`)
      }
      throw new Error('模型没有返回内容')
    }
    return result
  }

  // [NEW refine] 可用模型：列出 provider 和它们的模型。发现接口是网络/本地查询，
  // 逐个包 2.5 秒上限；列不出来的 provider 直接不显示（页面上仍有「跟随会话」）。
  function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), ms)
      Promise.resolve(promise).then(
        (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        (error) => {
          clearTimeout(timer)
          reject(error)
        },
      )
    })
  }

  async function listRefineModels() {
    if (llmService === undefined || typeof llmService.listProviders !== 'function') return []
    let providers = []
    try {
      providers = llmService.listProviders()
    } catch {
      return []
    }
    const groups = []
    for (const provider of Array.isArray(providers) ? providers.slice(0, 8) : []) {
      if (typeof provider?.id !== 'string' || provider.id === '') continue
      let models = []
      try {
        if (typeof llmService.listModels === 'function') {
          models = await withTimeout(llmService.listModels(provider.id), 2500)
        }
      } catch {
        models = []
      }
      if (!Array.isArray(models) || models.length === 0) continue
      groups.push({
        provider: provider.id,
        name: typeof provider.name === 'string' && provider.name !== '' ? provider.name : provider.id,
        models: models
          .filter((model) => typeof model?.id === 'string' && model.id !== '')
          .map((model) => ({
            id: model.id,
            name: typeof model.name === 'string' && model.name !== '' ? model.name : model.id,
          })),
      })
    }
    return groups
  }

  // [NEW refine-cancel] 正在跑的淬炼：runId -> AbortController。
  // 页面点「停止」时发一条 cancel 请求直接掐断上游，不再只依赖响应连接断开
  // （有的宿主封装不会转发 res 的 close）。
  const refineRuns = new Map()
  const MAX_REFINE_RUNS = 8

  const refineHandler = async (req, res) => {
    const denied = hostRejection(req)
    if (denied !== null) {
      send(res, denied, { ok: false, error: denied === 401 ? 'unauthorized' : 'forbidden' })
      return
    }
    const rejected = localRequestError(req)
    if (rejected !== '') {
      send(res, 403, { ok: false, error: rejected })
      return
    }
    if (req.method === 'GET') {
      try {
        // [NEW refine-prompt] 顺带把「每档的当前值 + 内置默认」给出去，页面按档位开提示词模式时要。
        const groups = await listRefineModels()
        const requested = new URL(req.url ?? REFINE_ROUTE, 'http://localhost').searchParams.get('session') ?? ''
        send(res, 200, {
          ok: true,
          groups,
          ...(requested === '' ? {} : { refinePrompts: refinePromptOverrides(requested) }),
        })
      } catch (error) {
        send(res, 500, { ok: false, error: String(error?.message ?? error) })
      }
      return
    }
    if (req.method !== 'POST') {
      send(res, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const controller = new AbortController()
    let finished = false
    let runId = ''
    // 页面关掉/点停止会断开响应；转成 abort 让上游尽快停。
    // 别监听 req 的 close：请求体读完后它也会触发，会把正常调用一起掐掉。
    if (typeof res.on === 'function') {
      res.on('close', () => {
        if (!finished) controller.abort()
      })
    }
    try {
      const body = await readJsonBody(req)
      // [NEW refine-cancel] 停止：按 runId 掐断，不要求草稿或路由。
      if (body.cancel === true) {
        runId = typeof body.runId === 'string' ? body.runId : ''
        const target = runId === '' ? undefined : refineRuns.get(runId)
        if (target !== undefined) target.abort()
        if (runId !== '') refineRuns.delete(runId)
        finished = true
        send(res, 200, { ok: true, cancelled: target !== undefined })
        return
      }
      const sessionId = typeof body.session === 'string' ? body.session : ''
      if (sessionId === '') {
        send(res, 400, { ok: false, error: 'missing session' })
        return
      }
      const text = clip(String(body.text ?? ''), MAX_REFINE_CHARS)
      if (text.trim() === '') {
        send(res, 400, { ok: false, error: '草稿是空的' })
        return
      }
      // [NEW refine] 页面显式选了模型就用它，否则跟随会话最近一次请求的路由。
      const pickProvider = typeof body.provider === 'string' ? clip(body.provider.trim(), 200) : ''
      const pickModel = typeof body.model === 'string' ? clip(body.model.trim(), 200) : ''
      const route = pickProvider !== '' && pickModel !== '' ? { provider: pickProvider, model: pickModel } : refineModelRoute(sessionId)
      if (route === null) {
        send(res, 400, {
          ok: false,
          error: '拿不到这个会话的模型路由：会话里还没有模型请求记录，插件配置里也没写 provider/model。',
        })
        return
      }
      // [FIX refine-prompt] promptMode 由页面传进来；buildRefineMessages 只用到 direction/prompt 等字段，
      // 这里显式带上，避免以后改返回结构时把它丢掉。
      const request = { ...buildRefineMessages(sessionId, { ...body, text }), text, promptMode: body.promptMode === true }
      // [NEW refine-cancel] 登记这次运行，供「停止」按 id 掐断。
      runId = typeof body.runId === 'string' ? clip(body.runId, 100) : ''
      if (runId !== '') {
        refineRuns.set(runId, controller)
        if (refineRuns.size > MAX_REFINE_RUNS) {
          const oldest = refineRuns.keys().next().value
          if (oldest !== undefined) refineRuns.delete(oldest)
        }
      }
      // [NEW refine-stream] 页面要流式就回 NDJSON：先 writeHead，再逐块写 delta。
      const streamMode = body.stream === true && typeof res.write === 'function'
      let writeLine = null
      if (streamMode) {
        res.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-cache',
          'x-accel-buffering': 'no',
        })
        writeLine = (payload) => {
          try {
            res.write(`${JSON.stringify(payload)}\n`)
          } catch {
            /* 客户端断开了 */
          }
        }
      }
      let result
      try {
        result = await callRefine(
          route,
          request,
          controller.signal,
          streamMode ? (delta) => writeLine({ type: 'delta', text: delta }) : null,
          streamMode ? (text) => writeLine({ type: 'reasoning', text }) : null,
        )
      } catch (error) {
        finished = true
        if (runId !== '') refineRuns.delete(runId)
        if (!streamMode) throw error
        writeLine({ type: 'error', error: String(error?.message ?? error) })
        res.end()
        return
      }
      finished = true
      if (runId !== '') refineRuns.delete(runId)
      if (streamMode) {
        writeLine({
          type: 'done',
          text: result.text,
          usage: result.usage ?? null,
          provider: route.provider,
          model: route.model,
        })
        res.end()
        return
      }
      send(res, 200, {
        ok: true,
        text: result.text,
        usage: result.usage ?? null,
        provider: route.provider,
        model: route.model,
      })
    } catch (error) {
      finished = true
      if (runId !== '') refineRuns.delete(runId)
      try {
        send(res, 500, { ok: false, error: String(error?.message ?? error) })
      } catch {
        /* 响应已经开始写了 */
      }
    }
  }

  ctx.inject(['llm'], (llmCtx) => {
    llmService = llmCtx.llm
  })

  // [NEW host-admission] DSH 宿主准入层；没有这个服务时 hostRejection() 返回 null，
  // 路由退回自写的回环/同源检查，所以这里必须是可选依赖。
  ctx.inject(['connection'], (connectionCtx) => {
    connectionService = connectionCtx.connection
    try {
      ctx.logger?.info?.('[gadget] host admission enabled (connection service)')
    } catch {
      /* 日志只是提示 */
    }
  })

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({ kind: 'exact', path: ROUTE, handler }), 'gadget: state route')
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'exact', path: PROMPT_ROUTE, handler: promptHandler }),
      'gadget: prompt route',
    )
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'exact', path: NOTES_ROUTE, handler: notesHandler }),
      'gadget: notes route',
    )
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'exact', path: REFINE_ROUTE, handler: refineHandler }),
      'gadget: refine route',
    )
    try {
      ctx.logger?.info?.(`[gadget] ready — ${ROUTE} on ${webCtx.webServer.getOrigin?.() ?? 'webServer'}`)
    } catch {
      /* origin 只在绑定后可用 */
    }
  })

  // ---------------------------------------------------------------------------
  // 不依赖 UI 的两条通道
  //
  // 桌面版/网页版靠 composer 下那个按钮；但 CLI、QQ 这类入口没有按钮，也没有
  // 一定存在的 webServer。所以同一个选择逻辑再开两条口：
  //   · 模型可调用的工具 `gadget_tool`（任何入口都通，用户在聊天里说一句就行）
  //   · 斜杠命令 `/tools`（有命令适配器的交互式入口，直接给用户用，不进模型上下文）
  // 三者写的是同一份 store、走同一个 syncSession，选哪个都一样生效。
  // ---------------------------------------------------------------------------

  /** 这个会话现在能看见的工具（按 agent 视图）。 */
  function catalogOf(sessionId) {
    const state = buildState(sessionId)
    const tools = []
    for (const group of state.groups) {
      for (const tool of group.tools) {
        tools.push({ name: tool.name, group: group.id, label: group.label, locked: tool.locked })
      }
    }
    return { state, tools }
  }

  /**
   * 把用户/模型写的目标解析成工具名集合。
   * 支持：all、分组 id（shell / mcp:rea / x:comfyui）、分组标签（终端与执行 / rea / rea · MCP）、
   * 精确工具名、前缀（mcp__rea__）、通配（mcp__rea__*）。
   */
  function resolveTargets(sessionId, spec) {
    const needle = String(spec ?? '').trim()
    if (needle.length === 0) return { error: '缺少目标' }
    const { tools } = catalogOf(sessionId)
    const restrictable = tools.filter((tool) => !tool.locked)
    if (restrictable.length === 0) return { error: '这个会话没有可开关的工具' }

    if (/^all$/i.test(needle) || needle === '全部') {
      return { names: restrictable.map((tool) => tool.name), label: '全部可关闭工具' }
    }

    const byName = restrictable.filter((tool) => tool.name === needle)
    if (byName.length > 0) return { names: byName.map((tool) => tool.name), label: needle }

    const normalise = (text) => text.toLowerCase().replace(/\s+/g, '').replace(/·/g, '').replace(/mcp$/u, '')
    const wanted = normalise(needle)
    const groups = new Map()
    for (const tool of restrictable) {
      const list = groups.get(tool.group) ?? []
      list.push(tool.name)
      groups.set(tool.group, list)
    }
    const groupIds = [...groups.keys()]
    const hitGroup = groupIds.find((id) => id.toLowerCase() === needle.toLowerCase())
      ?? groupIds.find((id) => normalise(id) === wanted)
      ?? groupIds.find((id) => id.startsWith('mcp:') && normalise(id.slice(4)) === wanted)
    if (hitGroup !== undefined) {
      const label = restrictable.find((tool) => tool.group === hitGroup)?.label ?? hitGroup
      return { names: groups.get(hitGroup), label }
    }
    const hitLabel = [...new Set(restrictable.map((tool) => tool.label))]
      .find((label) => normalise(label) === wanted)
    if (hitLabel !== undefined) {
      return { names: restrictable.filter((tool) => tool.label === hitLabel).map((tool) => tool.name), label: hitLabel }
    }

    if (needle.includes('*')) {
      const pattern = new RegExp(`^${needle.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`)
      const names = restrictable.filter((tool) => pattern.test(tool.name)).map((tool) => tool.name)
      if (names.length > 0) return { names, label: needle }
      return { error: `「${needle}」没有匹配到工具` }
    }

    const prefixed = restrictable.filter((tool) => tool.name.startsWith(needle)).map((tool) => tool.name)
    if (prefixed.length > 0) return { names: prefixed, label: `${needle}*` }

    return { error: `「${needle}」没有匹配到工具或分组（用 /tools 看分组名）` }
  }

  /** 写选择并立刻重装遮罩。`gadget_tool` 自己永不被关掉，免得把唯一的入口关了。 */
  function applySelection(sessionId, disabled) {
    const next = new Set()
    for (const name of disabled) if (name !== SWITCH_TOOL_NAME) next.add(name)
    store.set(sessionId, next)
    syncSession(sessionId)
    return buildState(sessionId)
  }

  function summaryLines(sessionId) {
    const state = buildState(sessionId)
    const lines = []
    for (const group of state.groups) {
      const closeable = group.tools.filter((tool) => !tool.locked)
      const off = closeable.filter((tool) => !tool.enabled).length
      const closed = closeable.length > 0 && off === closeable.length
      lines.push(`  ${closed ? '✕' : '·'} ${group.label} ${group.tools.length - off}/${group.tools.length}`)
    }
    return { state, lines }
  }

  function summaryText(sessionId) {
    const { state, lines } = summaryLines(sessionId)
    return [
      `工具：${state.counts.enabled}/${state.counts.total} 可用${state.mode === 'custom' ? '（有工具被关）' : ''}`,
      ...lines,
      '用法：/tools off <分组|工具|前缀> ｜ /tools on <…> ｜ /tools all on ｜ /tools all off',
    ].join('\n')
  }

  /** 工具执行时拿到的 agent：优先用 exec 上的，其次用驱动链上的发起者。 */
  function agentOf(exec) {
    if (exec?.agent !== undefined && exec.agent !== null) return exec.agent
    try {
      return ctx.agents.currentInitiator?.()
    } catch {
      return undefined
    }
  }

  /**
   * 执行一个开关动作。action: list | off | on | reset。
   * 返回给命令/工具的文本与状态。
   */
  function runAction(sessionId, action, target) {
    const verb = String(action ?? '').trim().toLowerCase()
    if (verb === '' || verb === 'list') return { ok: true, state: buildState(sessionId), text: summaryText(sessionId) }

    const disabled = store.disabled(sessionId)
    if (verb === 'reset') {
      const state = applySelection(sessionId, [])
      return { ok: true, state, text: `已恢复全部启用（${state.counts.total}/${state.counts.total}）` }
    }
    if (verb !== 'off' && verb !== 'on') return { ok: false, text: `不认识的动作「${action}」（用 list/off/on/reset）` }

    const specs = String(target ?? '').trim().split(/[\s,]+/).filter((part) => part.length > 0)
    if (specs.length === 0) return { ok: false, text: `要 ${verb} 什么？例如 /tools ${verb} rea` }

    const applied = []
    for (const spec of specs) {
      const resolved = resolveTargets(sessionId, spec)
      if (resolved.error !== undefined) return { ok: false, text: resolved.error }
      for (const name of resolved.names) {
        if (verb === 'off') disabled.add(name)
        else disabled.delete(name)
      }
      applied.push(`${resolved.label}（${resolved.names.length}）`)
    }

    const state = applySelection(sessionId, disabled)
    const now = verb === 'off' ? '已关闭' : '已启用'
    return {
      ok: true,
      state,
      text: `${now}：${applied.join('、')} → 现在 ${state.counts.enabled}/${state.counts.total} 可用（下一条消息生效）`,
    }
  }

  // --- 斜杠命令（有命令适配器的入口：CLI / 网页 composer） -------------------
  ctx.inject(['commands'], (commandCtx) => {
    commandCtx.effect(
      () =>
        commandCtx.commands.register({
          name: 'tools',
          description: '查看或开关本会话里模型可用的工具',
          input: { hint: '[off|on] <分组|工具名|前缀> | all on|all off | reset' },
          handler: ({ agent, rawInput }) => {
            const sessionId = sessionIdOf(agent)
            if (sessionId === undefined) return { kind: 'error', text: '拿不到会话 id' }
            const input = String(rawInput ?? '').trim()
            // `all on` / `all off` 这种「动词在前」的写法也认
            const allFirst = /^(all|全部)\s+(on|off|启用|关闭)$/i.exec(input)
            const [word, ...rest] = input.split(/\s+/)
            const result = allFirst !== null
              ? runAction(sessionId, allFirst[2].toLowerCase().replace('启用', 'on').replace('关闭', 'off'), 'all')
              : runAction(sessionId, word === undefined ? 'list' : word, rest.join(' '))
            return { kind: result.ok ? 'success' : 'error', text: result.text }
          },
        }),
      'gadget: /tools command',
    )
  })

  // --- 模型可调用的工具（任何入口都通，包括 QQ / headless） -------------------
  try {
    const definition = {
      name: SWITCH_TOOL_NAME,
      description:
        'View or toggle available tools for the current session. Use WHEN the user requests to disable/enable specific tool categories. Disabled tools are removed from the prompt. Takes effect on the next message.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list', 'off', 'on', 'reset'],
            description: 'list 只看；off 关闭；on 启用；reset 全部启用',
          },
          target: {
            type: 'string',
            description: '分组名（如 rea、终端与执行、mcp:rea）、精确工具名、前缀（mcp__rea__）或 all；list/reset 可省略',
          },
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            action: { type: 'string' },
            enabled: { type: 'number' },
            total: { type: 'number' },
            message: { type: 'string' },
          },
          required: ['ok', 'message'],
          additionalProperties: false,
        },
        render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
      },
      async execute(args, exec) {
        const sessionId = sessionIdOf(agentOf(exec) ?? {})
        if (sessionId === undefined) {
          return { ok: false, action: String(args?.action ?? ''), message: '拿不到当前会话，无法改工具开关' }
        }
        const result = runAction(sessionId, args?.action, args?.target)
        return {
          ok: result.ok,
          action: String(args?.action ?? ''),
          enabled: result.state?.counts?.enabled ?? 0,
          total: result.state?.counts?.total ?? 0,
          message: result.text,
        }
      },
    }
    ctx.effect(() => ctx.tools.register(definition), 'gadget: gadget_tool tool')
  } catch (error) {
    warn('registering gadget_tool failed', error)
  }

  // --- 记忆工具（gadget_skim / gadget_ingest / gadget_remove / gadget_distill） --
  // 一个会话一个目录、一个分区一个子目录、一条笔记一个 txt（会话内全局编号）。
  // 模型只能看见「当前分区」；skim 只读头部列标题，ingest 才读正文。
  // [MOD notes] 旧版是「一轮一个 txt」，readMeta 会自动升级成按条编号。
  try {
    const memoryOutput = {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
        },
        required: ['ok', 'message'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    }

    const registerTool = (definition) => {
      ctx.effect(() => ctx.tools.register(definition), `gadget: ${definition.name} tool`)
    }

    registerTool({
      name: 'gadget_skim',
      description:
        '列出手记目录：每条一行「#编号 时间 标题」。标题是写笔记时自己起的，通常已经包含关键信息；要看某条的正文，用 gadget_ingest 按编号取。只显示当前分区。',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: memoryOutput,
      async execute(_args, exec) {
        const sessionId = sessionIdOf(agentOf(exec) ?? {})
        if (sessionId === undefined) return { ok: false, message: '拿不到当前会话，读不了手记' }
        const { zones, zone } = activeZone(stateDir, sessionId)
        if (zones.length === 0) {
          return { ok: true, message: '本会话还没有分区；用 gadget_distill 写第一条笔记时会自动建默认分区。' }
        }
        if (zone === null) {
          return {
            ok: false,
            message: `本会话有分区（${zones.join('、')}），但还没选「当前分区」，模型看不到手记。`,
          }
        }
        // [NEW note-tag] 废件只在界面里看：模型侧 skim 不列（ingest/remove 不额外拦）。
        const all = listNotes(stateDir, sessionId, zone)
        const notes = all.filter((note) => note.tag !== 'junk')
        if (notes.length === 0) {
          return {
            ok: true,
            message:
              all.length === 0
                ? `分区「${zone}」里还没有手记。`
                : `分区「${zone}」里没有可列出的手记（废件不显示）。`,
          }
        }
        // 新→旧：编号是创建顺序，倒着列更容易看到最近记的东西。
        const lines = notes
          .slice()
          .reverse()
          .map((note) => [
            `#${note.n}`,
            note.tag === 'critical' ? '★' : '',
            noteTime(note.at),
            note.title,
          ].filter(Boolean).join(' '))
        const header = [`本会话手记（分区「${zone}」，共 ${notes.length} 条；新→旧）`]
        if (notes.some((note) => note.tag === 'critical')) header.push('★=重点')
        return {
          ok: true,
          message: [...header, ...lines].join('\n'),
        }
      },
    })

    registerTool({
      name: 'gadget_ingest',
      description:
        '按编号取出手记正文（单次最多 20000 字）。n 取一条，ns 一次取多条；编号来自 gadget_skim。标题已经够用时不用取正文。',
      parameters: {
        type: 'object',
        properties: {
          n: { type: 'number', description: '单条编号（只取一条时用）' },
          ns: { type: 'array', items: { type: 'number' }, description: '多条编号（批量取时用，如 [1, 2, 5]）' },
        },
        additionalProperties: false,
      },
      output: memoryOutput,
      async execute(args, exec) {
        const sessionId = sessionIdOf(agentOf(exec) ?? {})
        if (sessionId === undefined) return { ok: false, message: '拿不到当前会话，读不了手记' }
        const requested =
          Array.isArray(args?.ns) && args.ns.length > 0 ? args.ns : args?.n !== undefined ? [args.n] : []
        const list = []
        for (const value of requested) {
          const n = Number(value)
          // [MOD usage-note] #0 是保留给「使用说明」的，所以 0 也允许读/删。
          if (!Number.isInteger(n) || n < 0) {
            return { ok: false, message: '编号必须是非负整数（gadget_skim 里的 #数字）' }
          }
          if (!list.includes(n)) list.push(n)
        }
        if (list.length === 0) return { ok: false, message: '给 n（单条）或 ns（数组，批量）其中一个。' }
        const { zones, zone } = activeZone(stateDir, sessionId)
        if (zone === null) {
          return {
            ok: false,
            message:
              zones.length === 0
                ? '本会话还没有分区。'
                : `本会话有分区（${zones.join('、')}），但还没选「当前分区」。`,
          }
        }
        const sections = []
        const missing = []
        const elsewhere = []
        for (const n of list) {
          const note = readNote(stateDir, sessionId, zone, n)
          if (note === null) {
            const other = findNoteZone(stateDir, sessionId, n)
            if (other !== null && other !== zone) elsewhere.push(`#${n}（分区「${other}」）`)
            else missing.push(`#${n}`)
            continue
          }
          const body = String(note.body ?? '')
          const head = [`#${note.n}`, noteTime(note.at), note.title].filter(Boolean).join(' ')
          sections.push(body.trim() === '' ? `${head}\n（这条笔记没有正文）` : `${head}\n\n${body}`)
        }
        if (sections.length === 0) {
          const reasons = []
          if (missing.length > 0) reasons.push(`当前分区没有 ${missing.join('、')}`)
          if (elsewhere.length > 0) reasons.push(`${elsewhere.join('、')} 在别的分区，先切过去`)
          return { ok: false, message: `${reasons.join('；')}。用 gadget_skim 看现有编号。` }
        }
        let message = sections.join('\n\n')
        let truncated = false
        if (message.length > MAX_INGEST_CHARS) {
          message = `${message.slice(0, MAX_INGEST_CHARS)}…`
          truncated = true
        }
        const tails = []
        if (truncated) tails.push(`（已截断到 ${MAX_INGEST_CHARS} 字）`)
        if (missing.length > 0) tails.push(`没有找到：${missing.join('、')}`)
        if (elsewhere.length > 0) tails.push(`不在当前分区：${elsewhere.join('、')}`)
        return { ok: true, message: tails.length > 0 ? `${message}\n\n${tails.join('\n')}` : message }
      },
    })

    registerTool({
      name: 'gadget_remove',
      description:
        '删除手记（按编号）。n 删一条，ns 一次删多条；编号来自 gadget_skim。删掉就找不回来了，确认是过时或记错的再删。不允许删除被标记为重点的手记',
      parameters: {
        type: 'object',
        properties: {
          n: { type: 'number', description: '单条编号（只删一条时用）' },
          ns: { type: 'array', items: { type: 'number' }, description: '多条编号（批量删时用，如 [1, 2, 5]）' },
        },
        additionalProperties: false,
      },
      output: memoryOutput,
      async execute(args, exec) {
        const sessionId = sessionIdOf(agentOf(exec) ?? {})
        if (sessionId === undefined) return { ok: false, message: '拿不到当前会话，删不了手记' }
        const requested =
          Array.isArray(args?.ns) && args.ns.length > 0 ? args.ns : args?.n !== undefined ? [args.n] : []
        const list = []
        for (const value of requested) {
          const n = Number(value)
          // [MOD usage-note] #0 是保留给「使用说明」的，所以 0 也允许读/删。
          if (!Number.isInteger(n) || n < 0) {
            return { ok: false, message: '编号必须是非负整数（gadget_skim 里的 #数字）' }
          }
          if (!list.includes(n)) list.push(n)
        }
        if (list.length === 0) return { ok: false, message: '给 n（单条）或 ns（数组，批量）其中一个。' }
        const { zones, zone } = activeZone(stateDir, sessionId)
        if (zone === null) {
          return {
            ok: false,
            message:
              zones.length === 0
                ? '本会话还没有分区。'
                : `本会话有分区（${zones.join('、')}），但还没选「当前分区」。`,
          }
        }
        const removed = []
        const missing = []
        const elsewhere = []
        const failed = []
        for (const n of list) {
          const note = readNote(stateDir, sessionId, zone, n)
          if (note === null) {
            const other = findNoteZone(stateDir, sessionId, n)
            if (other !== null && other !== zone) elsewhere.push(`#${n}（分区「${other}」）`)
            else missing.push(`#${n}`)
            continue
          }
          if (removeNote(stateDir, sessionId, zone, n)) removed.push(`#${n}（${note.title}）`)
          else failed.push(`#${n}`)
        }
        if (removed.length === 0) {
          const reasons = []
          if (missing.length > 0) reasons.push(`当前分区没有 ${missing.join('、')}`)
          if (elsewhere.length > 0) reasons.push(`${elsewhere.join('、')} 在别的分区`)
          if (failed.length > 0) reasons.push(`${failed.join('、')} 删除失败（文件可能已经不在了）`)
          return { ok: false, message: `${reasons.join('；')}。用 gadget_skim 看现有编号。` }
        }
        const tails = []
        if (missing.length > 0) tails.push(`没有找到：${missing.join('、')}`)
        if (elsewhere.length > 0) tails.push(`不在当前分区：${elsewhere.join('、')}`)
        if (failed.length > 0) tails.push(`删除失败：${failed.join('、')}`)
        const head = `已删除 ${removed.join('、')}。`
        // [NEW notes-notice] 删除不提醒，但基线要跟上，否则「删了又加」会被当成新增。
        try {
          store.setNotesSeen(sessionId, notesSignature(sessionId))
        } catch {
          /* 基线刷新失败不影响删除结果 */
        }
        return { ok: true, message: tails.length > 0 ? `${head}\n${tails.join('\n')}` : head }
      },
    })

    registerTool({
      name: 'gadget_distill',
      description:
        '写一条手记。参数是一条文本：有冒号/换行时，冒号/换行前是标题（自由写，尽量让人一看就知道这条是什么），之后是正文（想写什么写什么，可以换行）。没有冒号也没有换行时，标题取前 200 字，整条原文同时放进正文。标题最多 200 字。编号自动分配。只有确实值得记（结论、决定、改了哪里、下次要知道的函数）才调用；寒暄、重复失败、没有结论的轮次不要调用。',
      parameters: {
        type: 'object',
        properties: {
          text: {
            type: 'string',
            description: '一条手记，形如「标题: 内容」或「标题（换行）内容」；用第一个冒号或换行分隔标题和正文',
          },
        },
        required: ['text'],
        additionalProperties: false,
      },
      output: memoryOutput,
      async execute(args, exec) {
        const sessionId = sessionIdOf(agentOf(exec) ?? {})
        if (sessionId === undefined) return { ok: false, message: '拿不到当前会话，写不了手记' }
        const raw = String(args?.text ?? '')
        const separator = noteSeparator(raw)
        // 没有分隔符时：标题取前 200 字，正文保留整条原文（不做 200 字限制）。
        const title = clip(oneLine(separator < 0 ? raw : raw.slice(0, separator)), TITLE_LIMIT)
        const body = separator < 0 ? raw : raw.slice(separator + 1).replace(/^\s+/, '')
        if (title === '') {
          return { ok: false, message: '标题不能空：第一行或第一个冒号前面要是标题。' }
        }
        const { zones, zone } = activeZone(stateDir, sessionId)
        let targetZone = zone
        if (targetZone === null) {
          // [MOD usage-note] 没有当前分区时：确保 main 存在并设为当前。
          // 使用说明区默认不是当前区，所以新会话第一次 distill 会走到这里，自动开一个干活的区。
          if (!zones.includes(MAIN_ZONE)) {
            const created = createZone(stateDir, sessionId, MAIN_ZONE, { allowReserved: true })
            if (!created.ok) return { ok: false, message: created.error }
          }
          const activated = setActiveZone(stateDir, sessionId, MAIN_ZONE)
          if (!activated.ok) return { ok: false, message: activated.error }
          targetZone = MAIN_ZONE
        }
        const n = allocateNote(stateDir, sessionId)
        writeNote(stateDir, sessionId, targetZone, n, {
          title,
          body,
          at: new Date().toISOString(),
        })
        // [NEW notes-notice] 模型自己写的不算「用户变更」：立刻把基线推到最新。
        try {
          store.setNotesSeen(sessionId, notesSignature(sessionId))
        } catch {
          /* 基线刷新失败不影响写入 */
        }
        return { ok: true, message: `已记下 #${n}（分区「${targetZone}」）：${title}` }
      },
    })
  } catch (error) {
    warn('registering gadget memory tools failed', error)
  }
}

