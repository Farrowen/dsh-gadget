// dsh-gadget — 会话级工具开关 / 指令透视 / 摘要手记 / 构想淬炼（浏览器半侧）
//
// 这是一个手写的 DSH 客户端 bundle：协议是「用 window.__ModuleLoader__.load
// 注册一个 factory，factory 收到同步 require，返回 { apply, inject }」。
// 与官方插件产物同构，不需要构建步骤。
//
// [MOD ui-slot] 挂载点原本是 `conversation.composer.dock`（输入框卡片正下方那一
// 条，上下文用量指示器也在那里）。现在改挂 `conversation.input.right`，它在
// `conversation.composer.bar` 的 standardControls 里、模型选择器之前。
//
// 数据面：同源 fetch 到 Host 半侧注册的 /gadget/state。

window.__ModuleLoader__.load({
  id: 'dsh-gadget',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const { createPortal } = require('react-dom')

    const h = React.createElement

    /** Host 半侧注册的同源路由。 */
    const ROUTE = '/gadget/state'
    // [NEW prompt-source] 系统提示词来源（只读快照）。
    const PROMPT_ROUTE = '/gadget/prompts'
    // [NEW notes-ui] 摘要手记的浏览/管理（GET 列表，POST 动作）。
    const NOTES_ROUTE = '/gadget/notes'
    // [NEW refine] 草稿整备：草稿静默改写（不写会话日志、不产生消息）。
    const REFINE_ROUTE = '/gadget/refine'
    // [NEW refine] 滑块四档的显示名（与 Host 的 REFINE_DIRECTIONS 对齐；文案只是占位）。
    const REFINE_DIRECTION_LABELS = ['编排重构', '要素补齐', '冲突消解', '瘦身裁剪']

    const COLOR = {
      text: 'var(--dsw-alias-label-primary, #e6e6e6)',
      secondary: 'var(--dsw-alias-label-secondary, #b4b4b4)',
      caption: 'var(--dsw-alias-label-caption, #8b8b8b)',
      border: 'var(--dsw-alias-border-l2, #3a3a3a)',
      panel: 'var(--dsw-specific-input-major, #1e1e1e)',
      hover: 'var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,.06))',
      accent: 'var(--dsw-alias-state-business-primary, #4d6bfe)',
      radius: 'var(--dsw-radius-panel, 16px)',
      // [MOD ui-slot] 模型选择器 trigger 用的圆角变量；胶囊按钮要跟它保持一致。
      radiusSm: 'var(--dsw-radius-sm, 8px)',
    }

    // ---------------------------------------------------------------------
    // 网络
    // ---------------------------------------------------------------------

    async function requestState(sessionId) {
      const response = await fetch(`${ROUTE}?session=${encodeURIComponent(sessionId)}`, {
        headers: { accept: 'application/json' },
        credentials: 'same-origin',
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    async function saveState(sessionId, disabled) {
      const response = await fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ session: sessionId, disabled }),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    // [NEW prompt-source] 最近一次装配出来的系统提示词结构（段落名/顺序/字数）。
    async function requestPrompts(sessionId) {
      const response = await fetch(`${PROMPT_ROUTE}?session=${encodeURIComponent(sessionId)}`, {
        headers: { accept: 'application/json' },
        credentials: 'same-origin',
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    // [NEW refine-prompt] 保存某一档的提示词（会话级）：写 state.json，不落会话日志。
    // [MOD refine-prompt] 提示词模式的保存：text 为空 = 清掉这一档的覆盖，回到内置默认。
    async function saveRefinePrompt(sessionId, direction, text) {
      const response = await fetch(PROMPT_ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ session: sessionId, refinePrompt: { direction, text } }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload.ok !== true) {
        throw new Error(payload.error ?? `HTTP ${response.status}`)
      }
      return payload
    }

    // [NEW custom-prompt] 每会话一条自定义提示词：文本/启用/频率都走状态接口。
    async function saveCustomPrompt(sessionId, patch) {
      const response = await fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ session: sessionId, customPrompt: patch }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload.ok !== true) {
        throw new Error(payload.error ?? `HTTP ${response.status}`)
      }
      return payload
    }

    // [NEW prompt-capture] 指令透视的捕获开关（只影响记录，不影响装配与请求）。
    async function savePromptCapture(sessionId, enabled) {
      const response = await fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ session: sessionId, promptCapture: enabled }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload.ok !== true) {
        throw new Error(payload.error ?? `HTTP ${response.status}`)
      }
      return payload
    }

    // [NEW global-settings] 全局设置（工具窗口的宽/高）：写 state.json，不属于某个会话。
    async function saveWindowSize(sessionId, patch) {
      const response = await fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ session: sessionId, ...patch }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload.ok !== true) {
        throw new Error(payload.error ?? `HTTP ${response.status}`)
      }
      return payload
    }
    // [NEW tool-profiles] 工具配置方案：把当前会话的开关捕获成命名方案 / 把方案套到当前会话。
    async function postProfile(sessionId, body, fallback) {
      const response = await fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ session: sessionId, ...body }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload.ok !== true) throw new Error(payload.error ?? fallback)
      return payload
    }
    const captureToolProfile = (sessionId, name) => postProfile(sessionId, { profileCapture: name }, '捕获方案失败')
    const applyToolProfile = (sessionId, name) => postProfile(sessionId, { profileApply: name }, '应用方案失败')
    const renameToolProfile = (sessionId, from, to) =>
      postProfile(sessionId, { profileRename: { from, to } }, '改名失败')
    const removeToolProfile = (sessionId, name) => postProfile(sessionId, { profileRemove: name }, '删除失败')
    async function requestNoteBody(sessionId, zone, n) {
      const params = new URLSearchParams({ session: sessionId, zone, n: String(n) })
      const response = await fetch(`${NOTES_ROUTE}?${params.toString()}`, {
        headers: { accept: 'application/json' },
        credentials: 'same-origin',
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload.ok !== true || payload.note === undefined) {
        throw new Error(payload.error ?? `HTTP ${response.status}`)
      }
      return payload.note
    }

    // [NEW notes-tag] 三档：junk → 普通(null) → critical；上拖升一级、下拖降一级，两端夹住。
    const NOTE_LEVELS = ['junk', null, 'critical']
    const TAG_LABELS = { critical: '重点', junk: '废件' }
    function stepTag(tag, direction) {
      const index = NOTE_LEVELS.indexOf(tag ?? null)
      const next = Math.min(NOTE_LEVELS.length - 1, Math.max(0, (index < 0 ? 1 : index) + direction))
      return NOTE_LEVELS[next]
    }

    function tagLabel(tag) {
      if (tag === 'critical') return '重点'
      if (tag === 'junk') return '废件'
      return '普通'
    }

    // [NEW notes-ui] 读一份手记快照；带 zone 时看该分区，不带就看当前分区。
    async function requestNotes(sessionId, zone) {
      const params = new URLSearchParams({ session: sessionId })
      if (typeof zone === 'string' && zone !== '') params.set('zone', zone)
      const response = await fetch(`${NOTES_ROUTE}?${params.toString()}`, {
        headers: { accept: 'application/json' },
        credentials: 'same-origin',
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload.ok !== true) throw new Error(payload.error ?? `HTTP ${response.status}`)
      return payload
    }

    async function saveNotes(sessionId, action) {
      const response = await fetch(NOTES_ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ session: sessionId, ...action }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload.ok !== true) throw new Error(payload.error ?? `HTTP ${response.status}`)
      return payload
    }

    // [NEW refine-stream] 流式版本：宿主按 NDJSON 逐块推 delta，页面边收边显示，
    // 本地慢模型也能看到字在出来；最后的 done 行带全文和用量。
    async function streamRefine(sessionId, payload, signal, onDelta, onReasoning) {
      const response = await fetch(REFINE_ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
        credentials: 'same-origin',
        signal,
        body: JSON.stringify({ session: sessionId, stream: true, ...payload }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(data?.error ?? `HTTP ${response.status}`)
      }
      if (response.body === null) throw new Error('这个浏览器不支持流式响应')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let result = null
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let index
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index).trim()
          buffer = buffer.slice(index + 1)
          if (line === '') continue
          let item = null
          try {
            item = JSON.parse(line)
          } catch {
            continue
          }
          if (item?.type === 'delta' && typeof item.text === 'string') onDelta(item.text)
          else if (item?.type === 'reasoning' && typeof item.text === 'string') onReasoning?.(item.text)
          else if (item?.type === 'error') throw new Error(String(item.error ?? '生成失败'))
          else if (item?.type === 'done') result = item
        }
      }
      if (result === null) throw new Error('连接中断，没有收到完整结果')
      return result
    }

    // [NEW refine-cancel] 停止：让宿主按 runId 直接掐断上游，不依赖连接断开。
    function cancelRefine(sessionId, runId) {
      if (typeof runId !== 'string' || runId === '') return
      fetch(REFINE_ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ session: sessionId, cancel: true, runId }),
      }).catch(() => undefined)
    }

    // [NEW refine] 可选模型：按 provider 分组。宿主列不出来（没实现发现接口）时返回空数组。
    async function requestRefineModels(sessionId) {
      const params = new URLSearchParams({ session: sessionId })
      const response = await fetch(`${REFINE_ROUTE}?${params.toString()}`, {
        headers: { accept: 'application/json' },
        credentials: 'same-origin',
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data.ok !== true) throw new Error(data.error ?? `HTTP ${response.status}`)
      return Array.isArray(data.groups) ? data.groups : []
    }

    // [NEW refine] 输入框草稿的读写。`conversation.input.right` 的 slot props 里
    // 只有 sessionId，拿不到 inputActions，所以直接操作当前可见的 Lexical 编辑器
    // （`data-lexical-editor` 是 Lexical 自己打的标记）。读失败返回 null。
    function composerEditor() {
      const editors = Array.from(document.querySelectorAll('[data-lexical-editor="true"]')).filter(
        (node) => node.getClientRects().length > 0,
      )
      return editors.length === 0 ? null : editors[editors.length - 1]
    }

    function readComposerDraft() {
      const editor = composerEditor()
      if (editor === null) return null
      // Lexical 的真实文本都在 [data-lexical-text] 里；占位文案是另一个节点。
      // 一个都没有就当作空输入框，免得把占位提示当成草稿抓上来。
      if (editor.querySelector('[data-lexical-text="true"]') === null) return ''
      return String(editor.innerText ?? '')
        .replace(/\u00a0/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
    }

    function pasteIntoComposer(editor, text, atEnd) {
      const selection = window.getSelection()
      if (selection === null) return false
      const range = document.createRange()
      range.selectNodeContents(editor)
      if (atEnd) range.collapse(false)
      selection.removeAllRanges()
      selection.addRange(range)
      const clipboard = new DataTransfer()
      clipboard.setData('text/plain', text)
      // Lexical 对 paste 有原生处理；execCommand('insertText') 在它这里不可靠。
      editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }))
      return true
    }

    /** 整段替换输入框：返回 false 表示没找到编辑器。 */
    function replaceComposerDraft(text) {
      const editor = composerEditor()
      if (editor === null) return false
      editor.focus()
      return pasteIntoComposer(editor, text, false)
    }

    /** 「今天 10:32 / 昨天 09:10 / 12-01 18:00」；解析不出来就返回空串。 */
    function notesTimeLabel(iso) {
      const date = new Date(String(iso ?? ''))
      if (Number.isNaN(date.getTime())) return ''
      const pad = (value) => String(value).padStart(2, '0')
      const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`
      const now = new Date()
      const sameDay = (left, right) =>
        left.getFullYear() === right.getFullYear() &&
        left.getMonth() === right.getMonth() &&
        left.getDate() === right.getDate()
      if (sameDay(date, now)) return `今天 ${clock}`
      const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
      if (sameDay(date, yesterday)) return `昨天 ${clock}`
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${clock}`
    }

    // ---------------------------------------------------------------------
    // 小组件
    // ---------------------------------------------------------------------

    function SlidersIcon({ size = 14 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': true,
          style: { display: 'block' },
        },
        h('path', { d: 'M2 4.5h5M11 4.5h3M2 11.5h3M9 11.5h5', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
        h('circle', { cx: 9, cy: 4.5, r: 1.6, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('circle', { cx: 7, cy: 11.5, r: 1.6, stroke: 'currentColor', strokeWidth: 1.3 }),
      )
    }

    function CheckMark({ checked, locked }) {
      return h(
        'span',
        {
          'aria-hidden': true,
          style: {
            width: 16,
            height: 16,
            flex: 'none',
            borderRadius: 4,
            border: `1px solid ${checked ? COLOR.accent : COLOR.border}`,
            background: checked ? COLOR.accent : 'transparent',
            opacity: locked ? 0.45 : 1,
            display: 'grid',
            placeItems: 'center',
            transition: 'background .12s, border-color .12s',
          },
        },
        checked
          ? h('svg', { width: 11, height: 11, viewBox: '0 0 12 12', fill: 'none' }, h('path', { d: 'M2.5 6.2 4.8 8.5 9.5 3.8', stroke: '#fff', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }))
          : null,
      )
    }

    function minimalButtonStyle(extra) {
      return Object.assign(
        {
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          height: 24,
          padding: '0 8px',
          border: 'none',
          borderRadius: 999,
          background: 'transparent',
          color: COLOR.caption,
          font: 'inherit',
          fontSize: 12,
          lineHeight: '18px',
          cursor: 'pointer',
        },
        extra || {},
      )
    }

    /** 分组标题行上「全关 / 全开」这种一键按钮的样式；不可用时置灰。 */
    function groupActionStyle(active) {
      return minimalButtonStyle({
        height: 18,
        padding: '0 6px',
        borderRadius: 6,
        fontSize: 11,
        color: active ? COLOR.secondary : COLOR.caption,
        background: active ? 'color-mix(in srgb, currentColor 10%, transparent)' : 'transparent',
        opacity: active ? 1 : 0.4,
        cursor: active ? 'pointer' : 'default',
      })
    }

    function ActionButton({ children, onClick, disabled, title }) {
      const [hover, setHover] = React.useState(false)
      return h(
        'button',
        {
          type: 'button',
          onClick,
          disabled,
          title,
          onMouseEnter: () => setHover(true),
          onMouseLeave: () => setHover(false),
          style: minimalButtonStyle({
            color: disabled ? COLOR.caption : COLOR.secondary,
            background: hover && !disabled ? COLOR.hover : 'transparent',
            opacity: disabled ? 0.5 : 1,
            cursor: disabled ? 'default' : 'pointer',
          }),
        },
        children,
      )
    }

    // ---------------------------------------------------------------------
    // 工具树：给定 state 直接产出元素（纯函数，便于离线验证）
    // ---------------------------------------------------------------------

    function filterGroups(groups, needle) {
      if (needle.length === 0) return groups
      const result = []
      for (const group of groups) {
        const tools = group.tools.filter(
          (tool) =>
            tool.name.toLowerCase().includes(needle) ||
            tool.label.toLowerCase().includes(needle) ||
            (tool.description ?? '').toLowerCase().includes(needle),
        )
        if (tools.length > 0) result.push(Object.assign({}, group, { tools }))
      }
      return result
    }

    function renderToolTree({ state, needle, expanded, setExpanded, toggleGroup, toggleTool }) {
      const visibleGroups = filterGroups(state?.groups ?? [], needle)
      if (visibleGroups.length === 0) {
        return [h('div', { key: 'empty', style: { padding: '18px 14px', color: COLOR.caption, fontSize: 12 } }, '没有匹配的工具')]
      }

      const children = []
      for (const group of visibleGroups) {
        const closeable = group.tools.filter((tool) => !tool.locked)
        const offCount = closeable.filter((tool) => !tool.enabled).length
        const allEnabled = offCount === 0
        // 默认全部收起：只有用户手动展开的组、或者正在搜索时才铺开。
        const isOpen = needle.length > 0 || expanded[group.id] === true

        children.push(
          h(
            'div',
            {
              key: `g:${group.id}`,
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 12px 4px',
                position: 'sticky',
                top: 0,
                background: COLOR.panel,
                borderTop: `1px solid ${COLOR.border}`,
              },
            },
            h(
              'button',
              {
                type: 'button',
                'data-group-id': group.id,
                'data-group-action': 'toggle',
                title: isOpen ? '收起这一组' : `展开这一组（${group.tools.length} 个）`,
                onClick: () =>
                  setExpanded((previous) => Object.assign({}, previous, { [group.id]: !isOpen })),
                style: minimalButtonStyle({ width: 18, height: 18, padding: 0, justifyContent: 'center' }),
              },
              isOpen ? '▾' : '▸',
            ),
            h(
              'button',
              {
                type: 'button',
                'data-group-id': group.id,
                'data-group-action': 'expand',
                title: isOpen ? '收起这一组' : `展开这一组（${group.tools.length} 个）`,
                onClick: () =>
                  setExpanded((previous) => Object.assign({}, previous, { [group.id]: !isOpen })),
                style: minimalButtonStyle({ color: COLOR.secondary, fontSize: 12, fontWeight: 600, padding: '0 2px' }),
              },
              group.label,
            ),
            h(
              'span',
              { style: { color: COLOR.caption, fontSize: 11 } },
              `${group.tools.length - offCount}/${group.tools.length}`,
            ),
            h('span', { style: { flex: 1 } }),
            // 一键开关整组：全关 关掉这一组下所有可关闭的工具，全开 反过来。
            // 已经是目标状态的那个按钮置灰，避免看起来像还能再点。
            h(
              'button',
              {
                type: 'button',
                'data-group-id': group.id,
                'data-group-action': 'off',
                onClick: () => toggleGroup(group, false),
                disabled: closeable.length === 0 || offCount === closeable.length,
                title:
                  closeable.length === 0
                    ? '这一组的工具都由会话作用域固定，关不掉'
                    : `一键关闭「${group.label}」下的 ${closeable.length} 个工具`,
                style: groupActionStyle(closeable.length > 0 && offCount < closeable.length),
              },
              '全关',
            ),
            h(
              'button',
              {
                type: 'button',
                'data-group-id': group.id,
                'data-group-action': 'on',
                onClick: () => toggleGroup(group, true),
                disabled: closeable.length === 0 || allEnabled,
                title: `一键启用「${group.label}」下全部工具`,
                style: groupActionStyle(closeable.length > 0 && !allEnabled),
              },
              '全开',
            ),
          ),
        )

        if (!isOpen) continue

        for (const tool of group.tools) {
          children.push(
            h(
              'label',
              {
                key: `t:${tool.name}`,
                title: tool.description || tool.name,
                style: {
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '5px 12px 5px 30px',
                  cursor: tool.locked ? 'default' : 'pointer',
                  opacity: tool.enabled ? 1 : 0.55,
                },
              },
              h(CheckMark, { checked: tool.enabled, locked: tool.locked }),
              h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 } },
                h(
                  'span',
                  {
                    style: {
                      color: tool.locked ? COLOR.caption : COLOR.text,
                      fontSize: 12,
                      lineHeight: '17px',
                      fontFamily: 'var(--dsw-font-mono, ui-monospace, Menlo, Consolas, monospace)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    },
                  },
                  tool.label + (tool.locked ? ' · 会话固定' : ''),
                ),
                tool.description.length > 0
                  ? h(
                    'span',
                    {
                      style: {
                        color: COLOR.caption,
                        fontSize: 11,
                        lineHeight: '15px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      },
                    },
                    tool.description,
                  )
                  : null,
              ),
              h('input', {
                type: 'checkbox',
                checked: tool.enabled,
                disabled: tool.locked,
                onChange: (event) => toggleTool(tool.name, event.target.checked),
                style: { display: 'none' },
              }),
            ),
          )
        }
      }
      return children
    }

    // ---------------------------------------------------------------------
    // 工具面板（本会话可用工具）
    // [MOD ui-tabs] 原来是浮层的第一层；现在它是「工具」窗口子页里的第一栏
    // （工具窗口 → 工具定义 → 本会话可用工具）。因此不再自带浮层外壳、
    // 关闭按钮、Esc 与「点外面关掉」逻辑，这些都上移到了 ToolWindow。
    // ---------------------------------------------------------------------

    function ToolPanel({ sessionId, onModeChange }) {
      const [state, setState] = React.useState(null)
      const [phase, setPhase] = React.useState('loading')
      const [error, setError] = React.useState('')
      const [query, setQuery] = React.useState('')
      // 展开状态（默认全收起）：{ [groupId]: true } 表示这一组被手动展开。
      const [expanded, setExpanded] = React.useState({})
      const chain = React.useRef(Promise.resolve())

      const disabledSet = React.useMemo(() => new Set(state?.disabled ?? []), [state])

      // 切换会话（或重新打开面板）时回到「全收起」。
      React.useEffect(() => {
        setExpanded({})
        setQuery('')
      }, [sessionId])

      React.useEffect(() => {
        let cancelled = false
        setPhase('loading')
        requestState(sessionId)
          .then((next) => {
            if (cancelled) return
            setState(next)
            setPhase('ready')
            setError('')
          })
          .catch((cause) => {
            if (cancelled) return
            setPhase('error')
            setError(String(cause?.message ?? cause))
          })
        return () => {
          cancelled = true
        }
      }, [sessionId])

      const commit = React.useCallback(
        (nextDisabled) => {
          const list = [...new Set(nextDisabled)].sort()
          // 先本地生效（点击即反馈），再按顺序落到 Host
          setState((previous) =>
            previous === null
              ? previous
              : Object.assign({}, previous, { disabled: list, mode: list.length === 0 ? 'all' : 'custom' }),
          )
          chain.current = chain.current
            .then(() => saveState(sessionId, list))
            .then((next) => {
              if (next && next.ok) {
                setState(next)
                setPhase('ready')
                setError('')
                onModeChange?.(next.mode, next.counts)
              }
            })
            .catch((cause) => {
              setError(String(cause?.message ?? cause))
            })
        },
        [sessionId, onModeChange],
      )

      const toggleTool = React.useCallback(
        (name, nextEnabled) => {
          const next = new Set(disabledSet)
          if (nextEnabled) next.delete(name)
          else next.add(name)
          commit([...next])
        },
        [commit, disabledSet],
      )

      const toggleGroup = React.useCallback(
        (group, nextEnabled) => {
          const next = new Set(disabledSet)
          for (const tool of group.tools) {
            if (tool.locked) continue
            if (nextEnabled) next.delete(tool.name)
            else next.add(tool.name)
          }
          commit([...next])
        },
        [commit, disabledSet],
      )

      // [MOD ui-tabs] Esc 关闭、点外面关闭、浮层定位都搬到 ToolWindow 里统一处理。

      const groups = state?.groups ?? []
      const needle = query.trim().toLowerCase()

      const enabledCount = state?.counts?.enabled ?? 0
      const totalCount = state?.counts?.total ?? 0
      const allOff = totalCount > 0 && enabledCount === 0

      // [MOD ui-tabs] 标题行只留「名字 + 计数」，右侧的 × 关闭按钮移到窗口级标题栏。
      const header = h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px 8px' } },
        h('span', { style: { color: COLOR.text, fontSize: 13, fontWeight: 600 } }, '本会话已有工具'),
        h(
          'span',
          { style: { color: COLOR.caption, fontSize: 12 } },
          `${enabledCount}/${totalCount}`,
        ),
        h('span', { style: { flex: 1 } }),
      )

      const toolbar = h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 6, padding: '0 10px 8px', flexWrap: 'wrap' } },
        h(
          'input',
          {
            value: query,
            onChange: (event) => setQuery(event.target.value),
            placeholder: '搜索工具…',
            spellCheck: false,
            style: {
              flex: '1 1 130px',
              minWidth: 120,
              height: 26,
              padding: '0 8px',
              borderRadius: 8,
              border: `1px solid ${COLOR.border}`,
              background: 'transparent',
              color: COLOR.text,
              font: 'inherit',
              fontSize: 12,
              outline: 'none',
            },
          },
        ),
        h(
          ActionButton,
          {
            onClick: () => setExpanded(Object.fromEntries(groups.map((group) => [group.id, true]))),
            disabled: groups.length === 0,
            title: '展开所有分组（只影响显示，不动工具开关）',
          },
          '展开',
        ),
        h(
          ActionButton,
          {
            onClick: () => setExpanded({}),
            disabled: groups.length === 0,
            title: '收起所有分组',
          },
          '收起',
        ),
        h('span', {
          'aria-hidden': true,
          style: { width: 1, height: 14, background: COLOR.border, margin: '0 2px' },
        }),
        h(ActionButton, { onClick: () => commit([]), disabled: state === null || (state.disabled ?? []).length === 0, title: '启用所有工具' }, '全开'),
        h(
          ActionButton,
          {
            onClick: () => {
              const next = []
              for (const group of groups) for (const tool of group.tools) if (!tool.locked) next.push(tool.name)
              commit(next)
            },
            disabled: state === null || allOff,
            title: '关闭所有可关闭的工具',
          },
          '全关',
        ),
      )

      const bodyChildren =
        phase === 'loading' && state === null
          ? [h('div', { key: 'loading', style: { padding: '18px 14px', color: COLOR.caption, fontSize: 12 } }, '读取工具列表…')]
          : phase === 'error' && state === null
            ? [
              h('div', { key: 'error', style: { padding: '18px 14px', color: COLOR.caption, fontSize: 12, lineHeight: '18px' } }, [
                h('div', { key: 'message' }, '无法连接到 Host 侧：', String(error || '未知错误')),
                h(
                  'div',
                  { key: 'hint', style: { marginTop: 6 } },
                  '确认 dsh-gadget 主机插件已启用（设置 → 插件），然后刷新页面。',
                ),
              ]),
            ]
            : renderToolTree({ state, needle, expanded, setExpanded, toggleGroup, toggleTool })

      const footer = h(
        'div',
        {
          style: {
            borderTop: `1px solid ${COLOR.border}`,
            padding: '8px 14px 10px',
            color: COLOR.caption,
            fontSize: 11,
            lineHeight: '16px',
          },
        },
        error.length > 0
          ? h('div', { style: { color: 'var(--dsw-alias-state-warning-primary, #f0a020)' } }, `保存失败：${error}`)
          : h(
            'div',
            null,
            state?.live === false
              ? '该会话当前没有运行中的 Agent：改动会在下次开始时生效。'
              : '改动从下一条消息开始生效；被关闭的工具模型既看不到也调用不了。',
          ),
        state?.missing?.length > 0 ? h('div', { style: { marginTop: 4 } }, `注意：${state.missing.length} 个已关闭的工具已不存在。`) : null,
      )

      // [MOD ui-tabs] 本栏不再自建浮层：只返回内容，由 ToolWindow 统一套外壳。
      return h(
        React.Fragment,
        null,
        header,
        toolbar,
        h('div', { style: { overflowY: 'auto', flex: 1, paddingBottom: 6 } }, bodyChildren),
        //footer,暂时不需要
      )
    }

    // ---------------------------------------------------------------------
    // 工具窗口
    // [MOD ui-tabs] 浮层从「一层」改成「两层」：
    //   第一层 = 四个选项（指令透视 / 工具启用 / 摘要手记 / 草稿整备）
    //   第二层 = 每个选项的内容；「工具启用」下再分「本会话可用工具」（即原 ToolPanel）。
    // 除「工具启用」外，其余三栏这一版只搭骨架，正文等后续再接数据。
    // ---------------------------------------------------------------------

    const VIEWS = [
      { id: 'system', label: '指令透视' },
      { id: 'tools', label: '工具启用' },
      { id: 'messages', label: '摘要手记' },
      { id: 'refine', label: '草稿整备' },
    ]

    // [NEW view-memory] 记住上一次打开的选项（全局一份，不按会话区分）。
    // 只认 VIEWS 里存在的 id，读到脏值就回落到默认页，不会出现「空白页」。
    const VIEW_STORAGE_KEY = 'dsh-gadget:view'
    const DEFAULT_VIEW = 'system'

    function readStoredView() {
      try {
        const saved = window.localStorage.getItem(VIEW_STORAGE_KEY)
        return VIEWS.some((item) => item.id === saved) ? saved : DEFAULT_VIEW
      } catch (cause) {
        return DEFAULT_VIEW
      }
    }

    function writeStoredView(id) {
      try {
        window.localStorage.setItem(VIEW_STORAGE_KEY, id)
      } catch (cause) {
        // 隐私模式 / 存储被禁用时静默降级：只是记不住，不影响正常用。
      }
    }

    /** 这一版只做骨架：告诉用户数据还没接上，不假装有内容。 */
    function renderPlaceholder(title, detail) {
      return h(
        'div',
        { style: { padding: '28px 18px', color: COLOR.caption, fontSize: 12, lineHeight: '18px', textAlign: 'center' } },
        h('div', { style: { color: COLOR.secondary, fontSize: 13, marginBottom: 6 } }, title),
        h('div', null, detail),
      )
    }

    // ---------------------------------------------------------------------
    // [NEW ui-scaffold] 「指令透视」「摘要手记」先只搭外壳：
    //   标题行 + 搜索框（指令透视额外带「展开 / 收起」），正文等数据接上再填。
    // 搜索框与按钮的样式照抄 ToolPanel，保证两页看起来是同一套控件。
    // 现在没有数据源，展开/收起按钮先禁用——空列表上按了也没东西可展。
    // ---------------------------------------------------------------------

    function PanelScaffold({ title, placeholder, withExpand, detail }) {
      const [query, setQuery] = React.useState('')

      const header = h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px 8px' } },
        h('span', { style: { color: COLOR.text, fontSize: 13, fontWeight: 600 } }, title),
        h('span', { style: { flex: 1 } }),
      )

      const toolbar = h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 6, padding: '0 10px 8px', flexWrap: 'wrap' } },
        h('input', {
          value: query,
          onChange: (event) => setQuery(event.target.value),
          placeholder,
          spellCheck: false,
          style: {
            flex: '1 1 130px',
            minWidth: 120,
            height: 26,
            padding: '0 8px',
            borderRadius: 8,
            border: `1px solid ${COLOR.border}`,
            background: 'transparent',
            color: COLOR.text,
            font: 'inherit',
            fontSize: 12,
            outline: 'none',
          },
        }),
        withExpand
          ? h(
            ActionButton,
            { disabled: true, title: '还没有可展开的条目（数据还没接上）' },
            '展开',
          )
          : null,
        withExpand
          ? h(ActionButton, { disabled: true, title: '还没有可收起的条目（数据还没接上）' }, '收起')
          : null,
      )

      const body = h(
        'div',
        { style: { overflowY: 'auto', flex: 1, padding: '28px 18px', color: COLOR.caption, fontSize: 12, lineHeight: '18px', textAlign: 'center' } },
        detail,
      )

      return h(React.Fragment, null, header, toolbar, body)
    }

    // ---------------------------------------------------------------------
    // [NEW prompt-source] 指令透视页：列出这一步装配出来的提示词来源。
    //
    // 数据来自 Host 挂 system-prompt/assemble 记下的快照（名字、顺序、字数、
    // 正文）。点条目展开的是快照里的原文，只读、不现算——系统提示词每步现拼，
    // 打开页面时重新装配既依赖活着的 agent，也拿不到当初实际发出去的那份。
    // ---------------------------------------------------------------------

    const PROMPT_LABELS = {
      'harness:identity': '框架身份',
      'persona-prefix': '人设前缀',
      'persona-suffix': '人设后缀',
      'runtime-context': '运行时上下文',
      'time-context': '时间上下文',
      'system-reminder': 'AGENTS.md 注入',
      // [MOD m21284] 'gadget-distill-reminder' 已删除：自动提醒整条移除。
      //'gadget-notes-update': 'gadget 手记变化',
    }

    function promptLabel(name) {
      return PROMPT_LABELS[name] ?? name
    }

    const PROMPT_GROUPS = ['sections', 'contexts', 'injected', 'tools']

    function formatClock(value) {
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleTimeString('zh-CN', { hour12: false })
    }

    // 工具参数 schema 存的是压缩过的一行 JSON，展开时再排版（只是好看，不改内容）。
    function prettyJson(raw) {
      if (typeof raw !== 'string' || raw.trim() === '') return ''
      try {
        return JSON.stringify(JSON.parse(raw), null, 2)
      } catch {
        return raw
      }
    }

    function PromptPanel({ sessionId }) {
      const [data, setData] = React.useState(null)
      const [phase, setPhase] = React.useState('loading')
      const [error, setError] = React.useState('')
      const [query, setQuery] = React.useState('')
      const [tick, setTick] = React.useState(0)
      // 三组默认收起，只露出栏；搜索时自动展开命中的组。
      const [openGroups, setOpenGroups] = React.useState({})
      // [NEW prompt-expand] 条目也默认收起，点开才显示快照里的正文（只读）。
      const [openItems, setOpenItems] = React.useState({})
      // [NEW custom-prompt] 自定义提示词：draft 是输入框内容，dirty 时不被刷新覆盖；
      // customState 是启用开关和「每几轮发一次」，改了就立刻存，不等保存按钮。
      const [draft, setDraft] = React.useState(null)
      const [dirty, setDirty] = React.useState(false)
      const [customState, setCustomState] = React.useState({ enabled: false, every: 1 })
      const [saveNote, setSaveNote] = React.useState('')

      // 切换会话时清掉搜索词和展开状态，避免拿上一个会话的条件看新列表。
      React.useEffect(() => {
        setQuery('')
        setOpenItems({})
        setDraft(null)
        setDirty(false)
        setSaveNote('')
      }, [sessionId])

      React.useEffect(() => {
        let cancelled = false
        setPhase('loading')
        requestPrompts(sessionId)
          .then((next) => {
            if (cancelled) return
            setData(next)
            setError('')
            setPhase('ready')
          })
          .catch((err) => {
            if (cancelled) return
            setData(null)
            setError(String(err?.message ?? err))
            setPhase('error')
          })
        return () => {
          cancelled = true
        }
      }, [sessionId, tick])

      // 服务端读回来的值同步到界面：文本框在 dirty 时不覆盖，开关和频率总是对齐。
      const serverText = data?.customPrompt?.text ?? ''
      const serverEnabled = data?.customPrompt?.enabled === true
      const serverEvery = Number(data?.customPrompt?.every) || 1
      React.useEffect(() => {
        setCustomState({ enabled: serverEnabled, every: serverEvery })
      }, [serverEnabled, serverEvery])
      React.useEffect(() => {
        if (!dirty) setDraft(serverText)
      }, [serverText, dirty])

      // [NEW prompt-capture] 捕获开关：默认开；关掉后只是不再记录，装配/请求照常。
      const captureEnabled = data?.captureEnabled !== false
      const [captureBusy, setCaptureBusy] = React.useState(false)
      const toggleCapture = () => {
        if (captureBusy) return
        setCaptureBusy(true)
        savePromptCapture(sessionId, !captureEnabled)
          .then(() => setTick((value) => value + 1))
          .catch((err) => setSaveNote(`切换失败：${String(err?.message ?? err)}`))
          .finally(() => setCaptureBusy(false))
      }

      const persist = (patch, note) => {
        setSaveNote('保存中…')
        saveCustomPrompt(sessionId, patch)
          .then(() => {
            setSaveNote(note)
            setTick((value) => value + 1)
          })
          .catch((err) => setSaveNote(`保存失败：${String(err?.message ?? err)}`))
      }

      const needle = query.trim().toLowerCase()
      const matches = (entry) =>
        needle === '' ||
        promptLabel(entry.name).toLowerCase().includes(needle) ||
        entry.name.toLowerCase().includes(needle)
      const sections = (data?.sections ?? []).filter(matches)
      const contexts = (data?.contexts ?? []).filter(matches)
      const injected = (data?.injected ?? []).filter(matches)
      const tools = (data?.tools ?? []).map((tool) => ({ ...tool, tool: true })).filter(matches)
      const total =
        (data?.sections?.length ?? 0) +
        (data?.contexts?.length ?? 0) +
        (data?.injected?.length ?? 0) +
        (data?.tools?.length ?? 0)

      const header = h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px 8px' } },
        h('span', { style: { color: COLOR.text, fontSize: 13, fontWeight: 600 } }, '本会话已有指令'),
        h('span', { style: { color: COLOR.caption, fontSize: 11 } }, total > 0 ? `已取到 ${total} 项` : ''),
        captureEnabled ? null : h('span', { style: { color: '#e5484d', fontSize: 11 } }, '捕获已停止'),
        h('span', { style: { flex: 1 } }),
        data?.at ? h('span', { style: { color: COLOR.caption, fontSize: 11 } }, `装配于 ${formatClock(data.at)}`) : null,
      )

      const toolbar = h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 6, padding: '0 10px 8px' } },
        h('input', {
          value: query,
          onChange: (event) => setQuery(event.target.value),
          placeholder: '搜索指令…',
          spellCheck: false,
          style: {
            flex: '1 1 130px',
            minWidth: 120,
            height: 26,
            padding: '0 8px',
            borderRadius: 8,
            border: `1px solid ${COLOR.border}`,
            background: 'transparent',
            color: COLOR.text,
            font: 'inherit',
            fontSize: 12,
            outline: 'none',
          },
        }),
        h(
          ActionButton,
          {
            onClick: () =>
              setOpenGroups(Object.fromEntries(PROMPT_GROUPS.map((group) => [group, true]))),
            disabled: needle !== '' || PROMPT_GROUPS.every((group) => Boolean(openGroups[group])),
            title: needle !== '' ? '搜索时组保持展开' : '展开全部三栏（条目保持原状）',
          },
          '展开',
        ),
        h(
          ActionButton,
          {
            onClick: () => {
              // 收起连带把条目正文一起折回去；展开只动栏，条目保持自己的状态。
              setOpenGroups({})
              setOpenItems({})
            },
            disabled:
              needle !== '' ||
              (PROMPT_GROUPS.every((group) => !openGroups[group]) &&
                !Object.values(openItems).some(Boolean)),
            title: needle !== '' ? '搜索时组保持展开' : '收起全部三栏（连带条目正文）',
          },
          '收起',
        ),
        h('span', { style: { width: 1, height: 14, background: COLOR.border, margin: '0 2px' } }),
        h(
          ActionButton,
          {
            onClick: toggleCapture,
            disabled: captureBusy,
            title: captureEnabled
              ? '停止记录每一轮的装配结果（不影响装配与请求）'
              : '恢复记录装配结果',
          },
          captureEnabled ? '禁用' : '启用',
        ),
        h(ActionButton, { onClick: () => setTick((value) => value + 1), title: '重新读取最近一次装配结果' }, '刷新'),
      )

      const note = (text) =>
        h(
          'div',
          { style: { padding: '24px 18px', color: COLOR.caption, fontSize: 12, lineHeight: '18px', textAlign: 'center' } },
          text,
        )

      // [NEW custom-prompt] 只负责保存文本；启用和频率是独立控件，改了就存。
      const saveText = () => {
        setSaveNote('保存中…')
        saveCustomPrompt(sessionId, { text: draft ?? '' })
          .then(() => {
            setSaveNote('文本已保存')
            setDirty(false)
            setTick((value) => value + 1)
          })
          .catch((err) => setSaveNote(`保存失败：${String(err?.message ?? err)}`))
      }
      const toggleEnabled = () => {
        const next = !customState.enabled
        setCustomState((state) => ({ ...state, enabled: next }))
        persist({ enabled: next }, next ? '已启用' : '已停用')
      }
      const commitEvery = (raw) => {
        const every = Math.min(10, Math.max(1, Math.floor(Number(raw) || 1)))
        setCustomState((state) => ({ ...state, every }))
        persist({ every }, `每 ${every} 轮发一次`)
      }

      const editor =
        phase === 'ready' && data
          ? h(
            'div',
            { 'data-custom-prompt': 'true', style: { padding: '2px 12px 10px' } },
            h('textarea', {
              value: draft ?? '',
              onChange: (event) => {
                setDraft(event.target.value)
                setDirty(true)
                setSaveNote('')
              },
              rows: 4,
              placeholder: '会包成 <system-reminder> 作为 user 消息插入（和 AGENTS.md 同级）。\n注入后可在 注入消息->gadget-custom-prompt 查看',
              spellCheck: false,
              style: {
                width: '100%',
                boxSizing: 'border-box',
                minHeight: 76,
                resize: 'vertical',
                padding: '6px 8px',
                borderRadius: 8,
                border: `1px solid ${COLOR.border}`,
                background: 'transparent',
                color: COLOR.text,
                font: 'inherit',
                fontSize: 12,
                lineHeight: '18px',
                outline: 'none',
              },
            }),
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, flexWrap: 'wrap' } },
              h(
                ActionButton,
                { onClick: saveText, disabled: !dirty, title: '只保存文本' },
                '保存',
              ),
              h(
                'label',
                { style: { display: 'flex', alignItems: 'center', gap: 4, color: COLOR.secondary, fontSize: 12, cursor: 'pointer' } },
                h('input', {
                  type: 'checkbox',
                  checked: customState.enabled,
                  onChange: toggleEnabled,
                  style: { margin: 0, accentColor: COLOR.accent, cursor: 'pointer' },
                }),
                '启用',
              ),
              h(
                'label',
                { style: { display: 'flex', alignItems: 'center', gap: 4, color: COLOR.secondary, fontSize: 12 } },
                '每',
                h('input', {
                  type: 'number',
                  min: 1,
                  max: 10,
                  value: customState.every,
                  onChange: (event) => {
                    const every = Math.min(10, Math.max(1, Math.floor(Number(event.target.value) || 1)))
                    setCustomState((state) => ({ ...state, every }))
                  },
                  onBlur: (event) => commitEvery(event.target.value),
                  style: {
                    width: 46,
                    height: 24,
                    padding: '0 4px',
                    borderRadius: 6,
                    border: `1px solid ${COLOR.border}`,
                    background: 'transparent',
                    color: COLOR.text,
                    font: 'inherit',
                    fontSize: 12,
                    textAlign: 'center',
                  },
                }),
                '轮发一次',
              ),
              h('span', { style: { color: COLOR.caption, fontSize: 11 } }, saveNote),
            ),
          )
          : null

      // [NEW custom-prompt] 跟四组数据栏一样折叠：平时只显示一行状态，点开才露出输入框。
      const customOpen = Boolean(openGroups.custom)
      const toggleCustom = () =>
        setOpenGroups((previous) => ({ ...previous, custom: !previous.custom }))
      const customStatus = customState.enabled ? `已启用 · 每 ${customState.every} 轮` : '未启用'
      const customGroup =
        phase === 'ready' && data
          ? h(
            'div',
            { 'data-prompt-group': 'custom' },
            h(
              'div',
              {
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px 4px',
                  position: 'sticky',
                  top: 0,
                  zIndex: 1,
                  background: COLOR.panel,
                  borderTop: `1px solid ${COLOR.border}`,
                },
              },
              h(
                'button',
                {
                  type: 'button',
                  'data-group-action': 'expand',
                  title: customOpen ? '收起这一栏' : '展开这一栏',
                  onClick: toggleCustom,
                  style: minimalButtonStyle({ width: 18, height: 18, padding: 0, justifyContent: 'center' }),
                },
                customOpen ? '▾' : '▸',
              ),
              h(
                'button',
                {
                  type: 'button',
                  'data-group-action': 'expand',
                  title: customOpen ? '收起这一栏' : '展开这一栏',
                  onClick: toggleCustom,
                  style: minimalButtonStyle({ color: COLOR.secondary, fontSize: 12, fontWeight: 600, padding: '0 2px' }),
                },
                '自定义提示词',
              ),
              h('span', { style: { color: COLOR.caption, fontSize: 11 } }, customStatus),
              h('span', { style: { flex: 1 } }),
              h(
                'span',
                { style: { color: COLOR.caption, fontSize: 11, fontVariantNumeric: 'tabular-nums' } },
                `${Array.from(draft ?? '').length} 字`,
              ),
            ),
            customOpen ? editor : null,
          )
          : null

      let body
      if (phase === 'loading') body = note('读取中…')
      else if (phase === 'error') body = note(`读取失败：${error}`)
      else if (data?.ok !== true)
        body = note(
          captureEnabled
            ? (data?.error ?? '拿不到这个会话的装配结果。')
            : '捕获已关闭：不再记录新的装配结果。点「启用」恢复。',
        )
      else if (total === 0) body = note('最近一次装配里没有可显示的段落。')
      else if (sections.length + contexts.length + injected.length + tools.length === 0) body = note('没有匹配的指令')
      else {
        const renderGroup = (id, title, entries) => {
          if (entries.length === 0 && needle !== '') return null
          const open = needle !== '' || Boolean(openGroups[id])
          // 注入消息的 outdate 语义不同：不是「装配里没有」，而是「本轮没有重新注入」。
          const perTurn = id === 'injected'
          const toggle = () =>
            setOpenGroups((previous) => ({ ...previous, [id]: !previous[id] }))
          const outdateCount = entries.filter((entry) => entry.missing === true).length
          const liveEntries = entries.filter((entry) => entry.missing !== true)
          const freshOutdateCount = entries.filter(
            (entry) => entry.missing === true && entry.missingFor === 1,
          ).length
          const totalChars = liveEntries.reduce((sum, entry) => sum + (entry.chars || 0), 0)
          // [NEW prompt-diff] 栏级也显示变化：上一轮没有的条目按 0 字算，所以新增会体现为增长。
          // 只有拿到过 prevChars（不是第一次装配）才比，避免第一屏全是红绿。
          const hasBaseline = entries.some((entry) => typeof entry.prevChars === 'number')
          const prevTotal = entries.reduce(
            (sum, entry) => sum + (entry.isNew ? 0 : Number(entry.prevChars) || 0),
            0,
          )
          const groupGrew = totalChars > prevTotal
          const groupChanged = hasBaseline && totalChars !== prevTotal
          const newCount = entries.filter((entry) => entry.isNew === true).length
          return h(
            'div',
            { key: id, 'data-prompt-group': id },
            h(
              'div',
              {
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px 4px',
                  position: 'sticky',
                  top: 0,
                  zIndex: 1,
                  background: COLOR.panel,
                  borderTop: `1px solid ${COLOR.border}`,
                },
              },
              h(
                'button',
                {
                  type: 'button',
                  'data-group-action': 'expand',
                  title: open ? '收起这一栏' : `展开这一栏（${entries.length} 项）`,
                  onClick: toggle,
                  style: minimalButtonStyle({ width: 18, height: 18, padding: 0, justifyContent: 'center' }),
                },
                open ? '▾' : '▸',
              ),
              h(
                'button',
                {
                  type: 'button',
                  'data-group-action': 'expand',
                  title: open ? '收起这一栏' : `展开这一栏（${entries.length} 项）`,
                  onClick: toggle,
                  style: minimalButtonStyle({ color: COLOR.secondary, fontSize: 12, fontWeight: 600, padding: '0 2px' }),
                },
                title,
              ),
              // [MOD prompt-outdate] 有变灰的条目时，栏头写成「这一轮出现数/总数」；都是活的就照旧。
              h(
                'span',
                {
                  'data-prompt-group-count': outdateCount > 0 ? `${liveEntries.length}/${entries.length}` : `${entries.length}`,
                  title:
                    outdateCount > 0
                      ? `这一栏共 ${entries.length} 项，这一轮出现 ${liveEntries.length} 项`
                      : `${entries.length} 项`,
                  style: {
                    color: COLOR.caption,
                    fontSize: 11,
                    fontVariantNumeric: 'tabular-nums',
                  },
                },
                outdateCount > 0 ? `${liveEntries.length}/${entries.length} 项` : `${entries.length} 项`,
              ),
              h('span', { style: { flex: 1 } }),

              // [MOD prompt-outdate] 栏级 outdate 数：这一轮新失效的条目数
              freshOutdateCount > 0
                ? h(
                  'span',
                  {
                    'data-prompt-group-outdate': freshOutdateCount,
                    title: `这一轮新增 ${freshOutdateCount} 项失效`,
                    style: { color: COLOR.caption, fontSize: 11, fontWeight: 600, marginRight: 6 },
                  },
                  `outdate ${freshOutdateCount}`,
                )
                : null,

              // [MOD prompt-diff] 栏级 new 数：这一栏里上一轮没有的条目数
              newCount > 0
                ? h(
                  'span',
                  {
                    'data-prompt-group-new': newCount,
                    title: `这一栏有 ${newCount} 项是上一轮没有的`,
                    style: { color: COLOR.accent, fontSize: 11, fontWeight: 600 },
                  },
                  `new ${newCount}`,
                )
                : null,
              h(
                'span',
                {
                  'data-prompt-group-diff': groupChanged ? (groupGrew ? 'up' : 'down') : undefined,
                  title: groupChanged
                    ? `上一轮 ${prevTotal} 字，这一轮 ${totalChars} 字（${totalChars - prevTotal >= 0 ? '+' : ''}${totalChars - prevTotal}）`
                    : `${totalChars} 字`,
                  style: {
                    color: groupChanged ? (groupGrew ? '#2f9e44' : '#e5484d') : COLOR.caption,
                    fontSize: 11,
                    fontWeight: groupChanged ? 600 : 400,
                    fontVariantNumeric: 'tabular-nums',
                  },
                },
                groupChanged ? `${prevTotal}→${totalChars}字` : `${totalChars} 字`,
              ),
            ),
            open
              ? entries.map((entry) => {
                const key = `${id}:${entry.name}`
                const label = promptLabel(entry.name)
                const detail = entry.tool
                  ? '工具声明'
                  : `第 ${entry.order} 段${entry.complete ? ' · 独占整份提示词' : ''}`
                const openItem = Boolean(openItems[key])
                const missing = entry.missing === true
                // outdate 只在「这一轮刚变灰」时打；之后只留灰度，不重复提醒。
                const freshOutdate = missing && entry.missingFor === 1
                const toggleItem = () =>
                  setOpenItems((previous) => ({ ...previous, [key]: !previous[key] }))
                // 正文用装配快照里存下的原文，不在这里重新装配：现算要活着的
                // agent，还依赖当步的 toolSet，事后拿到的不是发出去的那份。
                const bodyText = entry.tool
                  ? [entry.description ?? '', prettyJson(entry.parameters)]
                    .filter((part) => String(part).trim() !== '')
                    .join('\n\n')
                  : typeof entry.text === 'string'
                    ? entry.text
                    : ''
                return h(
                  'div',
                  { key, 'data-prompt-item': entry.name, style: { marginLeft: 24 } },
                  h(
                    'div',
                    {
                      role: 'button',
                      tabIndex: 0,
                      'aria-expanded': openItem,
                      'data-prompt-open': openItem ? 'true' : 'false',
                      title: missing
                        ? perTurn
                          ? `${label}：本轮没有重新注入（上一轮 ${entry.chars} 字），它还在会话历史里`
                          : `${label}：上一轮 ${entry.chars} 字，这一轮没有出现`
                        : openItem
                          ? `收起 ${label}`
                          : `展开 ${label}（${entry.chars} 字，只读）`,
                      onClick: toggleItem,
                      onKeyDown: (event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          toggleItem()
                        }
                      },
                      style: {
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '5px 12px 5px 0',
                        borderTop: `1px solid ${COLOR.border}`,
                        background: COLOR.panel,
                        cursor: 'pointer',
                      },
                    },
                    // 跟栏头同一个箭头，不再用 5px 圆点。
                    h(
                      'span',
                      {
                        'aria-hidden': true,
                        style: {
                          width: 18,
                          height: 18,
                          flex: 'none',
                          display: 'grid',
                          placeItems: 'center',
                          color: COLOR.caption,
                          fontSize: 11,
                          lineHeight: '18px',
                        },
                      },
                      openItem ? '▾' : '▸',
                    ),
                    h(
                      'span',
                      {
                        style: {
                          flex: 1,
                          minWidth: 0,
                          color: missing ? COLOR.caption : COLOR.text,
                          fontSize: 12,
                          lineHeight: '18px',
                          fontFamily: entry.tool
                            ? 'var(--dsw-font-mono, ui-monospace, Menlo, Consolas, monospace)'
                            : undefined,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        },
                      },
                      label,
                    ),
                    // [NEW prompt-diff] 和上一轮装配比字数：涨绿、跌红、上一轮没有的标 new；
                    // 这一轮没出现的标灰色 outdate。
                    (() => {
                      if (missing === true) {
                        return h(
                          'span',
                          {
                            'data-prompt-diff': freshOutdate ? 'outdate' : 'outdate-old',
                            title: `${perTurn ? '本轮没有重新注入' : '这一轮没有出现'}（上一轮 ${entry.chars} 字，不计入栏级字数）`,
                            style: {
                              display: 'flex',
                              alignItems: 'center',
                              gap: 4,
                              color: COLOR.caption,
                              opacity: freshOutdate ? 0.65 : 0.45,
                              fontSize: 11,
                              lineHeight: '17px',
                              whiteSpace: 'nowrap',
                            },
                          },
                          // outdate 只在刚变灰那一轮打；之后只靠更淡的灰度表示。
                          freshOutdate ? 'outdate' : null,
                          h(
                            'span',
                            { style: { fontVariantNumeric: 'tabular-nums' } },
                            `${entry.chars} 字`,
                          ),
                        )
                      }
                      if (entry.isNew) {
                        return h(
                          'span',
                          {
                            'data-prompt-diff': 'new',
                            title: `上一轮装配里没有这一项（+${entry.chars}）`,
                            style: {
                              color: COLOR.accent,
                              fontSize: 11,
                              lineHeight: '17px',
                              whiteSpace: 'nowrap',
                              fontWeight: 600,
                            },
                          },
                          'new ',
                          h(
                            'span',
                            { style: { color: COLOR.caption, fontWeight: 400 } },
                            `${entry.chars} 字`,
                          ),
                        )
                      }
                      if (entry.changed === true) {
                        const grew = entry.chars > entry.prevChars
                        return h(
                          'span',
                          {
                            'data-prompt-diff': grew ? 'up' : 'down',
                            title: `上一轮 ${entry.prevChars} 字，这一轮 ${entry.chars} 字（${entry.chars - entry.prevChars >= 0 ? '+' : ''}${entry.chars - entry.prevChars}）`,
                            style: {
                              color: grew ? '#2f9e44' : '#e5484d',
                              fontSize: 11,
                              lineHeight: '17px',
                              whiteSpace: 'nowrap',
                              fontVariantNumeric: 'tabular-nums',
                            },
                          },
                          `${entry.prevChars}→${entry.chars}字`,
                        )
                      }
                      return h(
                        'span',
                        {
                          style: {
                            color: COLOR.caption,
                            fontSize: 11,
                            lineHeight: '17px',
                            whiteSpace: 'nowrap',
                            fontVariantNumeric: 'tabular-nums',
                          },
                        },
                        `${entry.chars} 字`,
                      )
                    })(),
                  ),
                  openItem
                    ? h(
                      'pre',
                      {
                        'data-prompt-body': entry.name,
                        style: {
                          margin: 0,
                          padding: '6px 14px 10px 24px',
                          borderTop: `1px solid ${COLOR.border}`,
                          background: COLOR.panel,
                          color: COLOR.secondary,
                          fontSize: 11,
                          lineHeight: '16px',
                          fontFamily: entry.tool
                            ? 'var(--dsw-font-mono, ui-monospace, Menlo, Consolas, monospace)'
                            : undefined,
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          maxHeight: 320,
                          overflow: 'auto',
                        },
                      },
                      bodyText.trim() === ''
                        ? missing
                          ? '（这一轮没有出现，上一轮的正文也没存下来）'
                          : '（这一段没有正文）'
                        : bodyText,
                    )
                    : null,
                )
              })
              : null,
          )
        }
        body = h(
          React.Fragment,
          null,
          renderGroup('sections', '系统段落', sections),
          renderGroup('contexts', '动态上下文', contexts),
          renderGroup('injected', '注入消息', injected),
          renderGroup('tools', '工具声明', tools),
        )
      }

      // 自定义提示词在列表最前面：没有装配快照时也能编辑（不用等第一条模型请求）。
      const scrollBody = h('div', { style: { overflowY: 'auto', flex: 1 } }, customGroup, body)

      return h(React.Fragment, null, header, toolbar, scrollBody)
    }

    // [NEW notes-ui] 摘要手记。主页 = 分区卡片（左拖设为当前 / 右拖删除确认）；详情 = 左栏分区
    // （笔记拖过去 = 移动）+ 右栏笔记卡（左拖到别的分区 = 移动；右拖 = 删除）。窗口仍是 440×480。
    function NotesPanel({ sessionId }) {
      const [snapshot, setSnapshot] = React.useState(null)
      const [status, setStatus] = React.useState('loading')
      const [error, setError] = React.useState('')
      const [page, setPage] = React.useState('home')
      const [browse, setBrowse] = React.useState(null)
      const [query, setQuery] = React.useState('')
      const [reloadKey, setReloadKey] = React.useState(0)
      const [notice, setNotice] = React.useState('')
      const [confirming, setConfirming] = React.useState(null)
      // [MOD notes-gesture] 笔记右拖删除的卡内确认：{ zone, n, title }；点卡确认、点别处取消。
      const [noteConfirm, setNoteConfirm] = React.useState(null)
      // [NEW notes-detail] 打开的笔记：右栏整块换成编辑器；正文草稿在 noteDraft，返回即丢。
      const [openNote, setOpenNote] = React.useState(null)
      const [noteDraft, setNoteDraft] = React.useState('')
      const [titleDraft, setTitleDraft] = React.useState(null)
      const [noteSaving, setNoteSaving] = React.useState(false)
      // [NEW notes-inline] 主页内联编辑：分区改名 / 分区备注（备注只给用户看，模型看不到）。
      const [nameEdit, setNameEdit] = React.useState(null)
      const [nameDraft, setNameDraft] = React.useState('')
      const [descEdit, setDescEdit] = React.useState(null)
      const [descDraft, setDescDraft] = React.useState('')
      const listScroll = React.useRef(0)
      const listScrollEl = React.useRef(null)
      const [editor, setEditor] = React.useState(null)
      const [drag, setDrag] = React.useState(null)
      const dragRef = React.useRef(null)
      const zoneEls = React.useRef(new Map())
      const suppressClick = React.useRef(false)
      const noticeTimer = React.useRef(0)

      const flash = React.useCallback((text) => {
        setNotice(text)
        if (noticeTimer.current !== 0) window.clearTimeout(noticeTimer.current)
        noticeTimer.current = window.setTimeout(() => setNotice(''), 2600)
      }, [])

      React.useEffect(
        () => () => {
          if (noticeTimer.current !== 0) window.clearTimeout(noticeTimer.current)
        },
        [],
      )

      React.useEffect(() => {
        let alive = true
        if (snapshot === null) setStatus('loading')
        requestNotes(sessionId, browse ?? undefined)
          .then((next) => {
            if (!alive) return
            setSnapshot(next)
            setStatus('ready')
            setError('')
          })
          .catch((cause) => {
            if (!alive) return
            setError(String(cause?.message ?? cause))
            setStatus('error')
          })
        return () => {
          alive = false
        }
      }, [sessionId, browse, reloadKey])

      // [FIX notes-refresh] 面板开着时也要能看到宿主刚写入的东西（比如新会话的 #0）：
      // 每 4 秒轻量重取一次列表；只换快照，不碰正在编辑的草稿。
      React.useEffect(() => {
        const timer = window.setInterval(() => setReloadKey((value) => value + 1), 4000)
        return () => window.clearInterval(timer)
      }, [])


      const run = React.useCallback(
        async (action) => {
          try {
            const next = await saveNotes(sessionId, action)
            setSnapshot(next)
            return next
          } catch (cause) {
            flash(String(cause?.message ?? cause))
            return null
          }
        },
        [sessionId, flash],
      )

      // [FIX notes-move] 移动后页面留在原分区，但服务端返回的是目标区快照（zone/notes 都切成目标区）。
      // 直接 setSnapshot 会让「notes 只认 snapshot.zone === detailZone」瞬间变成空列表，闪出
      // 「这个分区还没有笔记」。这里不整页重取，就地改原区快照：摘掉这条、两区计数各加减一。
      const moveNoteInPlace = React.useCallback(
        async (from, to, n) => {
          try {
            await saveNotes(sessionId, { action: 'moveNote', from, to, n })
          } catch (cause) {
            flash(String(cause?.message ?? cause))
            return
          }
          setSnapshot((current) => {
            if (current === null) return current
            const moved = (current.notes ?? []).find((note) => note.n === n) ?? null
            const zones = (current.zones ?? []).map((zone) => {
              if (zone.name === from) {
                return {
                  ...zone,
                  count: Math.max(0, zone.count - 1),
                  critical: moved?.tag === 'critical' ? Math.max(0, zone.critical - 1) : zone.critical,
                  junk: moved?.tag === 'junk' ? Math.max(0, zone.junk - 1) : zone.junk,
                }
              }
              if (zone.name === to) {
                return {
                  ...zone,
                  count: zone.count + 1,
                  critical: moved?.tag === 'critical' ? zone.critical + 1 : zone.critical,
                  junk: moved?.tag === 'junk' ? zone.junk + 1 : zone.junk,
                }
              }
              return zone
            })
            return {
              ...current,
              zones,
              notes: (current.notes ?? []).filter((note) => note.n !== n),
              zoneInfo: zones.find((zone) => zone.name === current.zone) ?? current.zoneInfo,
            }
          })
          flash(`已移到「${to}」`)
        },
        [sessionId, flash],
      )

      // [NEW notes-detail] 读正文 → 右栏进入编辑态；记住列表滚动位置，返回时恢复。
      const openNoteById = React.useCallback(
        async (zone, n) => {
          try {
            const note = await requestNoteBody(sessionId, zone, n)
            if (listScrollEl.current !== null) listScroll.current = listScrollEl.current.scrollTop
            setOpenNote({ zone, n: note.n, title: note.title, at: note.at, tag: note.tag })
            setNoteDraft(String(note.body ?? ''))
            setTitleDraft(null)
          } catch (cause) {
            flash(String(cause?.message ?? cause))
          }
        },
        [sessionId, flash],
      )

      // 返回不保存：草稿直接丢，回到列表时恢复原来的滚动位置。
      const closeNote = () => {
        setOpenNote(null)
        setNoteDraft('')
        setTitleDraft(null)
        window.requestAnimationFrame(() => {
          if (listScrollEl.current !== null) listScrollEl.current.scrollTop = listScroll.current
        })
      }

      const saveNoteBody = async () => {
        if (openNote === null || noteSaving) return false
        setNoteSaving(true)
        try {
          const next = await saveNotes(sessionId, {
            action: 'updateNote',
            zone: openNote.zone,
            n: openNote.n,
            title: titleDraft === null ? openNote.title : titleDraft.trim() || openNote.title,
            body: noteDraft,
          })
          setSnapshot(next)
          flash('已保存')
          return true
        } catch (cause) {
          flash(String(cause?.message ?? cause))
          return false
        } finally {
          setNoteSaving(false)
        }
      }

      // [MOD notes-ui] 保存并返回：写完才关编辑器；失败就留在原地，草稿不丢。
      const saveAndReturn = async () => {
        const ok = await saveNoteBody()
        if (ok === true) closeNote()
      }

      // 标题失焦保存：只改标题，正文交给「保存并返回」；空标题回退到原值。
      const commitTitle = async () => {
        if (openNote === null || titleDraft === null) return
        const next = titleDraft.trim()
        if (next === openNote.title || next === '') {
          if (next === '') flash('标题不能为空')
          setTitleDraft(null)
          return
        }
        try {
          const saved = await saveNotes(sessionId, {
            action: 'updateNote',
            zone: openNote.zone,
            n: openNote.n,
            title: next,
          })
          setSnapshot(saved)
          setOpenNote({ ...openNote, title: next })
        } catch (cause) {
          flash(String(cause?.message ?? cause))
        }
        setTitleDraft(null)
      }

      const commitRename = async () => {
        const from = nameEdit
        if (from === null) return
        const to = nameDraft.trim()
        setNameEdit(null)
        if (to === '' || to === from) return
        const next = await run({ action: 'renameZone', zone: from, name: to })
        if (next !== null) {
          flash(`已改名「${to}」`)
          if (browse === from) setBrowse(to)
        }
      }

      const commitDesc = async () => {
        const zone = descEdit
        if (zone === null) return
        setDescEdit(null)
        await run({ action: 'setZoneDesc', zone, text: descDraft })
      }

      const zones = snapshot?.zones ?? []
      const active = snapshot?.active ?? null
      const browseValid = browse !== null && zones.some((item) => item.name === browse)
      const detailZone = browseValid ? browse : (active ?? zones[0]?.name ?? null)
      // 快照只带「当前读的那个分区」的笔记；切区还没回来时不拿旧数据冒充新分区。
      const notes = snapshot !== null && snapshot.zone === detailZone ? snapshot.notes : []
      // [MOD notes-ui] 标题旁的数字：主页给全会话条数，详情给当前分区条数。
      const zoneInfo = zones.find((item) => item.name === detailZone) ?? null
      const totalNotes = zones.reduce((sum, item) => sum + (item.count ?? 0), 0)
      const zoneNoteCount = zoneInfo?.count ?? notes.length
      const needle = query.trim().toLowerCase()
      const filteredZones =
        needle === '' ? zones : zones.filter((item) => item.name.toLowerCase().includes(needle))
      const filteredNotes =
        needle === ''
          ? notes
          : notes.filter((item) => `${item.title}\n${item.preview}\n${item.body ?? ''}`.toLowerCase().includes(needle))

      function beginDrag(event, kind, zone, n, title) {
        if (event.button !== undefined && event.button !== 0) return
        try {
          event.currentTarget.setPointerCapture?.(event.pointerId)
        } catch (cause) {
          /* 老浏览器没有指针捕获就退回普通冒泡，至少点击不受影响 */
        }
        dragRef.current = {
          kind,
          zone,
          n,
          title: typeof title === 'string' ? title : '',
          startX: event.clientX,
          startY: event.clientY,
          moved: false,
          over: null,
        }
      }

      function onDragMove(event) {
        const state = dragRef.current
        if (state === null) return
        const dx = event.clientX - state.startX
        const dy = event.clientY - state.startY
        if (!state.moved && Math.abs(dx) < 6 && Math.abs(dy) < 6) return
        state.moved = true
        let over = null
        if (state.kind === 'note') {
          for (const [name, element] of zoneEls.current) {
            if (element === undefined || element === null) continue
            const rect = element.getBoundingClientRect()
            if (
              event.clientX >= rect.left &&
              event.clientX <= rect.right &&
              event.clientY >= rect.top &&
              event.clientY <= rect.bottom
            ) {
              over = name
              break
            }
          }
        }
        state.over = over
        setDrag({ kind: state.kind, zone: state.zone, n: state.n, title: state.title, dx, dy, over })
      }

      function onDragEnd(event) {
        const state = dragRef.current
        dragRef.current = null
        if (state === null) return
        const dx = event.clientX - state.startX
        setDrag(null)
        if (!state.moved) return
        // 拖完浏览器还会补一个 click；先吃掉它，否则拖完就顺手把详情页打开了。
        suppressClick.current = true
        window.setTimeout(() => {
          suppressClick.current = false
        }, 80)
        if (state.kind === 'zone') {
          if (dx <= -50) {
            setConfirming(null)
            run({ action: 'activate', zone: state.zone })
          } else if (dx >= 50) {
            setConfirming(state.zone)
          }
          return
        }
        // [MOD notes-gesture] 左拖的唯一有效落点是左栏其它分区；右拖 = 删除（卡内确认）。
        // 落进左栏其它分区：不论方向都算移动（移动后留在原分区）。
        if (state.over !== null && state.over !== state.zone) {
          // 移动后留在原分区：本地改快照，不跟着跳到目标区，也不整页重取。
          moveNoteInPlace(state.zone, state.over, state.n)
          return
        }
        // [NEW notes-tag] 判轴：|dx| ≥ |dy| 才走水平（右拖删除）；否则上下调一级标记。
        const dy = event.clientY - state.startY
        if (Math.abs(dx) >= Math.abs(dy)) {
          if (dx >= 50) {
            setNoteConfirm({ zone: state.zone, n: state.n, title: state.title })
          }
          return
        }
        if (Math.abs(dy) < 40) return
        const currentTag = notes.find((note) => note.n === state.n)?.tag ?? null
        const nextTag = stepTag(currentTag, dy < 0 ? 1 : -1)
        if (nextTag === currentTag) {
          flash(currentTag === 'critical' ? '已经是重点' : '已经是废件')
          return
        }
        run({ action: 'setTag', zone: state.zone, n: state.n, tag: nextTag ?? '' }).then((next) => {
          if (next !== null) flash(`已标为${tagLabel(nextTag)}`)
        })
      }

      function onZoneClick(item) {
        if (suppressClick.current) return
        if (confirming !== null) {
          if (confirming !== item.name) {
            setConfirming(null)
            return
          }
          if (item.name === active) {
            setConfirming(null)
            flash('当前分区不能删，先切到别的区')
            return
          }
          setConfirming(null)
          run({ action: 'removeZone', zone: item.name })
          return
        }
        setBrowse(item.name)
        setPage('detail')
        setQuery('')
      }

      // 确认删除时点卡片以外的地方 = 取消（卡片自己的 onClick 已经 stopPropagation 之外的情况）。
      function onHomeClick(event) {
        if (confirming === null) return
        if (typeof event.target?.closest === 'function' && event.target.closest('[data-zone-card]') !== null) return
        setConfirming(null)
      }

      function openEditor() {
        if (openNote !== null) closeNote()
        if (page === 'home' || zones.length === 0 || detailZone === null) {
          setEditor({ kind: 'zone', name: '' })
          return
        }
        setEditor({ kind: 'note', zone: detailZone, title: '', body: '' })
      }

      async function saveEditor() {
        if (editor === null) return
        if (editor.kind === 'zone') {
          const name = editor.name.trim()
          if (name === '') {
            flash('分区名不能为空')
            return
          }
          const next = await run({ action: 'createZone', name })
          if (next !== null) {
            setEditor(null)
            flash(`已建分区「${name}」`)
          }
          return
        }
        const title = editor.title.trim()
        if (title === '') {
          flash('标题不能为空')
          return
        }
        const next = await run({ action: 'createNote', zone: editor.zone, title, body: editor.body })
        if (next !== null) {
          setEditor(null)
          setBrowse(editor.zone)
          setPage('detail')
          flash('已记下')
        }
      }

      const emptyStyle = {
        padding: '26px 14px',
        color: COLOR.caption,
        fontSize: 12,
        lineHeight: '18px',
        textAlign: 'center',
      }

      const zoneBadgeStyle = {
        flex: 'none',
        fontSize: 9,
        lineHeight: '12px',
        padding: '0 3px',
        borderRadius: 4,
        border: `1px solid ${COLOR.accent}`,
        color: COLOR.accent,
      }

      // [NEW notes-inline] 主页内联输入框：无框（只留底线感）、滚轮不滚内容、到上限拒绝回车。
      const inlineInputStyle = {
        boxSizing: 'border-box',
        width: '100%',
        padding: '1px 4px',
        borderRadius: 5,
        border: `1px solid ${COLOR.accent}`,
        background: 'transparent',
        color: COLOR.text,
        font: 'inherit',
        fontSize: 12,
        outline: 'none',
      }
      const ZONE_DESC_ROWS = 5
      // 备注框行数：按草稿里的换行数长高，最多 5 行。
      const descRows = Math.min(ZONE_DESC_ROWS, Math.max(1, String(descDraft).split('\n').length))

      const tagBadge = (tag) => {
        const critical = tag === 'critical'
        const color = critical ? COLOR.accent : COLOR.caption
        return h(
          'span',
          {
            style: {
              flex: 'none',
              fontSize: 9.5,
              lineHeight: '14px',
              padding: '0 4px',
              borderRadius: 4,
              border: `1px solid ${color}`,
              color,
            },
          },
          critical ? '重点' : '废件',
        )
      }

      // [MOD notes-ui] 和工具启用/指令透视用同一套按钮（ActionButton，带 hover），不再自绘小胶囊。
      const mini = (label, onClick, options = {}) =>
        h(ActionButton, { onClick, disabled: options.disabled, title: options.title }, label)

      function renderZoneCard(item) {
        const confirmingThis = confirming === item.name
        const isCurrent = item.name === active
        const dragging = drag !== null && drag.kind === 'zone' && drag.zone === item.name
        return h(
          'div',
          {
            key: item.name,
            'data-zone-card': item.name,
            onClick: () => onZoneClick(item),
            onPointerDown: (event) => beginDrag(event, 'zone', item.name, null, null),
            onPointerMove: onDragMove,
            onPointerUp: onDragEnd,
            onPointerCancel: onDragEnd,
            style: {
              position: 'relative',
              boxSizing: 'border-box',
              height: descEdit === item.name ? 'auto' : 85,
              minHeight: 85,
              marginBottom: 8,
              padding: '9px 10px',
              borderRadius: 10,
              border: `1px solid ${confirmingThis ? '#d9534f' : COLOR.border}`,
              background: dragging ? 'color-mix(in srgb, currentColor 5%, transparent)' : 'transparent',
              cursor: 'grab',
              overflow: 'hidden',
              userSelect: 'none',
              touchAction: 'none',
              transform: dragging ? `translateX(${drag.dx}px)` : undefined,
              zIndex: dragging ? 2 : undefined,
            },
          },
          h(
            'div',
            {
              style: {
                display: 'flex',
                gap: 10,
                filter: confirmingThis ? 'blur(2px)' : 'none',
                opacity: confirmingThis ? 0.4 : 1,
              },
            },
            h(
              'div',
              { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' } },
              h(
                'div',
                { style: { display: 'flex', alignItems: 'center', gap: 6, height: 24 } },
                nameEdit === item.name
                  ? h('input', {
                      autoFocus: true,
                      'data-inline-edit': 'true',
                      value: nameDraft,
                      onChange: (event) => setNameDraft(event.target.value),
                      onBlur: commitRename,
                      onKeyDown: (event) => {
                        if (event.key === 'Enter') commitRename()
                        else if (event.key === 'Escape') setNameEdit(null)
                      },
                      onPointerDown: (event) => event.stopPropagation(),
                      onClick: (event) => event.stopPropagation(),
                      style: { ...inlineInputStyle, width: '100%', height: 18, fontSize: 12.5, fontWeight: 600 },
                    })
                  : h(
                      'span',
                      {
                        title: '点击改名',
                        onClick: (event) => {
                          event.stopPropagation()
                          setNameEdit(item.name)
                          setNameDraft(item.name)
                        },
                        onPointerDown: (event) => event.stopPropagation(),
                        style: {
                          minWidth: 0,
                          fontSize: 12.5,
                          fontWeight: 600,
                          color: COLOR.text,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          cursor: 'text',
                        },
                      },
                      item.name,
                    ),
                isCurrent ? h('span', { style: zoneBadgeStyle }, '当前') : null,
              ),
              h(
                'div',
                { style: { fontSize: 11, color: COLOR.caption, marginTop: 7 } },
                item.lastAt !== '' ? `最近更新：${notesTimeLabel(item.lastAt)}` : '还没有记录',
              ),
              h(
                'div',
                { style: { fontSize: 11, color: COLOR.secondary, marginTop: 4 } },
                `${item.count} 条摘要${item.critical > 0 ? ` · ${item.critical} 重点` : ''}${
                  item.junk > 0 ? ` · ${item.junk} 废件` : ''
                }`,
              ),
            ),
            h(
              'div',
              { style: { width: 164, flex: 'none', minWidth: 0, display: 'flex', flexDirection: 'column' } },
              descEdit === item.name
                ? h('textarea', {
                    autoFocus: true,
                    'data-inline-edit': 'true',
                    value: descDraft,
                    rows: Math.min(ZONE_DESC_ROWS, Math.max(1, descDraft.split('\n').length)),
                    onChange: (event) =>
                      setDescDraft(event.target.value.split('\n').slice(0, ZONE_DESC_ROWS).join('\n')),
                    onBlur: commitDesc,
                    onKeyDown: (event) => {
                      // [MOD notes-inline] 到 5 行后再按回车直接拒绝；输入框内不滚动，长出来就长。
                      if (event.key === 'Enter' && descDraft.split('\n').length >= ZONE_DESC_ROWS) {
                        event.preventDefault()
                      } else if (event.key === 'Escape') {
                        setDescEdit(null)
                      }
                    },
                    onPointerDown: (event) => event.stopPropagation(),
                    onClick: (event) => event.stopPropagation(),
                    style: {
                      ...inlineInputStyle,
                      width: '100%',
                      resize: 'none',
                      overflow: 'hidden',
                      fontSize: 10.5,
                      lineHeight: '13px',
                      padding: '2px 4px',
                    },
                  })
                : h(
                    'div',
                    {
                      title: '点击编辑分区备注（只有你自己能看到）',
                      onClick: (event) => {
                        event.stopPropagation()
                        setDescEdit(item.name)
                        setDescDraft(item.desc ?? '')
                      },
                      onPointerDown: (event) => event.stopPropagation(),
                      style: {
                        fontSize: 10.5,
                        lineHeight: '13px',
                        color: item.desc ? COLOR.secondary : COLOR.caption,
                        whiteSpace: 'pre-wrap',
                        overflow: 'hidden',
                        // [FIX desc-lines] 之前写死 52（正好 4×13px），5 行备注会被裁掉一行。
                        maxHeight: ZONE_DESC_ROWS * 13,
                        cursor: 'text',
                      },
                    },
                    item.desc ? item.desc : '...',
                  ),
            ),
          ),
          confirmingThis
            ? h(
                'div',
                {
                  style: {
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 2,
                    padding: '0 10px',
                    textAlign: 'center',
                  },
                },
                h(
                  'div',
                  { style: { fontSize: 13, fontWeight: 600, color: COLOR.text } },
                  isCurrent ? `「${item.name}」是当前分区` : `确定删除「${item.name}」？`,
                ),
                h(
                  'div',
                  { style: { fontSize: 11, color: COLOR.caption } },
                  isCurrent
                    ? '先切到别的分区再删'
                    : `含 ${item.count} 条摘要${item.critical > 0 ? `、${item.critical} 条重点` : ''}`,
                ),
                h(
                  'div',
                  { style: { fontSize: 10, color: COLOR.caption, opacity: 0.75 } },
                  isCurrent ? '点击任意位置取消' : '点击卡片确认，点击别处取消',
                ),
              )
            : null,
        )
      }

      const homeBody = h(
        'div',
        { style: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 12px 10px' }, onClick: onHomeClick },
        filteredZones.length === 0
          ? h(
              'div',
              { style: emptyStyle },
              zones.length === 0
                ? '还没有分区。点「新建」建一个；模型第一次记手记时会自动建 main。'
                : '没有匹配的分区',
            )
          : filteredZones.map(renderZoneCard),
      )

      const leftColumn = h(
        'div',
        {
          style: {
            width: 100,
            flex: 'none',
            overflowY: 'auto',
            paddingRight: 6,
            borderRight: `1px solid ${COLOR.border}`,
          },
        },
        zones.map((item) =>
          h(
            'div',
            {
              key: item.name,
              ref: (element) => {
                if (element === null) zoneEls.current.delete(item.name)
                else zoneEls.current.set(item.name, element)
              },
              onClick: () => {
                if (suppressClick.current) return
                setOpenNote(null)
                setNoteDraft('')
                setTitleDraft(null)
                setBrowse(item.name)
                setQuery('')
              },
              style: {
                boxSizing: 'border-box',
                height: 58,
                marginBottom: 6,
                padding: '6px 7px',
                borderRadius: 8,
                // [MOD notes-ui] 当前分区描蓝：比 hover 更明确地在哪个区。
                border: `1px solid ${
                  item.name === detailZone ? COLOR.accent : drag?.over === item.name ? COLOR.accent : COLOR.border
                }`,
                background:
                  item.name === detailZone
                    ? 'color-mix(in srgb, currentColor 10%, transparent)'
                    : drag?.over === item.name
                      ? 'color-mix(in srgb, currentColor 8%, transparent)'
                      : 'transparent',
                cursor: 'pointer',
                overflow: 'hidden',
                userSelect: 'none',
              },
            },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: 3 } },
              h(
                'span',
                {
                  style: {
                    minWidth: 0,
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: COLOR.text,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  },
                },
                item.name,
              ),
              item.name === active ? h('span', { style: zoneBadgeStyle }, '当前') : null,
            ),
            h(
              'div',
              { style: { fontSize: 10, color: COLOR.caption, marginTop: 4 } },
              `${item.count} 条${item.critical > 0 ? ` · ${item.critical} 重点` : ''}`,
            ),
          ),
        ),
      )

      // [NEW notes-detail] 打开笔记：右栏整块换成 标题（点击改）+ 保存/返回 + 常驻正文框。
      const noteEditorColumn =
        openNote === null
          ? null
          : h(
              'div',
              { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', paddingLeft: 8 } },
              h(
                'div',
                { style: { display: 'flex', alignItems: 'flex-start', gap: 6 } },
                titleDraft === null
                  ? h(
                      'div',
                      {
                        onClick: () => setTitleDraft(openNote.title),
                        title: '点击编辑标题',
                        style: {
                          flex: 1,
                          minWidth: 0,
                          fontSize: 13.5,
                          fontWeight: 700,
                          color: COLOR.text,
                          lineHeight: '19px',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          cursor: 'text',
                        },
                      },
                      openNote.title !== '' ? openNote.title : `#${openNote.n}`,
                    )
                  : h('input', {
                      autoFocus: true,
                      'data-inline-edit': 'true',
                      value: titleDraft,
                      onChange: (event) => setTitleDraft(event.target.value),
                      onBlur: commitTitle,
                      onKeyDown: (event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          event.currentTarget.blur()
                        } else if (event.key === 'Escape') {
                          setTitleDraft(null)
                        }
                      },
                      style: { ...inlineInputStyle, flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 700 },
                    }),
              ),
              // [MOD notes-ui] 左半留白、右半「保存 / 返回」，整行当标题与正文的隔断。
              h(
                'div',
                { style: { display: 'flex', alignItems: 'center', gap: 10, height: 28, margin: '2px 0 4px' } },
                // [MOD notes-ui] 编号放在这一行最左，和模型工具里的 #n 对得上。
                h('span', { style: { color: COLOR.caption, fontSize: 11 } }, `#${openNote.n}`),
                h('span', { style: { flex: 1 } }),
                h('span', { style: { display: 'flex', justifyContent: 'flex-end' } },
                  mini('保存并返回', saveAndReturn, { disabled: noteSaving, title: '保存标题和正文，然后回到列表（Esc 放弃修改）' }),
                ),
              ),
              h('textarea', {
                'data-inline-edit': 'true',
                value: noteDraft,
                onChange: (event) => setNoteDraft(event.target.value),
                // Esc = 放弃这次正文修改（等同「返回」），由面板自己处理。
                onKeyDown: (event) => {
                  if (event.key === 'Escape') closeNote()
                },
                spellCheck: false,
                placeholder: '正文（失焦不保存；点「保存并返回」才写入，Esc 放弃）',
                style: {
                  flex: 1,
                  minHeight: 120,
                  width: '100%',
                  boxSizing: 'border-box',
                  resize: 'none',
                  padding: '7px 9px',
                  borderRadius: 8,
                  border: `1px solid ${COLOR.border}`,
                  background: 'transparent',
                  color: COLOR.text,
                  font: 'inherit',
                  fontSize: 12,
                  lineHeight: '18px',
                  outline: 'none',
                },
              }),
            )

      const rightColumn =
        openNote !== null
          ? noteEditorColumn
          : h(
        'div',
        { ref: listScrollEl, style: { flex: 1, minWidth: 0, overflowY: 'auto', paddingLeft: 8 } },
        filteredNotes.length === 0
          ? h(
              'div',
              { style: emptyStyle },
              needle !== ''
                ? '没有匹配的笔记'
                : notes.length === 0
                  ? '这个分区还没有笔记。点「新建」记一条。'
                  : '没有笔记',
            )
          : filteredNotes.map((item) => {
              const dragging = drag !== null && drag.kind === 'note' && drag.n === item.n && drag.zone === detailZone
              const confirmingThis =
                noteConfirm !== null && noteConfirm.zone === detailZone && noteConfirm.n === item.n
              return h(
                'div',
                {
                  key: item.n,
                  'data-note-card': item.n,
                  onClick: () => {
                    if (suppressClick.current) return
                    if (confirmingThis) {
                      setNoteConfirm(null)
                      run({ action: 'removeNote', zone: detailZone, n: item.n })
                      return
                    }
                    openNoteById(detailZone, item.n)
                  },
                  onPointerDown: (event) => beginDrag(event, 'note', detailZone, item.n, item.title),
                  onPointerMove: onDragMove,
                  onPointerUp: onDragEnd,
                  onPointerCancel: onDragEnd,
                  style: {
                    position: 'relative',
                    boxSizing: 'border-box',
                    height: 64,
                    marginBottom: 6,
                    padding: '7px 8px',
                    borderRadius: 8,
                    border: `1px solid ${confirmingThis ? '#d9534f' : COLOR.border}`,
                    background: 'transparent',
                    cursor: 'grab',
                    overflow: 'hidden',
                    userSelect: 'none',
                    touchAction: 'none',
                    transform: dragging ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined,
                    zIndex: dragging ? 3 : undefined,
                  },
                },
                h(
                  'div',
                  {
                    style: {
                      filter: confirmingThis ? 'blur(2px)' : undefined,
                      opacity: confirmingThis ? 0.35 : 1,
                    },
                  },
                  h(
                    'div',
                    { style: { display: 'flex', alignItems: 'center', gap: 6 } },
                  h(
                    'span',
                    {
                      style: {
                        flex: 1,
                        minWidth: 0,
                        fontSize: 12,
                        color: COLOR.text,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      },
                    },
                    `${item.title !== '' ? item.title : `#${item.n}`}`,
                  ),
                  item.tag === 'critical' || item.tag === 'junk' ? tagBadge(item.tag) : null,
                ),
                h(
                  'div',
                  {
                    style: {
                      fontSize: 11,
                      color: COLOR.secondary,
                      lineHeight: '15px',
                      marginTop: 4,
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    },
                  },
                  `${item.preview !== '' ? item.preview : '（无正文）'}`,
                  ),
                ),
                confirmingThis
                  ? h(
                      'div',
                      {
                        style: {
                          position: 'absolute',
                          inset: 0,
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 2,
                          padding: '0 8px',
                          textAlign: 'center',
                        },
                      },
                      h(
                        'div',
                        { style: { fontSize: 12.5, fontWeight: 600, color: COLOR.text } },
                        `确定删除「${item.title !== '' ? item.title : `#${item.n}`}」？`,
                      ),
                      h(
                        'div',
                        { style: { fontSize: 10.5, color: COLOR.caption } },
                        '点击卡片确认，点击别处取消',
                      ),
                    )
                  : null,
              )
            }),
      )

      const detailBody = h(
        'div',
        {
          // [MOD notes-gesture] 点卡片外的任何地方都取消删除确认（卡片自己的 onClick 先处理）。
          onClick: (event) => {
            if (noteConfirm === null) return
            const card = event.target?.closest?.('[data-note-card]')
            if (card === null || card === undefined) setNoteConfirm(null)
          },
          style: {
            flex: 1,
            minHeight: 0,
            display: 'flex',
            gap: 8,
            padding: '0 12px 10px',
            overflow: 'hidden',
          },
        },
        leftColumn,
        rightColumn,
      )

      let content
      if (status === 'loading' && snapshot === null) content = h('div', { style: emptyStyle }, '读取中…')
      else if (status === 'error' && snapshot === null)
        content = h('div', { style: emptyStyle }, `读取失败：${error}。点「刷新」重试。`)
      else content = page === 'home' ? homeBody : detailBody

      // [MOD notes-ui] 计数已在上面算好（zoneInfo/totalNotes/zoneNoteCount），这里只取标题。
      const headerText = page === 'home' ? '本会话已有摘要' : `${detailZone ?? '手记'} 详情`
      // [MOD notes-ui] 标题行与工具启用/指令透视对齐：13px 标题 + 12px 次要色计数。
      const header = h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px 8px' } },
        h('span', { style: { color: COLOR.text, fontSize: 13, fontWeight: 600 } }, headerText),
        h(
          'span',
          { style: { color: COLOR.caption, fontSize: 12 } },
          page === 'home' ? `${totalNotes} 条` : `${zoneNoteCount} 条`,
        ),
        h('span', { style: { flex: 1 } }),
      )

      const toolbar = h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 6, padding: '0 10px 8px', flexWrap: 'wrap' } },
        h('input', {
          value: query,
          onChange: (event) => setQuery(event.target.value),
          placeholder: page === 'home' ? '搜索分区…' : '搜索笔记…',
          spellCheck: false,
          style: {
            flex: '1 1 130px',
            minWidth: 120,
            height: 26,
            padding: '0 8px',
            borderRadius: 8,
            border: `1px solid ${COLOR.border}`,
            background: 'transparent',
            color: COLOR.text,
            font: 'inherit',
            fontSize: 12,
            outline: 'none',
          },
        }),
        mini('主页', () => {
          setPage('home')
          setConfirming(null)
          setOpenNote(null)
          setNoteDraft('')
          setTitleDraft(null)
          setQuery('')
        }),
        mini('详情', () => {
          if (zones.length === 0) {
            flash('还没有分区')
            return
          }
          // 打开的是「当前分区」：清掉浏览态 + 退出正文编辑 + 强制重取，免得停在旧分区。
          setBrowse(null)
          setOpenNote(null)
          setNoteDraft('')
          setTitleDraft(null)
          setPage('detail')
          setQuery('')
          setReloadKey((value) => value + 1)
        }),
        h('span', {
          'aria-hidden': true,
          style: { width: 1, height: 14, background: COLOR.border, margin: '0 2px' },
        }),
        mini('新建', openEditor),
        mini('刷新', () => setReloadKey((value) => value + 1)),
      )

      const dragHintText = (() => {
        if (drag === null) return ''
        if (drag.kind === 'zone') {
          if (drag.dx <= -50) return '松手：设为当前分区'
          if (drag.dx >= 50) return '松手：删除这个分区'
          return '左拖 = 设为当前 · 右拖 = 删除'
        }
        if (drag.over !== null) return `松手：移到「${drag.over}」`
        if (Math.abs(drag.dx) >= Math.abs(drag.dy ?? 0)) {
          return drag.dx >= 50 ? '松手：删除这条笔记' : '左拖入其他分区 · 右拖可删除'
        }
        if (drag.dy <= -40) return '松手：升一级（重点）'
        if (drag.dy >= 40) return '松手：降一级（废件）'
        return '上拖升一级 · 下拖降一级'
      })()

      const hint =
        drag === null
          ? null
          : h(
              'div',
              {
                style: {
                  position: 'absolute',
                  left: '50%',
                  bottom: 8,
                  transform: 'translateX(-50%)',
                  padding: '3px 10px',
                  borderRadius: 999,
                  background: 'rgba(0,0,0,.72)',
                  color: '#fff',
                  fontSize: 11,
                  whiteSpace: 'nowrap',
                  pointerEvents: 'none',
                  zIndex: 20,
                },
              },
              dragHintText,
            )

      const noticeBar =
        notice === ''
          ? null
          : h(
              'div',
              {
                style: {
                  position: 'absolute',
                  left: '50%',
                  bottom: 30,
                  transform: 'translateX(-50%)',
                  maxWidth: 'calc(100% - 24px)',
                  padding: '3px 10px',
                  borderRadius: 8,
                  background: 'rgba(0,0,0,.78)',
                  color: '#fff',
                  fontSize: 11,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  zIndex: 21,
                },
              },
              notice,
            )

      const inputStyle = {
        height: 30,
        padding: '0 8px',
        borderRadius: 8,
        border: `1px solid ${COLOR.border}`,
        background: 'transparent',
        color: COLOR.text,
        font: 'inherit',
        fontSize: 12,
        outline: 'none',
      }

      const editorModal =
        editor === null
          ? null
          : h(
              'div',
              {
                style: {
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 12,
                  background: 'rgba(0,0,0,.45)',
                  zIndex: 30,
                },
                onClick: (event) => {
                  if (event.target === event.currentTarget) setEditor(null)
                },
              },
              h(
                'div',
                {
                  style: {
                    boxSizing: 'border-box',
                    width: '100%',
                    maxWidth: 340,
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    background: COLOR.panel,
                    border: `1px solid ${COLOR.border}`,
                    borderRadius: 10,
                  },
                },
                h(
                  'div',
                  { style: { fontSize: 13, fontWeight: 600, color: COLOR.text } },
                  editor.kind === 'zone' ? '新建分区' : `新建摘要${editor.zone !== undefined ? ` · ${editor.zone}` : ''}`,
                ),
                h('input', {
                  'data-inline-edit': 'true',
                  autoFocus: true,
                  value: editor.kind === 'zone' ? editor.name : editor.title,
                  placeholder: editor.kind === 'zone' ? '分区名（不能叫 main）' : '标题',
                  onChange: (event) =>
                    setEditor({
                      ...editor,
                      [editor.kind === 'zone' ? 'name' : 'title']: event.target.value,
                    }),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter' && editor.kind === 'zone') saveEditor()
                    else if (event.key === 'Escape') setEditor(null)
                  },
                  style: inputStyle,
                }),
                editor.kind === 'note'
                  ? h('textarea', {
                      'data-inline-edit': 'true',
                      value: editor.body,
                      rows: 6,
                      placeholder: '正文（可空）',
                      onChange: (event) => setEditor({ ...editor, body: event.target.value }),
                      onKeyDown: (event) => {
                        if (event.key === 'Escape') setEditor(null)
                      },
                      style: {
                        padding: '6px 8px',
                        borderRadius: 8,
                        border: `1px solid ${COLOR.border}`,
                        background: 'transparent',
                        color: COLOR.text,
                        font: 'inherit',
                        fontSize: 12,
                        lineHeight: '18px',
                        resize: 'vertical',
                        outline: 'none',
                      },
                    })
                  : null,
                h(
                  'div',
                  { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
                  h(
                    'button',
                    { type: 'button', onClick: () => setEditor(null), style: minimalButtonStyle({ color: COLOR.caption }) },
                    '取消',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      onClick: saveEditor,
                      style: minimalButtonStyle({ color: COLOR.accent, fontWeight: 600 }),
                    },
                    '保存',
                  ),
                ),
              ),
            )

      return h(
        'div',
        { style: { position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } },
        header,
        toolbar,
        content,
        hint,
        noticeBar,
        editorModal,
      )
    }

    // ---------------------------------------------------------------------
    // 草稿整备
    //
    // 上框 = 草稿（开窗时从输入框抓一次，之后可以手改）；下框 = 模型结果；
    // 中间三个按钮：生成（上→下，静默调模型）/ 替换（下→上，整段覆盖上方草稿）/
    // 回写（下→DSH 输入框，整段覆盖）。默认不注入任何参考；滑块只是「改写方向」。
    // ---------------------------------------------------------------------

    // [NEW refine-usage] 把 usage 压成一行短文本：↑输入 ↓输出 · 共 N。
    function formatRefineUsage(usage) {
      if (usage === null || usage === undefined || typeof usage !== 'object') return ''
      const input = Number(usage.inputTokens ?? usage.uncachedInputTokens ?? 0)
      const output = Number(usage.outputTokens ?? 0)
      const total = Number(usage.totalTokens ?? input + output)
      if (!Number.isFinite(total) || total <= 0) return ''
      const short = (value) => {
        const n = Number(value)
        if (!Number.isFinite(n) || n <= 0) return '0'
        return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
      }
      return `↑${short(input)} ↓${short(output)} · 共 ${short(total)}`
    }

    function RefineToggle({ label, active, onClick }) {
      return h(
        'button',
        {
          type: 'button',
          'aria-pressed': active,
          onClick,
          style: {
            height: 24,
            padding: '0 9px',
            borderRadius: 12,
            fontSize: 11,
            lineHeight: '22px',
            color: active ? COLOR.accent : COLOR.caption,
            border: `1px solid ${active ? COLOR.accent : COLOR.border}`,
            background: active ? 'color-mix(in srgb, currentColor 10%, transparent)' : 'transparent',
            cursor: 'pointer',
            userSelect: 'none',
          },
        },
        label,
      )
    }

    // [NEW refine] 分段式「滑轨」：四档等分写在轨道里，选中段盖一个白色胶囊。
    // 支持点击/拖动跨段，左右方向键也能调；不依赖原生 range 的渲染。
    function RefineStrength({ value, onChange }) {
      const trackRef = React.useRef(null)
      const draggingRef = React.useRef(false)
      const count = REFINE_DIRECTION_LABELS.length

      const pick = (clientX) => {
        const track = trackRef.current
        if (track === null) return
        const rect = track.getBoundingClientRect()
        if (rect.width === 0) return
        const ratio = (clientX - rect.left) / rect.width
        const next = Math.max(0, Math.min(count - 1, Math.floor(ratio * count)))
        if (next !== value) onChange(next)
      }

      const end = () => {
        draggingRef.current = false
      }

      return h(
        'div',
        {
          ref: trackRef,
          role: 'slider',
          tabIndex: 0,
          'aria-valuemin': 0,
          'aria-valuemax': count - 1,
          'aria-valuenow': value,
          'data-refine-direction': String(value),
          onPointerDown: (event) => {
            event.preventDefault()
            draggingRef.current = true
            try {
              event.currentTarget.setPointerCapture?.(event.pointerId)
            } catch {
              /* 没有指针捕获也能点选 */
            }
            pick(event.clientX)
          },
          onPointerMove: (event) => {
            if (draggingRef.current) pick(event.clientX)
          },
          onPointerUp: end,
          onPointerCancel: end,
          onKeyDown: (event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            onChange(Math.max(0, Math.min(count - 1, value + (event.key === 'ArrowRight' ? 1 : -1))))
          },
          style: {
            position: 'relative',
            display: 'flex',
            height: 36,
            width: '100%',
            boxSizing: 'border-box',
            borderRadius: 18,
            border: `1px solid ${COLOR.border}`,
            background: 'transparent',
            userSelect: 'none',
            touchAction: 'none',
            cursor: 'pointer',
            outline: 'none',
          },
        },
        REFINE_DIRECTION_LABELS.map((label, index) =>
          h(
            'div',
            {
              key: label,
              onClick: () => onChange(index),
              style: {
                position: 'relative',
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 11,
                color: index === value ? COLOR.text : COLOR.caption,
                fontWeight: index === value ? 600 : 400,
              },
            },
            index === value
              ? h('span', {
                  style: {
                    position: 'absolute',
                    inset: '4px 5px',
                    borderRadius: 14,
                    background: COLOR.panel,
                    border: `1px solid ${COLOR.accent}`,
                    boxShadow: `0 0 0 2px color-mix(in srgb, ${COLOR.accent} 16%, transparent)`,
                  },
                })
              : null,
            index > 0
              ? h('span', {
                  style: { position: 'absolute', left: 0, top: '28%', height: '44%', width: 1, background: COLOR.border },
                })
              : null,
            h('span', { style: { position: 'relative', zIndex: 1 } }, label),
          ),
        ),
      )
    }

    // [NEW refine-memory] 会话级记忆：模型选择和滑块方向存在浏览器本地，不写 Host。
    function refinePrefsKey(sessionId) {
      return `dsh-gadget:refine:${sessionId}`
    }

    function readRefinePrefs(sessionId) {
      try {
        const raw = window.localStorage.getItem(refinePrefsKey(sessionId))
        const value = raw === null ? null : JSON.parse(raw)
        return value !== null && typeof value === 'object' ? value : {}
      } catch (cause) {
        return {}
      }
    }

    function saveRefinePrefs(sessionId, patch) {
      try {
        window.localStorage.setItem(refinePrefsKey(sessionId), JSON.stringify({ ...readRefinePrefs(sessionId), ...patch }))
      } catch (cause) {
        /* 隐私模式或配额满：记不住就算了，不影响生成 */
      }
    }

    function normalizeDirection(value) {
      const number = Number(value)
      return Number.isInteger(number) && number >= 0 && number <= 3 ? number : 1
    }

    function RefinePanel({ sessionId }) {
      const [upper, setUpper] = React.useState('')
      const [lower, setLower] = React.useState('')
      const [useContext, setUseContext] = React.useState(false)
      // [MOD refine-note] 注入手记：''=不注入，否则是笔记编号（字符串，方便 select）。
      const [injectNote, setInjectNote] = React.useState('')
      const [noteOptions, setNoteOptions] = React.useState([])
      // [NEW refine-prompt] 「提示词」模式：上框变成这一档提示词的编辑器，按钮区只剩「保存」。
      const [promptMode, setPromptMode] = React.useState(false)
      const [promptText, setPromptText] = React.useState('')
      const [promptSaving, setPromptSaving] = React.useState(false)
      const promptsRef = React.useRef({ prompts: [], defaults: [] })
      // [NEW refine-memory] 初始值直接取该会话上次的选择，滑杆/模型框不再每次重置。
      const [direction, setDirection] = React.useState(() => normalizeDirection(readRefinePrefs(sessionId).direction))
      const [busy, setBusy] = React.useState(false)
      const [usage, setUsage] = React.useState(null)
      const [notice, setNotice] = React.useState('')
      const [undoDraft, setUndoDraft] = React.useState(null)
      const [modelGroups, setModelGroups] = React.useState([])
      // [NEW refine-memory] 选择框的值：''=跟随会话；否则 "provider::model"。
      const [modelPick, setModelPick] = React.useState(() => {
        const value = readRefinePrefs(sessionId).model
        return typeof value === 'string' ? value : ''
      })
      const abortRef = React.useRef(null)
      const capturedRef = React.useRef(false)

      const flash = (text) => setNotice(text)
      const usageText = formatRefineUsage(usage)

      // 开窗时抓一次输入框：之后用户在上面框里改什么都不再被覆盖。
      React.useEffect(() => {
        if (capturedRef.current) return
        capturedRef.current = true
        const draft = readComposerDraft()
        if (draft === null) setNotice('没找到输入框：可以直接在这上面输入或粘贴草稿。')
        else if (draft.trim() !== '') setUpper(draft)
      }, [])

      React.useEffect(() => () => abortRef.current?.abort(), [])

      // 可选模型列表：列不出来就静默只留「跟随会话」，不挡生成。
      React.useEffect(() => {
        let alive = true
        requestRefineModels(sessionId)
          .then((groups) => {
            if (alive) setModelGroups(groups)
          })
          .catch(() => {
            /* 没有 llm 服务或发现失败：不显示模型分组 */
          })
        return () => {
          alive = false
        }
      }, [sessionId])

      // 可选手记：当前分区的笔记，最新的在前；读不到就只留「不注入手记」。
      React.useEffect(() => {
        let alive = true
        requestNotes(sessionId)
          .then((snapshot) => {
            if (alive) setNoteOptions((snapshot.notes ?? []).slice().sort((left, right) => right.n - left.n))
          })
          .catch(() => {
            /* 没有分区或读不到：下拉里只显示「不注入手记」 */
          })
        return () => {
          alive = false
        }
      }, [sessionId])

      // [NEW refine-memory] 切会话时套用该会话自己的记忆；之后每次改动都写回本地。
      React.useEffect(() => {
        const prefs = readRefinePrefs(sessionId)
        setDirection(normalizeDirection(prefs.direction))
        setModelPick(typeof prefs.model === 'string' ? prefs.model : '')
      }, [sessionId])

      React.useEffect(() => {
        saveRefinePrefs(sessionId, { direction })
      }, [sessionId, direction])

      React.useEffect(() => {
        saveRefinePrefs(sessionId, { model: modelPick })
      }, [sessionId, modelPick])

      // 记忆里的模型已经不在列表里（换 provider / 删了模型）：退回「跟随会话」。
      React.useEffect(() => {
        if (modelPick === '' || modelGroups.length === 0) return
        const known = new Set()
        for (const group of modelGroups) {
          for (const model of group.models ?? []) known.add(`${group.provider}::${model.id}`)
        }
        if (!known.has(modelPick)) setModelPick('')
      }, [modelGroups, modelPick])

      const runRef = React.useRef(0)
      const runIdRef = React.useRef('')
      // [FIX refine-stop] 停止要立刻复位界面：abort 之后 provider 不一定马上收尾，
      // 不能等 finally（否则按钮一直显示「停止」、像还在跑）。runRef 用来丢弃迟到的结果。
      const stopGenerate = () => {
        const controller = abortRef.current
        abortRef.current = null
        runRef.current += 1
        // [NEW refine-cancel] 先让宿主按 runId 掐断上游，再断本地请求。
        cancelRefine(sessionId, runIdRef.current)
        runIdRef.current = ''
        setBusy(false)
        flash('已停止')
        controller?.abort()
      }

      // [NEW refine-prompt] 打开「提示词」：立即现算一份这一轮会发出去的整份提示词，填进上框。
      // [NEW refine-prompt] 方向名：提示词按钮取数后闪一句「已切到「收紧」这一档」时用。
      const directionLabel = () => REFINE_DIRECTION_LABELS?.[direction] ?? `第 ${Number(direction) + 1} 档`

      const openPromptMode = () => {
        if (promptMode) {
          // 再按一次退出：上框恢复成草稿，按钮区也回到生成/替换/回写。
          setPromptMode(false)
          flash('已退出提示词编辑')
          return
        }
        setPromptMode(true)
        setPromptText('')
        flash('正在取提示词…')
        requestPrompts(sessionId)
          .then((data) => {
            const saved = data?.refinePrompts ?? {}
            promptsRef.current = {
              prompts: Array.isArray(saved.prompts) ? saved.prompts : [],
              defaults: Array.isArray(saved.defaults) ? saved.defaults : [],
            }
            const captured =
              typeof saved.prompts?.[direction] === 'string' && saved.prompts[direction].trim() !== ''
                ? saved.prompts[direction]
                : typeof saved.defaults?.[direction] === 'string'
                  ? saved.defaults[direction]
                  : ''
            setPromptText(captured)
            flash(`${directionLabel()}这一档的提示词，改完点「保存」`)
          })
          .catch((err) => flash(`取提示词失败：${String(err?.message ?? err)}`))
      }

      // [NEW refine-prompt] 保存：写会话级覆盖，之后这一档生成就用它。
      const savePrompt = () => {
        if (promptSaving) return
        setPromptSaving(true)
        saveRefinePrompt(sessionId, direction, promptText)
          .then((data) => {
            const saved = data?.refinePrompts ?? {}
            promptsRef.current = {
              prompts: Array.isArray(saved.prompts) ? saved.prompts : [],
              defaults: Array.isArray(saved.defaults) ? saved.defaults : [],
            }
            flash(promptText.trim() === '' ? '已清空：这一档回到内置默认' : '提示词已保存（这一档以后都用它）')
          })
          .catch((err) => flash(`保存失败：${String(err?.message ?? err)}`))
          .finally(() => setPromptSaving(false))
      }

      const generate = () => {
        if (busy) {
          stopGenerate()
          return
        }
        if (!promptMode && upper.trim() === '') {
          flash('上面还没有草稿')
          return
        }
        const controller = new AbortController()
        abortRef.current = controller
        const runId = runRef.current + 1
        runRef.current = runId
        const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        runIdRef.current = requestId
        setBusy(true)
        setUsage(null)
        setLower('')
        let received = ''
        // [NEW refine-think] 本地模型会先思考很久：只统计思考字数，不让它进正文。
        let thoughtChars = 0
        let thoughtAt = 0
        flash('已发送，等待第一个字…')
        // [NEW refine-wait] 慢模型诊断：20 秒还没吐字就明确说出来，别让人以为卡死。
        const waitTimer = setTimeout(() => {
          if (runRef.current !== runId || received !== '') return
          flash(
            thoughtChars > 0
              ? `已等待 20 秒：模型还在思考（已 ${thoughtChars} 字），思考完才会出正文`
              : '已等待 20 秒还没有第一个字：本地模型可能正在加载或思考',
          )
        }, 20000)
        const [pickProvider, pickModel] = modelPick === '' ? ['', ''] : modelPick.split('::')
        streamRefine(
          sessionId,
          {
            text: promptMode ? promptText : upper,
            promptMode,
            direction,
            useContext,
            injectNote: injectNote === '' ? null : Number(injectNote),
            provider: pickProvider,
            model: pickModel,
            runId: requestId,
          },
          controller.signal,
          (delta) => {
            if (runRef.current !== runId) return
            received += delta
            setLower(received)
            flash('生成中…')
          },
          (text) => {
            if (runRef.current !== runId) return
            thoughtChars += String(text ?? '').length
            const now = Date.now()
            // 节流：思考块很多，没必要每块都刷新状态行。
            if (now - thoughtAt < 250) return
            thoughtAt = now
            flash(`模型正在思考…（已 ${thoughtChars} 字）`)
          },
        )
          .then((data) => {
            if (runRef.current !== runId) return
            setLower(String(data.text ?? ''))
            setUsage(data.usage ?? null)
            flash('')
          })
          .catch((cause) => {
            if (runRef.current !== runId) return
            flash(cause?.name === 'AbortError' ? '已停止' : String(cause?.message ?? cause))
          })
          .finally(() => {
            clearTimeout(waitTimer)
            if (runRef.current !== runId) return
            setBusy(false)
            abortRef.current = null
            runIdRef.current = ''
          })
      }

      // [MOD refine-replace] 替换 = 用结果整段覆盖上方草稿（DSH 输入框不动），可撤销。
      const replaceUpper = () => {
        if (lower.trim() === '') {
          flash('下面还没有结果')
          return
        }
        setUndoDraft(upper)
        setUpper(lower)
        flash('已替换上方草稿 · 可以撤销')
      }

      const undoReplace = () => {
        if (undoDraft === null) return
        setUpper(undoDraft)
        setUndoDraft(null)
        flash('已撤销替换')
      }

      // [MOD refine-writeback] 回写 = 用结果整段覆盖 DSH 输入框（不是追加），原有内容会丢。
      const writeBack = () => {
        if (lower.trim() === '') {
          flash('下面还没有结果')
          return
        }
        if (readComposerDraft() === null) {
          flash('没找到输入框')
          return
        }
        // [MOD refine-writeback] 不再弹 window.confirm：覆盖是不可见的（窗口一关就没了），
        // 误覆盖可以用旁边的「撤销」拿回来，所以直接写 + flash 提示。
        if (replaceComposerDraft(lower)) flash('已回写到输入框')
        else flash('没找到输入框')
      }

      const textareaStyle = {
        width: '100%',
        boxSizing: 'border-box',
        resize: 'none',
        padding: '7px 9px',
        borderRadius: 8,
        border: `1px solid ${COLOR.border}`,
        background: 'transparent',
        color: COLOR.text,
        font: 'inherit',
        fontSize: 12,
        lineHeight: '17px',
        outline: 'none',
      }

      return h(
        'div',
        { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 7, padding: '8px 12px 10px' } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
          h(RefineToggle, {
            label: '提示词编辑',
            active: promptMode,
            onClick: openPromptMode,
          }),
          h(RefineToggle, { label: '注入上下文', active: useContext, onClick: () => setUseContext((value) => !value) }),
          h(
            'select',
            {
              value: injectNote,
              onChange: (event) => setInjectNote(event.target.value),
              title: noteOptions.length === 0 ? '当前分区还没有手记' : '把某条手记的正文作为参考注入（只给这一条）',
              'data-refine-note': injectNote,
              style: {
                maxWidth: 120,
                height: 24,
                padding: '0 4px',
                borderRadius: 8,
                border: `1px solid ${COLOR.border}`,
                background: 'transparent',
                color: COLOR.secondary,
                fontSize: 11,
                outline: 'none',
              },
            },
            h('option', { value: '' }, '不注入手记'),
            noteOptions.map((note) =>
              h(
                'option',
                { key: note.n, value: String(note.n) },
                `#${note.n} ${note.tag === 'critical' ? '★' : ''}${note.title}`,
              ),
            ),
          ),
          h(
            'select',
            {
              value: modelPick,
              onChange: (event) => setModelPick(event.target.value),
              title: '改写用哪个模型；「跟随会话」= 用这个会话最近一次请求的模型',
              'data-refine-model': modelPick,
              style: {
                marginLeft: 'auto',
                maxWidth: 128,
                height: 24,
                padding: '0 4px',
                borderRadius: 8,
                border: `1px solid ${COLOR.border}`,
                background: 'transparent',
                color: COLOR.secondary,
                fontSize: 11,
                outline: 'none',
              },
            },
            h('option', { value: '' }, '跟随会话'),
            modelGroups.map((group) =>
              h(
                'optgroup',
                { key: group.provider, label: group.name },
                group.models.map((model) =>
                  h('option', { key: `${group.provider}::${model.id}`, value: `${group.provider}::${model.id}` }, model.name),
                ),
              ),
            ),
          ),
        ),
        h(RefineStrength, { value: direction, onChange: setDirection }),
        h('textarea', {
          value: promptMode ? promptText : upper,
          onChange: (event) => (promptMode ? setPromptText(event.target.value) : setUpper(event.target.value)),
          placeholder: promptMode ? '这一档的提示词（点「保存」才会写进会话设置）' : '草稿（开窗时自动抓输入框；也可以直接在这里改）',
          'data-refine-upper': 'true',
          spellCheck: false,
          style: { ...textareaStyle, flex: '1 1 0', minHeight: 64 },
        }),
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 6 } },
          h(
            'div',
            {
              title: notice,
              style: {
                flex: 1,
                minWidth: 0,
                fontSize: 11,
                color: COLOR.caption,
                overflow: 'hidden',
                whiteSpace: 'nowrap',
                textOverflow: 'ellipsis',
              },
            },
            notice,
            usageText === ''
              ? null
              : h(
                  'span',
                  {
                    // [NEW refine-usage] 生成完成后在「生成」左边显示这次消耗的 token。
                    style: {
                      marginLeft: notice === '' ? 0 : 8,
                      color: COLOR.secondary,
                      fontVariantNumeric: 'tabular-nums',
                    },
                  },
                  usageText,
                ),
          ),
          promptMode
            ? // [NEW refine-prompt] 提示词模式：两框之间只留「保存」。
              h(
                ActionButton,
                {
                  onClick: savePrompt,
                  disabled: promptSaving,
                  'data-refine-save-prompt': promptSaving ? 'saving' : 'idle',
                  title: `保存为第 ${direction + 1} 档的提示词（会话级）`,
                },
                promptSaving ? '保存中…' : '保存',
              )
            : [
                h(
                  ActionButton,
                  { key: 'gen', onClick: generate, title: busy ? '停止生成' : '把上面的草稿发给模型改写' },
                  busy ? '停止' : '生成 ↓',
                ),
                // [MOD refine-undo] 撤销不单独占按钮：替换之后，同一个按钮变成「撤销」。
                undoDraft === null
                  ? h(ActionButton, { key: 'replace', onClick: replaceUpper, title: '用下面的结果整段覆盖上方草稿' }, '替换 ↑')
                  : h(ActionButton, { key: 'undo', onClick: undoReplace, title: '恢复替换前的上方草稿' }, '撤销'),
                h(
                  ActionButton,
                  { key: 'writeback', onClick: writeBack, title: '用下面的结果整段覆盖 DSH 输入框（原有内容不保留）' },
                  '回写',
                ),
              ],
        ),
        h('textarea', {
          value: lower,
          onChange: (event) => setLower(event.target.value),
          placeholder: '生成结果（可以手动改，再替换或回写）',
          'data-refine-lower': 'true',
          spellCheck: false,
          style: { ...textareaStyle, flex: '1 1 0', minHeight: 64 },
        }),
      )
    }

    function ToolWindow({ sessionId, anchor, onClose, onModeChange, lastButtonPointerDown }) {
      const [view, setView] = React.useState(readStoredView)
      const windowRef = React.useRef(null)
      // [NEW panel-mode] 标题栏本身是个开关：会话工具（四个页签）⇄ 全局设置。
      const [mode, setMode] = React.useState('session')
      const [settingsQuery, setSettingsQuery] = React.useState('')
      const [windowWidth, setWindowWidth] = React.useState(440)
      const [windowHeight, setWindowHeight] = React.useState(480)
      // 输入框里的草稿：失焦/回车才提交，避免每敲一个数字就重排窗口。
      const [sizeDraft, setSizeDraft] = React.useState({ width: '440', height: '480' })
      const [savingSize, setSavingSize] = React.useState(false)
      // [NEW window-offset] 窗口偏移（px），加到最终 left/bottom 上。
      const [windowOffsetX, setWindowOffsetX] = React.useState(0)
      const [windowOffsetY, setWindowOffsetY] = React.useState(0)
      const [offsetDraft, setOffsetDraft] = React.useState({ x: '0', y: '0' })
      // [NEW tool-profiles] 全局「工具配置方案」：名字 + 关掉的工具集合，存 state.json。
      const [profiles, setProfiles] = React.useState([])
      const [sessionProfile, setSessionProfile] = React.useState(null)
      const [profilesOpen, setProfilesOpen] = React.useState(false)
      const [profileDraft, setProfileDraft] = React.useState(null)
      const [selectedProfile, setSelectedProfile] = React.useState(null)
      const [profileRename, setProfileRename] = React.useState(null)
      const [profileRenameDraft, setProfileRenameDraft] = React.useState('')
      const [profileBusy, setProfileBusy] = React.useState(false)

      React.useEffect(() => {
        let cancelled = false
        requestState(sessionId)
          .then((next) => {
            if (cancelled || next?.ok !== true) return
            if (Number.isFinite(next.windowWidth)) {
              setWindowWidth(next.windowWidth)
              setSizeDraft((previous) => ({ ...previous, width: String(next.windowWidth) }))
            }
            if (Number.isFinite(next.windowHeight)) {
              setWindowHeight(next.windowHeight)
              setSizeDraft((previous) => ({ ...previous, height: String(next.windowHeight) }))
            }
            if (Array.isArray(next.toolProfiles)) setProfiles(next.toolProfiles)
            setSessionProfile(typeof next.sessionProfile === 'string' ? next.sessionProfile : null)
            // [NEW window-offset]
            if (Number.isFinite(next.windowOffsetX)) {
              setWindowOffsetX(next.windowOffsetX)
              setOffsetDraft((previous) => ({ ...previous, x: String(next.windowOffsetX) }))
            }
            if (Number.isFinite(next.windowOffsetY)) {
              setWindowOffsetY(next.windowOffsetY)
              setOffsetDraft((previous) => ({ ...previous, y: String(next.windowOffsetY) }))
            }
          })
          .catch(() => {})
        return () => {
          cancelled = true
        }
      }, [sessionId])

      const applyWindowSize = async (patch) => {
        setSavingSize(true)
        try {
          const next = await saveWindowSize(sessionId, patch)
          if (Number.isFinite(next.windowWidth)) {
            setWindowWidth(next.windowWidth)
            setSizeDraft((previous) => ({ ...previous, width: String(next.windowWidth) }))
          }
          if (Number.isFinite(next.windowHeight)) {
            setWindowHeight(next.windowHeight)
            setSizeDraft((previous) => ({ ...previous, height: String(next.windowHeight) }))
          }
          // [NEW window-offset] 恢复默认时同一次请求也会带回偏移，一起吸收。
          if (Number.isFinite(next.windowOffsetX)) {
            setWindowOffsetX(next.windowOffsetX)
            setOffsetDraft((previous) => ({ ...previous, x: String(next.windowOffsetX) }))
          }
          if (Number.isFinite(next.windowOffsetY)) {
            setWindowOffsetY(next.windowOffsetY)
            setOffsetDraft((previous) => ({ ...previous, y: String(next.windowOffsetY) }))
          }
        } catch {
          // 写失败就退回真实值，不装作成功。
          setSizeDraft({ width: String(windowWidth), height: String(windowHeight) })
        } finally {
          setSavingSize(false)
        }
      }

      const commitSize = (field) => {
        const raw = String(sizeDraft[field] ?? '').trim()
        const number = Number(raw)
        const actual = field === 'width' ? windowWidth : windowHeight
        if (raw === '' || !Number.isFinite(number)) {
          setSizeDraft((previous) => ({ ...previous, [field]: String(actual) }))
          return
        }
        applyWindowSize(field === 'width' ? { windowWidth: number } : { windowHeight: number })
      }

      // [NEW window-offset] 和尺寸同一套路：失焦/回车提交，空值回退到真实值。
      const applyWindowOffset = async (patch) => {
        setSavingSize(true)
        try {
          const next = await saveWindowSize(sessionId, patch)
          if (Number.isFinite(next.windowOffsetX)) {
            setWindowOffsetX(next.windowOffsetX)
            setOffsetDraft((previous) => ({ ...previous, x: String(next.windowOffsetX) }))
          }
          if (Number.isFinite(next.windowOffsetY)) {
            setWindowOffsetY(next.windowOffsetY)
            setOffsetDraft((previous) => ({ ...previous, y: String(next.windowOffsetY) }))
          }
        } catch {
          setOffsetDraft({ x: String(windowOffsetX), y: String(windowOffsetY) })
        } finally {
          setSavingSize(false)
        }
      }

      const commitOffset = (field) => {
        const raw = String(offsetDraft[field] ?? '').trim()
        const number = Number(raw)
        const actual = field === 'x' ? windowOffsetX : windowOffsetY
        if (raw === '' || !Number.isFinite(number)) {
          setOffsetDraft((previous) => ({ ...previous, [field]: String(actual) }))
          return
        }
        applyWindowOffset(field === 'x' ? { windowOffsetX: number } : { windowOffsetY: number })
      }

      // [NEW tool-profiles] 用当前会话的开关覆盖/新建一个方案，或把方案套到当前会话。
      const refreshProfiles = (next) => {
        if (Array.isArray(next?.toolProfiles)) setProfiles(next.toolProfiles)
        setSessionProfile(typeof next?.sessionProfile === 'string' ? next.sessionProfile : null)
      }

      const captureProfile = async (name) => {
        const clean = String(name ?? '').trim()
        if (clean === '') return
        setProfileBusy(true)
        try {
          const next = await captureToolProfile(sessionId, clean)
          refreshProfiles(next)
          setSelectedProfile(clean)
          setProfileDraft(null)
          setProfilesOpen(true)
        } catch {
          /* 保持输入，改个名字再试 */
        } finally {
          setProfileBusy(false)
        }
      }

      const applyProfile = async (name) => {
        if (typeof name !== 'string' || name === '') return
        setProfileBusy(true)
        try {
          refreshProfiles(await applyToolProfile(sessionId, name))
        } catch {
          /* 失败保持原状 */
        } finally {
          setProfileBusy(false)
        }
      }

      const deleteProfile = async (name) => {
        if (typeof name !== 'string' || name === '') return
        setProfileBusy(true)
        try {
          refreshProfiles(await removeToolProfile(sessionId, name))
          if (selectedProfile === name) setSelectedProfile(null)
        } catch {
          /* 失败保持原状 */
        } finally {
          setProfileBusy(false)
        }
      }

      const commitProfileName = async () => {
        const from = profileRename
        if (from === null) return
        const to = String(profileRenameDraft ?? '').trim()
        setProfileRename(null)
        if (to === '' || to === from) return
        setProfileBusy(true)
        try {
          refreshProfiles(await renameToolProfile(sessionId, from, to))
          if (selectedProfile === from) setSelectedProfile(to)
        } catch {
          /* 重复名或不存在：保持原名 */
        } finally {
          setProfileBusy(false)
        }
      }

      // [NEW view-memory] 每次切页顺手写回 localStorage，下次打开（或刷新页面）直接落回去。
      const selectView = React.useCallback((next) => {
        setView(next)
        writeStoredView(next)
      }, [])

      React.useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            // [FIX esc-inline] 行内输入框自己处理 Esc（取消编辑），别把整个面板关掉。
            const inlineEditing = event.target?.closest?.('[data-inline-edit]')
            if (inlineEditing !== null && inlineEditing !== undefined) return
            event.stopPropagation()
            onClose()
          }
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [onClose])

      // [FIX toggle-btn] 「点外面关闭」。落点判定必须在事件捕获阶段读 event.target：
      // 窗口是在按钮的 onClick 里被卸载的，等冒泡到 document 时 target 可能已经从
      // DOM 上摘掉（instanceof / contains 全部失效），于是「再点一次按钮」会被判成
      // 「点在外面」——先关、再被按钮 onClick 打开，表现成窗口闪一下又弹回来。
      // 现在：如果按钮刚被 pointerdown 过（500ms 内），这一次不关，让按钮自己 toggle。
      React.useEffect(() => {
        const isButtonHit = () => Date.now() - (lastButtonPointerDown?.current ?? 0) < 500
        const onPointerDown = (event) => {
          const node = windowRef.current
          if (node === null) return
          if (node.contains(event.target)) return
          if (isButtonHit()) return
          onClose()
        }
        const onClick = (event) => {
          const node = windowRef.current
          if (node === null) return
          if (node.contains(event.target)) return
          if (isButtonHit()) return
          onClose()
        }
        document.addEventListener('mousedown', onPointerDown, true)
        document.addEventListener('touchstart', onPointerDown, true)
        document.addEventListener('click', onClick, true)
        return () => {
          document.removeEventListener('mousedown', onPointerDown, true)
          document.removeEventListener('touchstart', onPointerDown, true)
          document.removeEventListener('click', onClick, true)
        }
      }, [onClose, lastButtonPointerDown])

      // [NEW global-settings] 宽度来自 state.json（全局设置），默认 440。
      const width = windowWidth
      const left = anchor === null ? 12 : Math.max(12, Math.min(anchor.left, window.innerWidth - width - 12))
      const bottom = anchor === null ? 96 : Math.max(12, window.innerHeight - anchor.top + 10)
      // [FIX fixed-h] 高度写死，不再用 maxHeight：内容少的页会把窗口缩矮，切页时整块上下蹦。
      // 内容是 flex:1 + overflow:auto，装不下就在内部滚。
      const height = windowHeight
      // [FIX window-offset] 左右也要夹。
      const maxLeft = Math.max(0, window.innerWidth - width - 12)
      const offsetLeft = Math.min(Math.max(0, left + windowOffsetX), maxLeft)
      // [NEW window-offset] 上下：下限 12，上限让窗口顶部别越过视口顶。
      const maxBottom = Math.max(12, window.innerHeight - height - 12)
      const offsetBottom = Math.min(Math.max(12, bottom + windowOffsetY), maxBottom)

      const tabs = h(
        'div',
        {
          role: 'tablist',
          style: { display: 'flex', alignItems: 'center', gap: 2, padding: '0 10px', borderBottom: `1px solid ${COLOR.border}` },
        },
        ...VIEWS.map((item) =>
          h(
            'button',
            {
              key: item.id,
              type: 'button',
              role: 'tab',
              'data-view': item.id,
              'aria-selected': view === item.id,
              onClick: () => selectView(item.id),
              style: minimalButtonStyle({
                height: 30,
                padding: '0 10px',
                borderRadius: 0,
                fontSize: 12,
                fontWeight: view === item.id ? 600 : 400,
                color: view === item.id ? COLOR.text : COLOR.caption,
                background: 'transparent',
                borderBottom: `2px solid ${view === item.id ? COLOR.accent : 'transparent'}`,
                marginBottom: -1,
              }),
            },
            item.label,
          ),
        ),
      )

      let body
      if (view === 'tools') body = h(ToolPanel, { sessionId, onModeChange })
      else if (view === 'system') body = h(PromptPanel, { sessionId })
      else if (view === 'refine') body = h(RefinePanel, { sessionId })
      // [NEW notes-ui] 摘要手记：主页（分区卡片）/ 详情（左分区 + 右笔记）两态。
      else body = h(NotesPanel, { sessionId })

      // [NEW global-settings] 全局设置页：顶部搜索框 + 设置项列表。目前只有「窗口宽度」。
      const settingsBody = (() => {
        const needle = settingsQuery.trim().toLowerCase()
        const items = [
          {
            id: 'windowSize',
            title: '窗口尺寸',
            hint: '宽 320–1500，高 240–1000',
            keywords: '窗口 宽 高 尺寸 大小 window width height size',
          },
          // [NEW window-offset] 直接跟在窗口尺寸后面。
          {
            id: 'windowOffset',
            title: '窗口偏移',
            hint: '相对默认位置偏移（px，±2000）：左右 / 上下',
            keywords: '窗口 偏移 位置 移动 offset position left right top bottom x y',
          },
        ]

        // [NEW window-offset] 偏移输入框：和尺寸框同款，只是允许负数。
        const offsetInput = (field, label) =>
          h('input', {
            type: 'number',
            inputMode: 'numeric',
            min: -2000,
            max: 2000,
            'aria-label': label,
            'data-inline-edit': 'true',
            'data-offset-input': field,
            value: offsetDraft[field],
            disabled: savingSize,
            onChange: (event) => setOffsetDraft((previous) => ({ ...previous, [field]: event.target.value })),
            onBlur: () => commitOffset(field),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                event.currentTarget.blur()
              }
            },
            style: {
              width: 64,
              height: 26,
              padding: '0 6px',
              borderRadius: 6,
              border: `1px solid ${COLOR.border}`,
              background: 'transparent',
              color: COLOR.text,
              fontSize: 12,
              outline: 'none',
              textAlign: 'center',
            },
          })

        const sizeInput = (field, label) =>
          h('input', {
            type: 'number',
            inputMode: 'numeric',
            min: field === 'width' ? 320 : 240,
            max: field === 'width' ? 1500 : 1000,
            'aria-label': label,
            'data-inline-edit': 'true',
            'data-size-input': field,
            value: sizeDraft[field],
            disabled: savingSize,
            onChange: (event) => setSizeDraft((previous) => ({ ...previous, [field]: event.target.value })),
            onBlur: () => commitSize(field),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                event.currentTarget.blur()
              }
            },
            style: {
              width: 64,
              height: 26,
              padding: '0 6px',
              borderRadius: 6,
              border: `1px solid ${COLOR.border}`,
              background: 'transparent',
              color: COLOR.text,
              fontSize: 12,
              outline: 'none',
              textAlign: 'center',
            },
          })
        const visible = items.filter(
          (item) => needle === '' || `${item.title} ${item.hint} ${item.keywords}`.toLowerCase().includes(needle),
        )

        // [NEW tool-profiles] 「工具配置方案」：展开后是方案列表 + 新增；右侧两个按钮作用于选中项。
        const profileMatches = needle === '' || '工具配置方案 方案 工具 配置 开关 profile tool'.includes(needle)
        const profileRow = (item) =>
          h(
            'div',
            {
              key: `profile-${item.name}`,
              'data-profile': item.name,
              onClick: () => setSelectedProfile(item.name),
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 6px 5px 24px',
                borderRadius: 6,
                cursor: 'pointer',
                background: selectedProfile === item.name ? COLOR.hover : 'transparent',
              },
            },
            // [MOD tool-profiles] 点名字就地改名（同笔记列表改标题）；其余区域点击只选中。
            profileRename === item.name
              ? h('input', {
                  autoFocus: true,
                  'data-inline-edit': 'true',
                  'data-profile-rename': item.name,
                  value: profileRenameDraft,
                  onChange: (event) => setProfileRenameDraft(event.target.value),
                  onClick: (event) => event.stopPropagation(),
                  onBlur: commitProfileName,
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      event.currentTarget.blur()
                    } else if (event.key === 'Escape') {
                      event.stopPropagation()
                      setProfileRename(null)
                    }
                  },
                  style: {
                    flex: 1,
                    minWidth: 0,
                    height: 22,
                    padding: '0 6px',
                    borderRadius: 6,
                    border: `1px solid ${COLOR.border}`,
                    background: 'transparent',
                    color: COLOR.text,
                    fontSize: 12,
                    outline: 'none',
                  },
                })
              : h(
                  'span',
                  { style: { flex: 1, minWidth: 0, display: 'flex' } },
                  // [MOD tool-profiles] 名字用行内块：命中区就是文字本身，不是整条弹性宽度。
                  h(
                    'span',
                    {
                      title: '点击改名',
                      onClick: (event) => {
                        event.stopPropagation()
                        setSelectedProfile(item.name)
                        setProfileRename(item.name)
                        setProfileRenameDraft(item.name)
                      },
                      style: {
                        display: 'inline-block',
                        maxWidth: '100%',
                        color: COLOR.text,
                        fontSize: 12,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        verticalAlign: 'top',
                        cursor: 'text',
                      },
                    },
                    item.name,
                  ),
                ),
            h(
              'span',
              { style: { color: COLOR.caption, fontSize: 11, fontVariantNumeric: 'tabular-nums' } },
              `${item.count} 关`,
            ),
          )

        const profilesSection = h(
          'div',
          { key: 'toolProfiles', 'data-setting': 'toolProfiles' },
          h(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '8px 0',
                borderBottom: `1px solid ${COLOR.border}`,
              },
            },
            h(
              'button',
              {
                type: 'button',
                title: profilesOpen ? '收起方案列表' : '展开方案列表',
                onClick: () => setProfilesOpen((value) => !value),
                style: minimalButtonStyle({ width: 18, height: 18, padding: 0, justifyContent: 'center' }),
              },
              profilesOpen ? '▾' : '▸',
            ),
            h(
              'button',
              {
                type: 'button',
                'data-profiles-toggle': 'true',
                onClick: () => setProfilesOpen((value) => !value),
                style: minimalButtonStyle({ color: COLOR.secondary, fontSize: 12, fontWeight: 600, padding: '0 2px' }),
              },
              '工具配置方案',
            ),
            h('span', { style: { color: COLOR.caption, fontSize: 11 } }, `${profiles.length} 个`),
            h('span', { style: { flex: 1 } }),
            h(
              ActionButton,
              {
                onClick: () => {
                  if (selectedProfile !== null) deleteProfile(selectedProfile)
                },
                disabled: profileBusy || selectedProfile === null,
                title: selectedProfile === null ? '先选中一个方案' : `删除「${selectedProfile}」（不影响任何会话当前的开关）`,
              },
              '删除',
            ),
            h(
              ActionButton,
              {
                onClick: () => {
                  if (selectedProfile !== null) captureProfile(selectedProfile)
                },
                disabled: profileBusy || selectedProfile === null,
                title:
                  selectedProfile === null
                    ? '先在下面选中一个方案（或用「新增方案」起个名）'
                    : `用当前会话的开关覆盖「${selectedProfile}」`,
              },
              '捕获当前',
            ),
            h(
              ActionButton,
              {
                onClick: () => applyProfile(selectedProfile),
                disabled: profileBusy || selectedProfile === null,
                title: selectedProfile === null ? '先在下面选中一个方案' : `把「${selectedProfile}」套到当前会话`,
              },
              '设为当前',
            ),
          ),
          profilesOpen
            ? h(
                'div',
                { style: { padding: '2px 0 6px' } },
                profiles.length === 0
                  ? h(
                      'div',
                      { style: { color: COLOR.caption, fontSize: 11, padding: '6px 0 6px 24px' } },
                      '还没有方案：点下面的「+ 新增方案」，或先选中一个再「捕获当前」',
                    )
                  : profiles.map(profileRow),
                profileDraft === null
                  ? h(
                      'button',
                      {
                        type: 'button',
                        'data-profile-new': 'true',
                        onClick: () => setProfileDraft(''),
                        style: minimalButtonStyle({
                          width: '100%',
                          justifyContent: 'flex-start',
                          padding: '6px 6px 6px 24px',
                          color: COLOR.secondary,
                          fontSize: 12,
                        }),
                      },
                      '+ 新增方案',
                    )
                  : h(
                      'div',
                      { style: { display: 'flex', alignItems: 'center', gap: 6, padding: '4px 6px 4px 24px' } },
                      h('input', {
                        autoFocus: true,
                        value: profileDraft,
                        placeholder: '方案名',
                        'data-inline-edit': 'true',
                        'data-profile-draft': 'true',
                        onChange: (event) => setProfileDraft(event.target.value),
                        onKeyDown: (event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            captureProfile(profileDraft)
                          } else if (event.key === 'Escape') {
                            event.stopPropagation()
                            setProfileDraft(null)
                          }
                        },
                        style: {
                          flex: 1,
                          minWidth: 0,
                          height: 26,
                          padding: '0 8px',
                          borderRadius: 8,
                          border: `1px solid ${COLOR.border}`,
                          background: 'transparent',
                          color: COLOR.text,
                          fontSize: 12,
                          outline: 'none',
                        },
                      }),
                      h(
                        ActionButton,
                        {
                          onClick: () => captureProfile(profileDraft),
                          disabled: profileBusy || profileDraft.trim() === '',
                          title: '用当前会话的开关把这个名字保存成方案',
                        },
                        '保存',
                      ),
                    ),
              )
            : null,
        )

        const blocks = visible.map((item) =>
          h(
            'div',
            {
              key: item.id,
              'data-setting': item.id,
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 0',
                borderBottom: `1px solid ${COLOR.border}`,
              },
            },
            h(
              'div',
              { style: { flex: 1, display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 } },
              h('span', { style: { color: COLOR.text, fontSize: 12 } }, item.title),
              h('span', { style: { color: COLOR.caption, fontSize: 11 } }, item.hint),
            ),
            // [NEW window-offset] 偏移项同一行排版，右侧换成「左右 / 上下」。
            item.id === 'windowOffset'
              ? [
                  offsetInput('x', '水平偏移'),
                  h('span', { style: { color: COLOR.caption, fontSize: 11 } }, '/'),
                  offsetInput('y', '垂直偏移'),
                ]
              : [
                  sizeInput('width', '窗口宽度'),
                  h('span', { style: { color: COLOR.caption, fontSize: 11 } }, '×'),
                  sizeInput('height', '窗口高度'),
                ],
          ),
        )
        if (profileMatches) blocks.push(profilesSection)
        return h(
          'div',
          { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } },
          h(
            'div',
            { style: { display: 'flex', gap: 6, padding: '10px 12px 8px' } },
            h('input', {
              type: 'search',
              value: settingsQuery,
              onChange: (event) => setSettingsQuery(event.target.value),
              placeholder: '搜索全局设置…',
              'data-settings-query': 'true',
              style: {
                flex: '1 1 130px',
                minWidth: 120,
                height: 26,
                padding: '0 8px',
                borderRadius: 8,
                border: `1px solid ${COLOR.border}`,
                background: 'transparent',
                color: COLOR.text,
                fontSize: 12,
                outline: 'none',
              },
            }),
            // [NEW global-settings] 无框按钮：把全局设置恢复成默认值（窗口 440×480、偏移 0/0）。
            h(
              ActionButton,
              {
                onClick: () => applyWindowSize({ windowWidth: 440, windowHeight: 480, windowOffsetX: 0, windowOffsetY: 0 }),
                disabled: savingSize,
                title: '恢复默认设置（窗口 440 × 480，偏移 0 / 0）',
              },
              '恢复默认设置',
            ),
          ),
          h(
            'div',
            { style: { flex: 1, minHeight: 0, overflow: 'auto', padding: '0 12px 10px' } },
            blocks.length === 0
              ? h(
                  'div',
                  { style: { color: COLOR.caption, fontSize: 12, padding: '18px 0', textAlign: 'center' } },
                  '没有匹配的设置',
                )
              : blocks,
          ),
        )
      })()

      return createPortal(
        h(
          'div',
          {
            ref: windowRef,
            role: 'dialog',
            'aria-label': '工具',
            style: {
              position: 'fixed',
              left: offsetLeft,
              bottom: offsetBottom,
              width,
              height,
              maxWidth: `calc(100vw - 24px)`,
              maxHeight: `calc(100vh - 24px)`,
              display: 'flex',
              flexDirection: 'column',
              zIndex: 2147483001,
              background: COLOR.panel,
              color: COLOR.text,
              border: `1px solid ${COLOR.border}`,
              borderRadius: COLOR.radius,
              boxShadow: 'var(--dsw-elevation-soft, 0 12px 32px rgba(0,0,0,.35))',
              overflow: 'hidden',
              font: 'inherit',
            },
          },
          // 窗口级标题栏：左边是名字，右边是关闭。子页不再各自画关闭按钮。
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 10px 8px 14px' } },
            h(
              'button',
              {
                type: 'button',
                'data-panel-mode': mode,
                title: mode === 'session' ? '打开全局设置' : '回到会话工具',
                onClick: () => setMode((current) => (current === 'session' ? 'settings' : 'session')),
                style: minimalButtonStyle({ color: COLOR.text, fontSize: 13, fontWeight: 600, height: 22, padding: '0 4px', borderRadius: 6 }),
              },
              mode === 'session' ? '会话工具⚙' : '全局设置⚙',
            ),
            h('span', { style: { flex: 1 } }),
            h(
              'button',
              {
                type: 'button',
                onClick: onClose,
                title: '关闭 (Esc)',
                style: minimalButtonStyle({ color: COLOR.caption, fontSize: 16, height: 20, padding: '0 6px' }),
              },
              '×',
            ),
          ),
          mode === 'settings' ? null : tabs,
          // 子页要能自己撑满剩余高度（「工具定义」栏内部还有一层滚动区）。
          h(
            'div',
            { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' } },
            mode === 'settings' ? settingsBody : body,
          ),
        ),
        document.body,
      )
    }

    // ---------------------------------------------------------------------
    // 输入框下方的按钮
    // ---------------------------------------------------------------------

    function ToolSwitchButton(props) {
      const sessionId = typeof props?.sessionId === 'string' ? props.sessionId : undefined
      const [open, setOpen] = React.useState(false)
      const [hover, setHover] = React.useState(false)
      const [summary, setSummary] = React.useState(null)
      const anchorRef = React.useRef(null)
      const [anchor, setAnchor] = React.useState(null)
      // [FIX toggle-btn] 记录按钮最近一次 pointerdown 的时刻，给 ToolWindow 的
      // 「点外面关闭」判定用（与模型选择器同款：按下时若落在 trigger 上就不关）。
      const lastButtonPointerDown = React.useRef(0)

      const refreshSummary = React.useCallback(() => {
        if (sessionId === undefined) return
        requestState(sessionId)
          .then((next) => setSummary(next?.ok ? { mode: next.mode, counts: next.counts } : null))
          .catch(() => setSummary(null))
      }, [sessionId])

      React.useEffect(() => {
        refreshSummary()
      }, [refreshSummary])

      const openPanel = React.useCallback(() => {
        const rect = anchorRef.current?.getBoundingClientRect()
        setAnchor(rect === undefined ? null : { left: rect.left, top: rect.top })
        setOpen(true)
        refreshSummary()
      }, [refreshSummary])

      if (sessionId === undefined) return null

      const custom = summary?.mode === 'custom'
      const offCount = custom ? summary?.counts?.disabled ?? 0 : 0
      const label = '工具'

      const button = h(
        'button',
        {
          ref: anchorRef,
          type: 'button',
          onPointerDownCapture: () => {
            lastButtonPointerDown.current = Date.now()
          },
          onClick: () => (open ? setOpen(false) : openPanel()),
          onMouseEnter: () => setHover(true),
          onMouseLeave: () => setHover(false),
          title: custom
            ? `本会话已关闭 ${offCount} 个工具（点开调整）`
            : '选择本会话里模型可用的工具',
          'aria-label': custom ? `工具开关：已关闭 ${offCount} 个` : '工具开关',
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          style: minimalButtonStyle({
            // [MOD ui-slot] 尺寸与形态逐项对齐模型选择器 trigger
            // （dsh-client-ui-model-selection 的 `._9r0rkG_trigger`）：
            //   height 28 / radius var(--dsw-radius-sm) / gap 4 / padding 0 4px 0 8px /
            //   fontSize 13 / fontWeight 400 / lineHeight 20px / border none
            //   常态 background 透明，:hover 用 var(--dsw-alias-interactive-bg-hover)
            // 这样两个按钮在同一行里视觉重量一致。
            height: 28,
            gap: 4,
            padding: '0 4px 0 8px',
            borderRadius: COLOR.radiusSm,
            fontWeight: 400,
            fontSize: 13,
            lineHeight: '20px',
            // [MOD ui-slot] 有关闭的工具时也不再染蓝：与模型选择器同款次级文字色常量。
            color: COLOR.secondary,
            // [MOD ui-slot] 跟模型选择器完全一致：不区分 custom，常态一律透明，
            // 只有 hover / 打开时才有底色。关过工具的状态用右侧的计数徽标表达，
            // 不再靠常驻淡底 —— 同一行的两个按钮看起来必须是同一套视觉语言。
            background: hover || open ? COLOR.hover : 'transparent',
            border: 'none',
            outline: 'none',
            // [MOD ui-slot] 去掉点击后的蓝色 focus 光环。此前用 open 条件画了个
            // box-shadow 模拟框架的 focus-visible，但点一下就常驻蓝框，碍眼。
            // 键盘可达性靠 title / aria-label 保底，视觉上不再画圈。
            boxShadow: 'none',
          }),
        },
        h(SlidersIcon, { size: 14 }),
        h('span', null, label),
        // [MOD ui-slot] 去掉按钮上的数字徽标：用户要求"有工具处于不可用的时候不需要让文字变蓝/在工具后面显示数字"。
        // offCount 仍用在 title / aria-label 上，悬停或读屏时仍能知道关了几个。
      )

      return h(
        React.Fragment,
        null,
        button,
        open
          ? h(ToolWindow, {
            sessionId,
            anchor,
            lastButtonPointerDown,
            onClose: () => {
              setOpen(false)
              refreshSummary()
            },
            onModeChange: (mode, counts) => setSummary({ mode, counts }),
          })
          : null,
      )
    }

    /** hover 时把说明文字提亮一点，面板标题固定用强调色。 */

    // ---------------------------------------------------------------------
    // 插件主体
    // ---------------------------------------------------------------------

    /** 需要的客户端服务：只有 slot 注册表。 */
    const inject = ['slots']

    // [MOD ui-slot] 从 `conversation.composer.dock`（输入框下方那一行，和 9% 上下文
    // 用量并排）挪到 `conversation.input.right`。后者由 dsh-client-ui-conversation
    // 的 registerComposerBar 声明为 kind:list，渲染在 `conversation.input.model`
    // （模型选择器）之前的 standardControls 里 —— 也就是「DeepSeek-V4.1-Flash」左边。
    const SLOT_NAME = 'conversation.input.right'

    function apply(ctx) {
      // 槽位声明可能晚于本插件加载，ctx.slots.inject 会等到声明就绪再注册。
      ctx.slots.inject(SLOT_NAME, () =>
        ctx.slots.register(
          {
            name: SLOT_NAME,
            id: 'gadget',
            order: 40,
            inject: (sessionId) => ({ sessionId }),
          },
          ToolSwitchButton,
        ),
      )
    }

    exports.apply = apply
    exports.inject = inject
    // 仅离线测试用（Host 侧 bundle loader 只用 apply / inject）：
    exports.__internals = { renderToolTree, filterGroups, ToolPanel, ToolWindow, ToolSwitchButton }
    return module.exports
  },
})
