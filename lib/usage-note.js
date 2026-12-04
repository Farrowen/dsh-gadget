// [NEW usage-note] 新会话的「使用说明」手记：模板解析 + 种子化。
//
// 模板文件是 gadget/assets/usage-note.txt（用户可直接改）。格式：
//   - 第一个只写 --- 的行之前是头部，每行 `key: value`；# 开头的行是注释。
//   - --- 之后全是笔记正文（原样保留，可多行、可空）。
//   - desc 支持 `desc: |`，下面缩进的行逐行拼进备注（最多 5 行）。
//
// 这里只负责「文件 → 结构化模板 → 写进会话」，不做任何模型侧判断。

import {
  clearActiveZone,
  createZone,
  hasMeta,
  normalizeZoneName,
  setActiveZone,
  setZoneDesc,
  writeNote,
} from './memory.js'

const DEFAULT_TITLE = '使用说明'
const DEFAULT_ZONE = 'main'

function parseBool(raw, fallback) {
  const text = String(raw ?? '').trim().toLowerCase()
  if (text === '') return fallback
  if (text === 'true' || text === '1' || text === 'yes' || text === 'on') return true
  if (text === 'false' || text === '0' || text === 'no' || text === 'off') return false
  return fallback
}

/** 解析模板文本。永远返回一个模板对象；字段缺失时用默认值。 */
export function parseUsageNote(rawText) {
  const lines = String(rawText ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
  const header = {}
  let separator = -1
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.trim() === '---') {
      separator = i
      break
    }
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    const match = /^([A-Za-z][A-Za-z-]*)\s*[:：]\s*(.*)$/.exec(line)
    if (match === null) continue
    const key = match[1].toLowerCase()
    const value = match[2]
    if (value.trim() === '|') {
      const block = []
      let j = i + 1
      while (j < lines.length && lines[j].trim() !== '---' && (lines[j].trim() === '' || /^\s/.test(lines[j]))) {
        block.push(lines[j].replace(/^ {1,2}/, ''))
        j += 1
      }
      while (block.length > 0 && block[block.length - 1].trim() === '') block.pop()
      header[key] = block.join('\n')
      i = j - 1
    } else {
      header[key] = value.trim()
    }
  }

  const body =
    separator === -1
      ? ''
      : lines
          .slice(separator + 1)
          .join('\n')
          .replace(/\n+$/, '')

  const rawN = Number.parseInt(String(header.n ?? '').trim(), 10)
  const n = Number.isSafeInteger(rawN) && rawN >= 0 ? rawN : 0
  const title = String(header.title ?? '').trim() || DEFAULT_TITLE
  const zone = String(header.zone ?? '').trim() || DEFAULT_ZONE
  const tagText = String(header.tag ?? '').trim().toLowerCase()
  const tag = tagText === 'critical' || tagText === 'junk' ? tagText : null
  const rawTurn = Number.parseInt(String(header.turn ?? '').trim(), 10)
  const turn = Number.isSafeInteger(rawTurn) && rawTurn >= 0 ? rawTurn : undefined

  return {
    n,
    title,
    zone,
    // [usage-note] 默认不抢当前分区：使用说明是个附注，不该占住模型看到的那个区。
    active: parseBool(header.active, false),
    tag,
    // [usage-note] 时间是可选展示字段；不写就落成「建会话的时刻」。
    at: String(header.at ?? '').trim(),
    turn,
    desc: String(header.desc ?? '').replace(/\r\n?/g, '\n'),
    body,
  }
}

/**
 * 把模板写进会话。判据是「还没有 meta.json」——已有存储的会话一个字都不动。
 * 返回 { ok, written, zone, n } 或 { ok:false, error }。
 */
export function seedUsageNote(stateDir, sessionId, template) {
  if (template === null || template === undefined) return { ok: false, written: false, error: '没有可用模板' }
  try {
    if (hasMeta(stateDir, sessionId)) return { ok: true, written: false, reason: '已有会话存储' }
    const normalized = normalizeZoneName(template.zone)
    const zoneName = normalized.ok ? normalized.name : DEFAULT_ZONE
    const created = createZone(stateDir, sessionId, zoneName, { allowReserved: true })
    if (!created.ok) return { ok: false, written: false, error: created.error }
    if (template.desc !== '') setZoneDesc(stateDir, sessionId, zoneName, template.desc)
    if (template.active === true) setActiveZone(stateDir, sessionId, zoneName)
    else clearActiveZone(stateDir, sessionId)
    writeNote(stateDir, sessionId, zoneName, template.n, {
      title: template.title,
      body: template.body,
      at: template.at !== undefined && template.at !== '' ? template.at : new Date().toISOString(),
      turn: template.turn,
      tag: template.tag ?? undefined,
    })
    return { ok: true, written: true, zone: zoneName, n: template.n }
  } catch (error) {
    return { ok: false, written: false, error: String(error?.message ?? error) }
  }
}
