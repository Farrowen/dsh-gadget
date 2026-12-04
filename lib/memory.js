// dsh-gadget 的记忆存储层：一条笔记一个 txt，会话内全局编号。
//
// 目录结构（stateDir 默认 ~/.dsh/dsh-gadget）：
//   sessions/<sessionId>/meta.json            { version: 2, active: '<区名>', nextNote: 8 }
//   sessions/<sessionId>/<区名>/00001.txt     一条笔记
//
// 文件格式（头部可单独读，读到第一个独立的 --- 为止）：
//   title: 标题（自由文本，单行）
//   at: 2026-12-02T03:20:00.000Z
//   turn: 12                                  （可选，旧数据里可能有）
//   ---
//   正文，想写什么写什么
//
// 编号是「会话内全局」的：同一个会话的所有分区共享 00001、00002…，只增不复用；
// 这样笔记挪到别的区不用改名，模型侧的编号也永远稳定。
//
// [MOD notes] 旧版是「一轮一个 txt」，文件名即轮次号、头部带 tags/abstract/summary。
// 读 meta 时如果发现 version < 2，会把这些旧文件按轮次顺序重编号成 00001…；旧头部里
// 的 abstract 当标题、正文原样保留，tags 不再使用。

import fs from 'node:fs'
import path from 'node:path'

export const MAIN_ZONE = 'main'

/** 读头部时最多读这么多字节；头部里没有 --- 再回退读整文件。 */
export const HEADER_READ_BYTES = 4096

/** 一条笔记的文件名：至少 5 位数字，超过 99999 自然变长。 */
export const NOTE_FILE = /^(\d{5,})\.txt$/

/** 标题上限：标题会进 skim 列表，太长就扫不动了。 */
export const TITLE_LIMIT = 200

/**
 * [NEW note-tag] 笔记标签：critical=重点，junk=废件。头部多一行 `tag: <值>`，
 * 没有这一行就是普通笔记，老文件不用迁移。标签只由用户在 UI 里拖动设置，
 * 模型工具（gadget_distill）没有这个参数。
 */
export const NOTE_TAGS = ['critical', 'junk']

/** 旧版「一轮一文件」也是这个命名，升级时按它收集。 */
const TURN_FILE = NOTE_FILE

const NOTE_NAME = (n) => `${String(n).padStart(5, '0')}.txt`

export function noteName(n) {
  return NOTE_NAME(n)
}

/** 会话 id 直接当目录名；别的字符换成下划线，避免路径逃逸。 */
export function safeSessionId(sessionId) {
  const value = String(sessionId ?? '').replace(/[^A-Za-z0-9._-]/g, '_')
  return value === '' ? 'unknown' : value
}

export function sessionDir(stateDir, sessionId) {
  return path.join(stateDir, 'sessions', safeSessionId(sessionId))
}

export function zoneDir(stateDir, sessionId, zone) {
  return path.join(sessionDir(stateDir, sessionId), zone)
}

/** [NEW usage-note] 会话是否已经有存储：种子化只认「还完全没有 meta.json」的会话。 */
export function hasMeta(stateDir, sessionId) {
  return fs.existsSync(metaFile(stateDir, sessionId))
}

function metaFile(stateDir, sessionId) {
  return path.join(sessionDir(stateDir, sessionId), 'meta.json')
}

/** 单行化：标题里不允许换行，连续空白压成一个空格。 */
export function oneLine(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

/** 按码点裁断，超长时保留 limit-1 个字符再加省略号。 */
export function clip(text, limit) {
  const chars = Array.from(String(text ?? ''))
  if (chars.length <= limit) return chars.join('')
  return `${chars.slice(0, Math.max(0, limit - 1)).join('')}…`
}

/**
 * 分区名：目录名即区名。空、`.`、`..`、路径分隔符、Windows 非法字符、
 * 控制字符、首尾点/空格、超过 32 字都拒绝。
 */
export function normalizeZoneName(rawName) {
  const name = String(rawName ?? '').trim()
  if (name === '') return { ok: false, error: '分区名不能为空' }
  if (name === '.' || name === '..') return { ok: false, error: '分区名不能是 . 或 ..' }
  if (/[\\/:*?"<>|]/.test(name)) {
    return { ok: false, error: '分区名不能包含 \\ / : * ? " < > | 这些字符' }
  }
  if (/[\u0000-\u001f]/.test(name)) return { ok: false, error: '分区名不能包含控制字符' }
  if (name !== name.replace(/^[. ]+|[. ]+$/g, '')) {
    return { ok: false, error: '分区名不能以点或空格开头/结尾' }
  }
  if (name.length > 32) return { ok: false, error: '分区名最长 32 个字' }
  return { ok: true, name }
}

/** [NEW zone-desc] 分区备注：最多 5 行、400 码点；统一换行符，多余行直接丢弃。 */
export const ZONE_DESC_LINES = 5
export const ZONE_DESC_LIMIT = 400

function normalizeDescs(raw) {
  const out = {}
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [name, value] of Object.entries(raw)) {
    if (typeof name !== 'string' || typeof value !== 'string') continue
    const text = normalizeZoneDesc(value)
    if (text !== '') out[name] = text
  }
  return out
}

export function normalizeZoneDesc(rawText) {
  const text = String(rawText ?? '').replace(/\r\n?/g, '\n')
  const lines = text.split('\n').slice(0, ZONE_DESC_LINES)
  return Array.from(lines.join('\n')).slice(0, ZONE_DESC_LIMIT).join('')
}

export function zoneDesc(stateDir, sessionId, zone) {
  const value = readMeta(stateDir, sessionId).descs?.[zone]
  return typeof value === 'string' ? value : ''
}

/** 一次读全部分区备注，供列表快照用（避免每个区读一遍 meta.json）。 */
export function zoneDescs(stateDir, sessionId) {
  return readMeta(stateDir, sessionId).descs ?? {}
}

export function setZoneDesc(stateDir, sessionId, rawName, rawText) {
  const name = String(rawName ?? '').trim()
  if (!listZoneNames(stateDir, sessionId).includes(name)) return { ok: false, error: `没有分区「${name}」` }
  const meta = readMeta(stateDir, sessionId)
  const descs = { ...(meta.descs ?? {}) }
  const text = normalizeZoneDesc(rawText)
  if (text === '') delete descs[name]
  else descs[name] = text
  writeMeta(stateDir, sessionId, { ...meta, descs })
  return { ok: true, name, desc: text }
}

function readMetaRaw(stateDir, sessionId) {
  const file = metaFile(stateDir, sessionId)
  let data
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    data = null
  }
  const meta = data !== null && typeof data === 'object' ? data : {}
  return {
    version: Number(meta.version) || 1,
    active: typeof meta.active === 'string' ? meta.active : '',
    nextNote: Number(meta.nextNote) || 0,
    // [NEW zone-desc] 分区备注：纯 UI 文本，模型看不到（{ 区名: '多行文本' }）。
    descs: normalizeDescs(meta.descs),
  }
}

function writeMeta(stateDir, sessionId, meta) {
  const file = metaFile(stateDir, sessionId)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const payload = {
    version: 2,
    active: typeof meta?.active === 'string' ? meta.active : '',
    nextNote: Math.max(1, Math.floor(Number(meta?.nextNote) || 1)),
    descs: normalizeDescs(meta?.descs),
  }
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
  return payload
}

/** 读 meta；版本 < 2 时先升级旧存储。 */
export function readMeta(stateDir, sessionId) {
  const raw = readMetaRaw(stateDir, sessionId)
  if (raw.version >= 2) return raw
  if (!fs.existsSync(sessionDir(stateDir, sessionId))) {
    return { version: 2, active: '', nextNote: 1 }
  }
  return upgradeStore(stateDir, sessionId) ?? { version: 2, active: raw.active, nextNote: 1 }
}

// ---------------------------------------------------------------------------
// [NEW refine-prompt] 构想淬炼的四档 system 提示词：会话级，存进该会话的 meta.json
// （`refines: [..]`，档位下标对应滑块）。它影响「这个会话怎么被改写」，所以跟着手记一起
// 放在会话目录里，而不是混在工具全局的 state.json 里。
// ---------------------------------------------------------------------------

/** 读四档提示词覆盖；缺失或非法一律当空串（空串 = 用内置默认）。 */
export function readRefinePrompts(stateDir, sessionId, count) {
  const size = Math.max(0, Math.floor(Number(count) || 0))
  let raw = null
  try {
    raw = JSON.parse(fs.readFileSync(metaFile(stateDir, sessionId), 'utf8'))
  } catch {
    raw = null
  }
  const list = raw !== null && typeof raw === 'object' && Array.isArray(raw.refines) ? raw.refines : []
  return Array.from({ length: size }, (_, index) => {
    const value = list[index]
    return typeof value === 'string' ? value : ''
  })
}

/**
 * 写某一档提示词。空文本 = 删掉覆盖（回到内置默认）。
 * 会话还没有目录/没有 meta 时直接拒绝：让页面先有手记再存提示词，避免为了一个提示词
 * 凭空建出会话目录、把「新会话」的种子化条件搅乱。
 */
export function setRefinePrompt(stateDir, sessionId, index, text) {
  const at = Math.floor(Number(index))
  if (!Number.isInteger(at) || at < 0) return { ok: false, error: '档位必须是非负整数' }
  if (!hasMeta(stateDir, sessionId)) {
    return { ok: false, error: '这个会话还没有手记存储（先用 gadget_distill 记一条），提示词暂时无处置放' }
  }
  const raw = readMetaRaw(stateDir, sessionId)
  const prompts = readRefinePrompts(stateDir, sessionId, at + 1)
  prompts[at] = typeof text === 'string' ? text : ''
  const file = metaFile(stateDir, sessionId)
  // 只动 refines，其余字段原样保留（包括将来 meta 里新增的东西）。
  let meta = {}
  try {
    meta = JSON.parse(fs.readFileSync(file, 'utf8')) ?? {}
  } catch {
    meta = {}
  }
  const next = Array.from({ length: at + 1 }, (_, k) => prompts[k] ?? '')
  if (next.every((value) => value === '')) delete meta.refines
  else meta.refines = next
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify({ ...meta, version: 2 }, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
  return { ok: true, prompts: readRefinePrompts(stateDir, sessionId, at + 1) }
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}

export function listZoneNames(stateDir, sessionId) {
  const root = sessionDir(stateDir, sessionId)
  let entries
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

/** 当前分区：meta.active 不在目录列表里时当作「没选」。 */
export function readZoneState(stateDir, sessionId) {
  const meta = readMeta(stateDir, sessionId)
  const zones = listZoneNames(stateDir, sessionId)
  const active = meta.active !== '' && zones.includes(meta.active) ? meta.active : null
  return { zones, active }
}

export function activeZone(stateDir, sessionId) {
  const { zones, active } = readZoneState(stateDir, sessionId)
  return { zones, zone: active }
}

export function createZone(stateDir, sessionId, rawName, options = {}) {
  const normalized = normalizeZoneName(rawName)
  if (!normalized.ok) return normalized
  const name = normalized.name
  if (!options.allowReserved && name.toLowerCase() === MAIN_ZONE) {
    return {
      ok: false,
      error: `「${MAIN_ZONE}」是保留分区名：没有分区时写第一条笔记会自动建它；手动建的区请换个名字`,
    }
  }
  const dir = zoneDir(stateDir, sessionId, name)
  if (fs.existsSync(dir)) return { ok: false, error: `分区「${name}」已经存在` }
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch (error) {
    return { ok: false, error: `建分区失败：${String(error?.message ?? error)}` }
  }
  const meta = readMeta(stateDir, sessionId)
  if (meta.active === '') writeMeta(stateDir, sessionId, { ...meta, active: name })
  return { ok: true, name }
}

export function setActiveZone(stateDir, sessionId, rawName) {
  const name = String(rawName ?? '').trim()
  if (name === '') return { ok: false, error: '分区名不能为空' }
  const zones = listZoneNames(stateDir, sessionId)
  if (!zones.includes(name)) return { ok: false, error: `没有分区「${name}」` }
  const meta = readMeta(stateDir, sessionId)
  writeMeta(stateDir, sessionId, { ...meta, active: name })
  return { ok: true, name }
}

/** [NEW usage-note] 清掉当前分区（模板写 active:false 时用：区在，但不当当前区）。 */
export function clearActiveZone(stateDir, sessionId) {
  const meta = readMeta(stateDir, sessionId)
  writeMeta(stateDir, sessionId, { ...meta, active: '' })
  return { ok: true }
}

export function renameZone(stateDir, sessionId, fromRaw, toRaw) {
  const from = String(fromRaw ?? '').trim()
  const normalized = normalizeZoneName(toRaw)
  if (!normalized.ok) return normalized
  const to = normalized.name
  if (to.toLowerCase() === MAIN_ZONE) return { ok: false, error: `「${MAIN_ZONE}」是保留分区名` }
  const fromDir = zoneDir(stateDir, sessionId, from)
  const toDir = zoneDir(stateDir, sessionId, to)
  if (!fs.existsSync(fromDir)) return { ok: false, error: `没有分区「${from}」` }
  if (fs.existsSync(toDir)) return { ok: false, error: `分区「${to}」已经存在` }
  try {
    fs.renameSync(fromDir, toDir)
  } catch (error) {
    return { ok: false, error: `改名失败：${String(error?.message ?? error)}` }
  }
  const meta = readMeta(stateDir, sessionId)
  const patch = { ...meta }
  if (meta.active === from) patch.active = to
  // [NEW zone-desc] 备注跟着区名走，否则改名后备注会留在旧名字下。
  if (meta.descs?.[from] !== undefined) {
    const descs = { ...meta.descs }
    descs[to] = descs[from]
    delete descs[from]
    patch.descs = descs
  }
  writeMeta(stateDir, sessionId, patch)
  return { ok: true, name: to }
}

export function removeZone(stateDir, sessionId, rawName) {
  const name = String(rawName ?? '').trim()
  const { zones, active } = readZoneState(stateDir, sessionId)
  if (!zones.includes(name)) return { ok: false, error: `没有分区「${name}」` }
  if (name === active) {
    return { ok: false, error: `分区「${name}」是当前分区，不能删；先切到别的区` }
  }
  const notes = safeReaddir(zoneDir(stateDir, sessionId, name)).filter((file) => NOTE_FILE.test(file))
  if (notes.length > 0) {
    return { ok: false, error: `分区「${name}」里还有 ${notes.length} 条笔记，先把它们删掉或挪走` }
  }
  try {
    fs.rmdirSync(zoneDir(stateDir, sessionId, name))
  } catch (error) {
    return { ok: false, error: `删分区失败：${String(error?.message ?? error)}` }
  }
  return { ok: true }
}

// ---------------------------------------------------------------------------
// 笔记文件
// ---------------------------------------------------------------------------

function notePath(stateDir, sessionId, zone, n) {
  return path.join(zoneDir(stateDir, sessionId, zone), NOTE_NAME(n))
}

/** 生成文件内容：头部 + --- + 正文。 */
export function formatNote({ title, body = '', at, turn, tag } = {}) {
  const when = typeof at === 'string' && at !== '' ? at : new Date().toISOString()
  const lines = [`title: ${clip(oneLine(title), TITLE_LIMIT)}`, `at: ${when}`]
  if (Number.isInteger(turn) && turn > 0) lines.push(`turn: ${turn}`)
  // [NEW note-tag] 标签只由用户在 UI 里打；模型工具没有这个参数，旧文件没这行就是普通。
  const normalizedTag = NOTE_TAGS.includes(String(tag ?? '').toLowerCase()) ? String(tag).toLowerCase() : ''
  if (normalizedTag !== '') lines.push(`tag: ${normalizedTag}`)
  lines.push('---', String(body ?? ''))
  return `${lines.join('\n')}\n`
}

/** 解析文件内容；第一个独立的 --- 之前是头部，之后全是正文。 */
export function parseNoteText(text, n = 0) {
  const raw = String(text ?? '')
  const lines = raw.split(/\r?\n/)
  let separator = -1
  for (let index = 0; index < lines.length; index += 1) {
    if (/^---\s*$/.test(lines[index])) {
      separator = index
      break
    }
  }
  const headerLines = separator < 0 ? lines : lines.slice(0, separator)
  // [FIX body-eol] 文件末尾一定有一个换行（formatNote 补的），正文不该把它算进去。
  const body = separator < 0 ? '' : lines.slice(separator + 1).join('\n').replace(/\n$/, '')
  const header = {}
  for (const line of headerLines) {
    const match = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line)
    if (match !== null) header[match[1].toLowerCase()] = match[2]
  }
  const firstBodyLine = body.split(/\r?\n/).map((line) => line.trim()).find((line) => line !== '') ?? ''
  const title = clip(oneLine(header.title ?? header.abstract ?? firstBodyLine), TITLE_LIMIT)
  return {
    n,
    title,
    body,
    at: typeof header.at === 'string' ? header.at : '',
    turn: Number(header.turn) > 0 ? Number(header.turn) : null,
    // [NEW note-tag] 白名单外的值（手写的、旧版的）一律当普通笔记。
    tag: NOTE_TAGS.includes(String(header.tag ?? '').trim().toLowerCase()) ? String(header.tag).trim().toLowerCase() : null,
  }
}

function readHeaderText(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const buffer = Buffer.alloc(HEADER_READ_BYTES)
    const read = fs.readSync(fd, buffer, 0, buffer.length, 0)
    return buffer.subarray(0, read).toString('utf8')
  } finally {
    fs.closeSync(fd)
  }
}

/** 只读头部；头部里没有 --- 时（异常文件）回退读整文件。 */
export function readNoteHeader(stateDir, sessionId, zone, n) {
  const file = notePath(stateDir, sessionId, zone, n)
  let text
  try {
    text = readHeaderText(file)
  } catch {
    return null
  }
  if (!/^---\s*$/m.test(text)) {
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {
      return null
    }
  }
  return parseNoteText(text, n)
}

/** 一个分区里的笔记，按编号升序；坏文件跳过。 */
export function listNotes(stateDir, sessionId, zone) {
  const dir = zoneDir(stateDir, sessionId, zone)
  const notes = []
  for (const file of safeReaddir(dir)) {
    const match = NOTE_FILE.exec(file)
    if (match === null) continue
    const n = Number(match[1])
    // [MOD usage-note] #0 是内置「使用说明」，列表里也要带上。
    if (!Number.isSafeInteger(n) || n < 0) continue
    const header = readNoteHeader(stateDir, sessionId, zone, n)
    if (header !== null) notes.push(header)
  }
  notes.sort((left, right) => left.n - right.n)
  return notes
}

/** 读一条笔记（含正文）；不存在返回 null。 */
export function readNote(stateDir, sessionId, zone, n) {
  // [MOD usage-note] 允许 #0（内置使用说明）。
  if (!Number.isSafeInteger(n) || n < 0) return null
  let text
  try {
    text = fs.readFileSync(notePath(stateDir, sessionId, zone, n), 'utf8')
  } catch {
    return null
  }
  return parseNoteText(text, n)
}

/** 原子写一条笔记。 */
export function writeNote(stateDir, sessionId, zone, n, { title, body = '', at, turn, tag } = {}) {
  // [MOD usage-note] 允许 #0（内置使用说明）。
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`笔记编号不合法：${n}`)
  const dir = zoneDir(stateDir, sessionId, zone)
  fs.mkdirSync(dir, { recursive: true })
  const file = notePath(stateDir, sessionId, zone, n)
  const tmp = path.join(dir, `.${NOTE_NAME(n)}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`)
  fs.writeFileSync(tmp, formatNote({ title, body, at, turn, tag }), 'utf8')
  fs.renameSync(tmp, file)
  const normalizedTag = NOTE_TAGS.includes(String(tag ?? '').toLowerCase()) ? String(tag).toLowerCase() : null
  return { n, title: clip(oneLine(title), TITLE_LIMIT), body, at, turn, tag: normalizedTag }
}

export function removeNote(stateDir, sessionId, zone, n) {
  try {
    fs.unlinkSync(notePath(stateDir, sessionId, zone, n))
    return true
  } catch {
    return false
  }
}

/**
 * 分配下一个编号：会话内全局，取 max(meta.nextNote, 所有分区现有最大编号 + 1)。
 * 先把 nextNote 写回再返回，崩了也只留空号，不会重号。
 */
export function allocateNote(stateDir, sessionId) {
  const meta = readMeta(stateDir, sessionId)
  let max = 0
  for (const zone of listZoneNames(stateDir, sessionId)) {
    for (const file of safeReaddir(zoneDir(stateDir, sessionId, zone))) {
      const match = NOTE_FILE.exec(file)
      if (match !== null) max = Math.max(max, Number(match[1]))
    }
  }
  const n = Math.max(meta.nextNote || 1, max + 1)
  writeMeta(stateDir, sessionId, { ...meta, nextNote: n + 1 })
  return n
}

/** 编号在哪个分区；都不在返回 null。 */
export function findNoteZone(stateDir, sessionId, n) {
  for (const zone of listZoneNames(stateDir, sessionId)) {
    if (fs.existsSync(notePath(stateDir, sessionId, zone, n))) return zone
  }
  return null
}

/** [NEW notes-ui] 一条笔记挪到另一个分区；编号不变。目标已有同号文件时拒绝，不覆盖。 */
export function moveNote(stateDir, sessionId, fromRaw, toRaw, n) {
  const from = String(fromRaw ?? '').trim()
  const to = String(toRaw ?? '').trim()
  if (!Number.isSafeInteger(n) || n < 0) return { ok: false, error: `笔记编号不合法：${n}` }
  const { zones } = readZoneState(stateDir, sessionId)
  if (!zones.includes(from)) return { ok: false, error: `没有分区「${from}」` }
  if (!zones.includes(to)) return { ok: false, error: `没有分区「${to}」` }
  if (from === to) return { ok: false, error: '源分区和目标分区相同' }
  const target = notePath(stateDir, sessionId, to, n)
  if (fs.existsSync(target)) return { ok: false, error: `分区「${to}」里已经有 #${n} 了` }
  try {
    fs.renameSync(notePath(stateDir, sessionId, from, n), target)
  } catch (error) {
    return { ok: false, error: `移动失败：${String(error?.message ?? error)}` }
  }
  return { ok: true, from, to, n }
}

/** [NEW notes-ui] 连笔记一起删分区；当前分区禁止。UI 二次确认后才调用。 */
export function removeZoneDeep(stateDir, sessionId, rawName) {
  const name = String(rawName ?? '').trim()
  const { zones, active } = readZoneState(stateDir, sessionId)
  if (!zones.includes(name)) return { ok: false, error: `没有分区「${name}」` }
  if (name === active) return { ok: false, error: `分区「${name}」是当前分区，不能删` }
  let removed = 0
  for (const file of safeReaddir(zoneDir(stateDir, sessionId, name))) {
    if (NOTE_FILE.test(file)) removed += 1
  }
  try {
    fs.rmSync(zoneDir(stateDir, sessionId, name), { recursive: true, force: true })
  } catch (error) {
    return { ok: false, error: `删分区失败：${String(error?.message ?? error)}` }
  }
  // [NEW zone-desc] 分区没了，备注也一起清掉。
  const meta = readMeta(stateDir, sessionId)
  if (meta.descs?.[name] !== undefined) {
    const descs = { ...meta.descs }
    delete descs[name]
    writeMeta(stateDir, sessionId, { ...meta, descs })
  }
  return { ok: true, name, removed }
}

/** [NEW notes-ui] 分区统计：条数、重点数、废件数、最近更新时间（at 原样，交给调用方格式化）。 */
export function zoneSummary(stateDir, sessionId, zone) {
  let count = 0
  let critical = 0
  let junk = 0
  let lastAt = ''
  for (const note of listNotes(stateDir, sessionId, zone)) {
    count += 1
    if (note.tag === 'critical') critical += 1
    else if (note.tag === 'junk') junk += 1
    if (note.at !== '' && note.at > lastAt) lastAt = note.at
  }
  return { name: zone, count, critical, junk, lastAt }
}

// ---------------------------------------------------------------------------
// 旧存储升级
// ---------------------------------------------------------------------------

/**
 * 把「一轮一文件」的旧笔记按轮次顺序重编号成 00001…。
 * 分三阶段：全部读进内存 → 写临时文件 → 删旧文件 → 临时文件改正式名，
 * 这样新旧文件名相同也不会互相覆盖。旧 meta 的 nextTurn 直接丢弃。
 */
function upgradeStore(stateDir, sessionId) {
  const raw = readMetaRaw(stateDir, sessionId)
  const entries = []
  for (const zone of listZoneNames(stateDir, sessionId)) {
    for (const file of safeReaddir(zoneDir(stateDir, sessionId, zone))) {
      const match = TURN_FILE.exec(file)
      if (match === null) continue
      let text
      try {
        text = fs.readFileSync(path.join(zoneDir(stateDir, sessionId, zone), file), 'utf8')
      } catch {
        continue
      }
      entries.push({ zone, file, turn: Number(match[1]), record: parseNoteText(text, Number(match[1])) })
    }
  }
  entries.sort((left, right) => left.turn - right.turn || left.zone.localeCompare(right.zone, 'zh-CN'))
  const staged = []
  let n = 1
  for (const entry of entries) {
    const dir = zoneDir(stateDir, sessionId, entry.zone)
    const tmp = path.join(dir, `.upgrade-${process.pid}-${n}.tmp`)
    try {
      fs.writeFileSync(
        tmp,
        formatNote({ title: entry.record.title || `第 ${entry.turn} 轮`, body: entry.record.body, at: entry.record.at, turn: entry.turn }),
        'utf8',
      )
      staged.push({ tmp, dir, name: NOTE_NAME(n) })
      n += 1
    } catch {
      /* 写临时文件失败就跳过这一条，别把整个升级卡死 */
    }
  }
  for (const entry of entries) {
    try {
      fs.rmSync(path.join(zoneDir(stateDir, sessionId, entry.zone), entry.file), { force: true })
    } catch {
      /* 删不掉就留着，最多多一个文件 */
    }
  }
  for (const item of staged) {
    try {
      fs.renameSync(item.tmp, path.join(item.dir, item.name))
    } catch {
      /* 改不过去就留在临时名，下次还能看到 */
    }
  }
  writeMeta(stateDir, sessionId, { active: raw.active, nextNote: n })
  return readMetaRaw(stateDir, sessionId)
}