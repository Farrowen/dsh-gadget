# dsh-gadget

给 DeepSeek Harness 用的一套会话级小工具：点开输入框右下角的「工具」按钮，在**指令透视 / 工具启用 / 摘要手记 / 草稿整备**四个页签里干活。

窗口标题栏左边那行字本身是个开关：点「会话工具⚙」切到「全局设置⚙」，再点切回来。全局设置页顶部是搜索框（「恢复默认设置」在它右边，点了把宽高恢复成 440 × 480），下面列全局项：

- **窗口尺寸**：宽 320–1500、高 240–1000 两个输入框，失焦或回车生效（超出范围由 Host 夹取），写进 `state.json` 的 `settings.windowWidth` / `settings.windowHeight`。
- **窗口偏移**：两个输入框（左右 / 上下，±2000），默认 0；只在原有定位结果上做加减，不改变锚定与边距夹取逻辑。写进 `state.json` 的 `settings.windowOffsetX` / `settings.windowOffsetY`。「恢复默认设置」也会把偏移归零。
- **工具配置方案**（默认收起）：一套「关掉哪些工具」的命名集合，全局保存。展开后列出已有方案（`N 关` 是这个方案关掉了几个工具）+「+ 新增方案」。点名字就地改名（回车/失焦保存，Esc 放弃），点这一行其他地方只选中；右侧按钮作用于选中项：「删除」删掉这个方案（不动任何会话当前的开关），「捕获当前」用当前会话的开关覆盖它，「设为当前」把它套到当前会话。方案存 `state.json` 的 `settings.toolProfiles`，会话最近套用的方案名存 `profileBySession`（都在 `state.json`，没进手记的 `meta.json`——那是摘要手记的目录元数据，混在一起会让两边互相牵连；改名/删除会同步这两个字段）。

- **工具启用**（原有功能，从 `dsh-tool-switch` 继承）：按分组勾选这个会话里模型**可以**用哪些工具。
  关掉的工具会从系统提示词的工具清单里消失，模型也调不到（调用得到 `UNKNOWN_TOOL`），改完下一条消息生效。
- **指令透视 / 摘要手记 / 草稿整备**（本版本新增）：看本次对话真正发出去的提示词、给模型和用户共用一本
  会话手记、在生成前把草稿静默整备一遍。三者都只作用于当前会话，不写会话日志（手记除外，它本来就是要给模型读的）。

各部分怎么用见下面「功能」；哪些是原有、哪些是新增，见文末「版本沿革」。

## 功能

- **按钮**：输入框右下角、模型选择器左边（`conversation.input.right` slot，与模型选择器同款：
  平时只有文字，悬停/展开才出现底色，无边框）。
- **默认全收起**：打开面板、切换会话都回到「只列分类头」，点 `▸` 展开；工具栏 `展开/收起` 一次铺开或收拢，
  搜索时命中项自动展开。
- **一键整组**：每个分类右侧 `全关/全开`，一次关掉/恢复整组（`· 会话固定` 的自动跳过，已是目标状态的按钮置灰）。
- **分组**：内置能力按 会话与计划 / 终端与执行 / 文件与检索 / 网络检索 / 子代理与编排 / 文档与演示 /
  图像与音视频 / MCP 资源 / 社交与发布 / 工具链与维护 / gadget 分类；MCP 工具按服务器（`mcp__<server>__*`）单独成组；
  认不出来的按名字前缀兜底。`gadget_*`（本插件自己的工具）单列一组。
  注意：DSH 的 tools 注册表只按名字存全局层、注册项只有 `{ definition, when }`，**拿不到「注册者插件」**，
  所以目前做不到「按插件自动分组」，只能按名字规则硬编码。
- **按会话记忆**：选择存在 `state.json`（按 sessionId 记「关掉了哪些」），重启后仍生效；对话中途随时改。
- **指令透视 tab**：四组折叠栏「系统段落」「动态上下文」「注入消息」「工具声明」，点栏展开条目，
  再点条目可在下面展开它的正文（**只读**，不做编辑）；每条显示名字、顺序/来源和字数。
  前三组的段落正文存的是最近一次装配的快照——系统提示词每步现拼、会话日志里不留 system，
  所以只能记装配结果，也不在打开时重新现算（现算要活着的 agent，还依赖当步的 `toolSet`，
  事后拿到的不是实际发出去的那份）。「注入消息」是另一条路：AGENTS.md 的
  `<system-reminder>`、时间上下文、自定义提示词都以 user 消息留在会话日志里，
  打开页面时用 `session.deriveMessages()` 现拉一次、只留名字和正文，同一类只显示最新一条。
  工具声明是 provider 单独随请求发的，不走 system 文本，快照从这一步的 `toolSet` 里取
  （名字 + 描述 + 参数 schema 原文）。
  数据来自 Host 挂 `system-prompt/assemble` 的记录，所以本会话在插件加载后至少要跑过一次模型请求；
  没记录时会提示先发一条消息。搜索框按名字过滤。
- **捕获开关**：系统指令页工具栏「收起」和「刷新」之间（有竖线分隔）的「禁用 / 启用」控制是否
  **继续记录**：关掉后宿主的 `capturePrompt()` 入口直接返回，不记快照、不推进变动基线；装配和发给
  模型的请求完全不受影响，页面保留最后一次记录但不再更新，重新点「启用」即恢复。
- **变动标记**：每次装配后和上一轮比字数（不比较内容）。字数变了的显示成 `23→172字`（涨绿、跌红），
  上一轮没有的条目显示 `new`；第一次装配没有可比对象，不标。**这一轮没出现的条目不会直接从列表里消失**，
  而是留在原位、整行灰掉；只有**刚变灰的那一轮**才打 `outdate` 字样，之后只保留更淡的灰度，不重复提醒。
  它保留上一轮的字数和正文，悬停能看到，字数照样显示、**不计入栏级字数**。`outdate` 只是标记，不随轮数清理；
  之前标了 `outdate` 的条目这一轮又出现，按 `new` 处理。栏头在有变灰条目时显示「这一轮出现数/总数」
  （如 `3/8`），全部都在就是 `8 项`。早就灰掉的条目不重复计入「上一轮合计」，
  所以栏头的 `1000→0` 只在它刚消失的那一轮出现，之后显示当前的 `0 字`。
  栏头也显示整栏的合计变化（新增条目按 0 字算，所以出现新条目时栏头是增长）；栏里有上一轮没有的
  条目时，栏头先标 `new N`；悬停能看到「上一轮 N 字，这一轮 M 字（±差）」，精确差值不占行内位置。
  早就灰掉的条目不重复计入「上一轮合计」：`1000→0` 只在它刚消失的那一轮出现，下一轮起栏头按当前
  实际字数为准，不会一直停在 `1000→0`。
  「注入消息」这一组拿的是**本轮第一步开始前**的历史，所以本轮新插/改写的注入（比如自定义提示词
  从 55 字改成 40 字后的下一次注入）会显示成 `55→40字`；下一轮开始后基线前移，标记自然消失。
  注入消息的 `outdate` 语义是「**本轮没有重新注入**」：最新一条同类消息的 id 还在本轮基线里，就灰掉
  标 `outdate`（它仍然留在会话历史里，模型看得到；灰只是表示本轮没再发一份）；之后哪一轮重新注入，
  又按 `new` 处理。比如把自定义提示词清空后，历史里那条 `gadget-custom-prompt` 就会一直是 outdate。
- **自定义提示词**：系统指令页顶部的输入框，每个会话一条。点「保存」只保存文本；旁边的「启用」
  和 1–10 的数字框（每几轮发一次）改了就立即保存。启用后，在每轮**第一步**把文本包成
  `<system-reminder>…</system-reminder>` 作为 user 消息插进历史（和 AGENTS.md 同级，不是 system 段），
  之后所有轮次都能看到这条历史；每 N 轮补插一次，压缩后也不会丢。内容/开关/频率一改就从下一轮重新计时。
  存储：`state.json` 的 `customPrompts`，或 `POST /gadget/state` 带
  `{ "session": "<id>", "customPrompt": { "text": "…", "enabled": true, "every": 3 } }`（字段都可选）。
- **手记变化通知**：只有「用户手动新增」或「切了当前分区」才提醒，模型自己写/删不提醒。
  在每轮**第一步**插一条 user 消息，例如
  `（gadget 手记更新）当前分区「工作」；新增 2 条：#7 标题、#8 标题。`；换区但没新增时只报换区。
  删除只更新基线、不通知。Host 用「区名 + 最大编号 + 条数」的签名在 pre-step 比对；模型自己调
  `gadget_distill`/`gadget_remove` 后立即刷新签名，所以不会自报；基线存在 `state.json` 的
  `notesSeen` 里，重启后不会把旧笔记当成新记录。注入顺序固定为
  **自定义提示词 → 手记变化**（越靠前越稳定，越容易吃到前缀缓存）。
- **摘要手记 tab**：主页是分区卡片（名字 / 「当前」徽章 / 最近更新 / 条数·重点·废件 / 右侧分区备注），
  点卡片进详情；详情左栏是分区（拖放目标），右栏是笔记卡（标题 + 120 字预览 + 「重点/废件」徽章）。
  点笔记卡后右栏整块换成正文编辑器（标题点击可改、失焦保存；正文点「保存并返回」才写入并回到列表，
  失焦不保存，Esc 放弃修改并回列表，滚动位置会恢复）。搜索框按当前页过滤：主页搜分区名，详情搜笔记的标题和正文。顶部四个按钮是快捷键：
  主页 / 详情（打开当前分区）/ 新建（主页建分区，详情给当前分区建摘要）/ 刷新。
  - **主页内联编辑**：点分区名直接改名（失焦或回车保存，Esc 还原）；点右侧备注区直接编辑，
    最多 5 行、到 5 行再回车拒绝换行，输入框不出现滚动条、随行数长高。备注只给你自己看，
    存在 `meta.json` 的 `descs` 里，模型任何工具都读不到；分区改名/删除时备注跟着走/清掉。
  - **手势**：分区卡左拖 = 设为当前，右拖 = 删除确认（确认层里「点卡片确认 / 点别处取消」，当前分区不能删）；
    笔记卡左拖到左栏其他分区卡上 = 移动（编号不变，页面留在原分区，其他落点无效），右拖 = 删除确认。
    笔记卡上下拖 = 调标记等级：普通 → 重点 → （到头）；下拖 普通 → 废件 → （到头）。
    四向手势按主轴判定：|dx| ≥ |dy| 走水平，否则走垂直，40px 一档。
  - **标签**：`critical` 显示为「重点」并在模型侧 `gadget_skim` 里带 `★`；`junk` 只在 `gadget_skim`
    里隐藏（`gadget_ingest`/`gadget_remove` 按编号仍可读写），界面上照常显示。
  - 数据走 `GET/POST /gadget/notes`；Host 侧加了这个路由，**需要重启 DSH** 才会挂上（只改 `client.js` 会热替换）。
  - 拖进当前分区的移动会在下一轮第一步给模型发一条「已移到当前分区」的通知；拖到别的分区不打扰模型。
- **构想淬炼 tab**：上框是草稿（打开页面时从 DSH 输入框抓一次，之后可以随便改），下框是结果，
  中间三个按钮：**生成 ↓**（把草稿静默发给模型改写，不写会话日志、不产生消息；生成中再点一次即「停止」，
  停止会立刻丢弃这次结果并复位按钮，不等模型收尾）、
  **替换 ↑**（用结果整段覆盖**上方草稿**，DSH 输入框不动；替换之后这个按钮变成「撤销」，点一下恢复）、
  **回写**（用结果整段覆盖 **DSH 输入框**，原有内容不保留；不弹确认，误覆盖用旁边的「撤销替换」拿回来）。模型路由优先用该会话最近一次请求的 provider/model，
  取不到再落插件配置的 `provider`/`model`，都没有会明确报错。请求按 `none → off → 不传` 逐档试着关思考
  （`none` 是 OpenAI 兼容端点认的「不思考」，ollama 的 `/v1` 用它才真正关掉；`off` 是 DSH 的档位名）：
  只有报错文本像「不支持这个 reasoning/effort」才试下一档，其它错误直接报；都试完才退回不传，由端点默认值决定。
  思考期间状态行显示「模型正在思考…（已 N 字）」，本地模型先想两分钟也不会看起来像卡死。
  默认不勾选「注入上下文」、手记选「不注入手记」：
  **注入上下文**（最近几轮对话，单条 1200 字、总量 4000 字，注入消息不算）和
  **注入手记**下拉框（默认「不注入手记」，列出当前分区的笔记，选中后只把那一条的标题和正文
  （最多 4000 字）放进参考信息；重点带 ★，废件也在列表里但不会自动滤掉）。
  开关行右边是**模型选择框**：默认「跟随会话」；宿主能列出模型的提供方会按名字分组显示
  （提供方没实现模型发现接口、或发现失败/超时，就不显示，只留跟随会话）。
  选择会按会话记住（存在浏览器本地），切回来还是上次那个；记住的模型如果已经不在列表里，就退回「跟随会话」。
  滑块是四档分段轨道（收紧 / 澄清 / 展开 / 重构），点、拖、左右方向键都能切；方向同样按会话记住。
  **每一档自带一段独立的 system 提示词**；这次调用不注入 DSH 的系统提示词——
  模型只收到：该档提示词 + 开关勾选的「参考信息」（最近对话 / 选中的那条手记，单独一条 user 消息）+
  当前输入框草稿（最后一条 user 消息，直接放正文，不再用 `<<<`/`>>>` 包裹——模型会把标记当草稿复述）。
  生成是**流式**的：模型吐一段页面就显示一段（NDJSON），不会等全部写完才出现；20 秒还没收到第一个字
  会提示「本地模型可能正在加载或思考」。输出封顶 2400 token、温度 0.4，避免慢模型无限生成或偏离原文。
  跑完后按钮行左边显示这次消耗：`↑输入 ↓输出 · 共 N`（提供方没报用量就不显示）。
- **提示词模式**：开关行最左边的「提示词」按钮（在「注入上下文」之前）。按下后上框换成**当前这一档的提示词**（保存过的覆盖优先，
  没保存过就是内置默认；只取这一档，不抓整份系统提示词），下面的按钮区只剩「保存」。
  「保存」把它存成该会话这一档的提示词，之后这一档生成就用它；把上框清空再保存 = 恢复内置默认。
  再按一次「提示词」退出，上框恢复成草稿，按钮区也回到生成/替换/回写。
  提示词存在这个会话自己的 `sessions/<会话>/meta.json`（`refines[档位]`），和手记放一起、不进会话日志；
  会话还没建过手记存储（没有 `meta.json`）时保存会被拒，先用 `gadget_distill` 记一条再来；
  退出前没点保存的修改不保留。读取走 `GET /gadget/prompts?session=…`（带 `refinePrompts`），
  保存走 `POST /gadget/prompts`（`{session, refinePrompt: {direction, text}}`）。
  三个按钮靠右，左侧一行显示当前状态（生成中 / 已替换·替换按钮可撤销 / 出错原因）。
  数据走 `POST /gadget/refine`（`promptMode: true` 时用该档已保存的提示词当 system，
  只试一档、先关思考、不追加草稿消息；改上框不点「保存」不会影响生成）；
  模型分组走 `GET /gadget/refine`，保存提示词走 `POST /gadget/prompts`。Host 改动**需要重启 DSH**。
- 面板 `Esc` 或点面板外关闭；`Esc` 被面板在捕获阶段吃掉，**不会**顺手把正在跑的回合停掉。

## 三个入口，同一份状态

按钮只是壳。下面三条路径写同一份 `state.json`、走同一个重装逻辑：

| 入口 | 谁用 | 依赖 |
|---|---|---|
| `⚙ 工具` 按钮 | 桌面版 / 网页版 | 页面（客户端 bundle） |
| `/tools` 斜杠命令 | 有命令适配器的交互式入口（CLI、网页 composer） | `ctx.commands`；不需要 webServer，也不进模型上下文 |
| `gadget_tool` 工具 | **任何入口，含 QQ / headless** | 只需要模型能调工具 |

```text
/tools                       看分组和当前开关
/tools off rea               关掉 rea 整组（也认 终端与执行 / mcp:rea / mcp__rea__* / 精确工具名 / all）
/tools on mcp__rea__         按前缀整片打开
/tools all off | all on      全关 / 全开（动词在前后都认）
/tools reset                 全部恢复
```

用户说「把 XX 类工具关掉」时，模型会调 `gadget_tool`（`action: list|off|on|reset` + `target`）。
`gadget_tool` 自己**永远不会被关掉**，所以即使 `all off` 也留着一条回来的路。

脚本/外部程序用 HTTP（挂在框架 `webServer` 上）。这些路由不走 `/api` 的 RPC 通道，所以自己把两道关（0.3.3 起裸 curl 会 401，调用方要带 DSH 会话 cookie）：

1. **DSH 宿主准入层**（`connection.requestRejection`，市场审核要求的接入点）：`connection` 服务存在时先走它——Host/Origin fence + 浏览器会话认证，拒绝返回 `403`/`401`；
2. **自写回落**（`connection` 不存在时，例如 CLI 或裁剪过的 profile）：只接受回环 `Host`（`127.0.0.1` / `localhost` / `[::1]`）、拒绝 `Sec-Fetch-Site: cross-site|same-site`、带 `Origin` 时必须与 `Host` 同源，
否则返回 `403`（挡住「浏览器里任意网页向 127.0.0.1 发请求」和 DNS rebinding）：

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/gadget/state?session=<id>` | 工具目录 + 当前选择（分组、描述、是否可关闭） |
| `POST` | `/gadget/state` | body `{ session, disabled: [工具名…] }`，空数组=全部启用 |
| `GET` | `/gadget/notes?session=<id>[&zone=<区名>][&n=<编号>]` | 手记快照：分区统计 + 当前分区笔记（120 字预览）；带 `n` 时附该条正文 |
| `POST` | `/gadget/notes` | body `{ session, action, … }`，action ∈ `activate/createZone/removeZone/createNote/updateNote/removeNote/moveNote/setTag/setZoneDesc/renameZone`，成功后回同一份快照 |
| `GET` | `/gadget/prompts?session=<id>[&full=1]` | 指令透视快照（段落/上下文/注入消息/工具声明，含正文；不带 `full` 时由页面自己拼，带 `full=1` 现算一次整份装配）；附带该会话的 `refinePrompts`（四档提示词的覆盖值与内置默认） |
| `POST` | `/gadget/prompts` | body `{ session, refinePrompt: { direction, text } }`，存草稿整备某一档的会话级提示词；`text` 清空 = 恢复内置默认 |
| `GET` | `/gadget/refine?session=<id>` | 可选的模型分组（提供方 → 模型列表） |
| `POST` | `/gadget/refine` | body `{ session, text, direction, useContext, injectNote, provider?, model?, promptMode?, stream?, runId? }`；`stream: true` 时按 NDJSON 逐块回推（`delta` / `reasoning` / `done` / `error`） |
| `POST` | `/gadget/refine`（取消） | body `{ session, cancel: true, runId }`，掐断对应那次生成 |

## 手记工具（gadget_skim / gadget_ingest / gadget_remove / gadget_distill）

存储全在 `<stateDir>`（默认 `~/.dsh/dsh-gadget`）下，一个会话一个目录，一个分区一个子目录；目录名就是分区名，编号是**会话内全局**的，从 1 开始（#0 留给内置的「使用说明」），一轮可以写多条：

```text
sessions/<sessionId>/
├─ meta.json         { "version": 2, "active": "工作", "nextNote": 8 }
├─ 工作/
│  ├─ 00001.txt
│  └─ 00002.txt
└─ 生活/
```

一个文件一条手记，标题和正文之间用单独一行 `---` 隔开：

```text
title: 修复迁移路径
at: 2026-12-01T13:45:00.000Z
tag: critical
---
把 state.json 搬进 .dsh/dsh-gadget。
```

`tag` 行只有 `critical` / `junk` 两个合法值（缺省 = 普通），只由用户在 UI 里打，模型工具不接受这个参数。

- `gadget_skim`：列出当前分区的手记目录，每条一行 `#编号 MM-DD HH:MM 标题`，按新→旧。标题由模型自由写，通常已经带着关键信息。
- `gadget_ingest`：按编号取正文。`n` 取一条，`ns` 一次取多条；单次合计最多 20000 字，超出会截断并注明。
- `gadget_remove`：按编号删掉手记。`n` 删一条，`ns` 一次删多条（删了就找不回来）。
- `gadget_distill`：写一条手记。参数是一条文本，按**第一个冒号（半角/全角）或第一个换行**分隔标题和正文；两者都没有时，标题取前 200 字，整条原文同时复制进正文。标题最多 200 字，超出截断。没有分区时自动建 `main` 并设为当前分区。
  - **什么时候不该调**：寒暄、重复失败、没有结论的轮次不要调用；工具描述里写了这句。

（早先有个「每 N 轮自动提醒记手记」的分支，和自定义提示词功能重叠，已整条删除：`distillEvery` 设置项、
`POST /gadget/state` 的这个字段、`state.json` 的 `distillAnchors` 都不再使用。想让模型定期记，就用上面那条自定义提示词。）

### 新会话的「使用说明」（#0）

每个新会话会自带一条 `#0` 手记和它所在的分区（空会话还没有 sessionId，写不了），模板在 `gadget/assets/usage-note.txt`，可以直接改。面板开着时约 4 秒内自动刷新出来，不用重启：

- 第一个只写 `---` 的行之前是头部，`key: value`；`#` 开头是注释；之后全是笔记正文。
- 可设置的字段：`n`（默认 `0`）、`title`、`zone`（默认 `main`，不存在会自动建）、`active`（是否设为当前区，默认 `false`——使用说明不抢当前分区）、`tag`（`critical` / `junk` / 留空）、`at`（显示时间，不写就是建会话时刻）、`turn`（可选轮次号）、`desc`（主页卡片右侧的分区备注，最多 5 行，写 `|` 后下面缩进的行逐行进入备注）。`---` 之后是笔记正文。
- 因为使用说明默认不是当前分区，新会话里模型侧还没有「当前分区」；模型第一次调用 `gadget_distill` 时会自动建 `main` 并设为当前。也可以自己先在摘要手记里把某个分区设为当前（或把模板里的 `active` 改成 `true`）。
- 只对**还没有 `meta.json`** 的会话生效，所以改模板不会动老会话；按文件 mtime 缓存，改完对新会话即时生效，不用重启 Host。子会话跳过。
- 插件配置里写 `usageNote: false` 可以整条关掉。
- `#0` 在模型侧也是普通编号：`gadget_skim` 会列出来，`gadget_ingest` / `gadget_remove` 用 `n: 0` 就能读/删。
- 如果插件是以「复制目录」方式安装的（不是 link），要确保 `assets/usage-note.txt` 跟着复制过去；找不到模板时就跳过，不会报错中断。

分区规则：`main` 是自动建的默认分区名（用户不能手动新建同名分区）；当前活跃分区不能删（UI 里也一样，必须先切走）；模型侧 `gadget` 的分区操作只会拒绝非空区的删除，UI 的「右拖删除」走的是深删（连笔记一起删，有二次确认）；改分区名就是改目录名。`gadget_skim` 给 `critical` 条目加 `★`，`junk` 不进列表也不可读。

旧版「一轮一文件」布局会在第一次读会话时自动按轮次重编号成 `00001` 起（标题沿用 `abstract`，正文保留）。

## 版本沿革

本包从 `dsh-tool-switch`（会话级工具开关）演化而来，`dsh-gadget@0.3.0` 起改名并扩成四页签；
0.3.0 已发布到 npm（`dsh-gadget`）；0.3.1 只改文档，用来刷掉 npm 页面上那句「没有发 npm」的旧说明；
0.3.2 给四条 HTTP 路由加了本机请求校验（`Host` 必须回环、拒绝 `Sec-Fetch-Site: cross-site/same-site`、
带 `Origin` 时必须与 `Host` 同源），不再依赖 `/api` 那套鉴权，见「已知边界」；
0.3.3 起接入 DSH 宿主准入层（`connection.requestRejection`），自写校验只作为 `connection` 缺失时的回落。

| 功能 | 来历 |
|---|---|
| 工具启用页：分组勾选、按会话记忆、`/tools` 命令、`gadget_tool` 工具、`GET/POST /gadget/state` | **原有**（0.2.x） |
| 工具分组：「gadget」单列一组、`tool_switch` 改名 `gadget_tool` | 原有（后期补的，保持兼容旧名） |
| 指令透视页：四组折叠栏、展开只读正文、变动标记、注入消息、捕获开关、自定义提示词 | **新增** |
| 摘要手记页：分区卡片、笔记正文编辑器、内联改名/备注、拖动移动与打标记 | **新增** |
| 手记工具：`gadget_skim` / `gadget_ingest` / `gadget_remove` / `gadget_distill`、新会话 `#0` 使用说明 | **新增** |
| ~~每 N 轮自动提醒记手记~~ | 已删除（和自定义提示词重叠） |
| 草稿整备页：四档整备、开关注入、模型选择、流式输出、提示词模式 | **新增** |
| `GET/POST /gadget/prompts`、`GET/POST /gadget/notes`、`GET/POST /gadget/refine` | **新增** |

改名带来的三处变化：包名 `dsh-tool-switch` → `dsh-gadget`；HTTP 路由 `/tool-switch/*` → `/gadget/*`
（**旧页面书签/脚本要一起改**）；数据目录一直是 `~/.dsh/dsh-gadget`，没动过。旧状态文件
`~/.dsh-tool-switch/state.json` 仍会在首次启动时搬过来。

## 原理

用的是框架自带的按 agent 遮罩：

```js
// 只有通过 agent 作用域上下文调用，遮罩才只作用于这个 agent
agent.ctx.tools.restrict({ allow: [...这个会话允许的工具名] })
```

- 遮罩同时作用于「提示词里的工具清单」「PTC 绑定」和「执行时的工具集合」——不是把 UI 藏起来，
  而是模型真的看不到、也调不到。
- 记的是**关闭集合**而不是开启集合：`allow = 可限制工具 − 关闭集合`，所以后来才连上的 MCP 工具默认可用，
  不会被悄悄吞掉。
- 监听 `agent/created` / `agent/disposed` / `tools/change`：新会话、工具集合变化（MCP 晚到、插件热插拔）
  自动重算；只有 allow 真的变了才重装，避免白白让提示词前缀失效。
- 卸载时撤掉自己装的所有遮罩（插件不在，就不该继续改会话能力）。

客户端半侧是手写的 bundle（`lib/client.js`，与官方插件产物同构的
`window.__ModuleLoader__.load({ id, factory })`），注册进 `conversation.input.right` 这个 slot。

## 安装

三种装法任选其一。**优先 npm**：预构建包不经过 git，也不触发 `allowBuilds` 构建授权。

> **这个仓库用的是 SHA-256 哈希**（GitHub 2026-12 起的预览特性）。从 GitHub 装的机器需要 git ≥ 2.42，
> 否则 pnpm 拉源码时会报 `unexpected capabilities^{}` 或
> `the receiving end does not support this repository's hash algorithm`。
> 从 npm 装、或本地目录装（`link:` / 绝对路径）都不受影响。

**① npm 装（推荐）**：DSH 左侧栏 **插件 → 安装**，填 `dsh-gadget`；或在 profile 目录里：

```powershell
cd <PROFILE_DIR>                                   # …\harness\profiles\desktop
pnpm add dsh-gadget
# 再把 "dsh-gadget" 加进本目录 package.json 的 dsh.profile.bundles 数组
```

**② 插件页装 GitHub / 本地目录**：填仓库地址 `github:Farrowen/dsh-gadget`
（或 `https://github.com/Farrowen/dsh-gadget`、或本地目录的绝对路径），确认后刷新页面。
它会调用 pnpm，并把包记进 profile 的 `dsh.profile.bundles`。

**③ 自己用包管理器装 GitHub 源码**：

```powershell
cd <PROFILE_DIR>                                   # …\harness\profiles\desktop
pnpm add github:Farrowen/dsh-gadget              # 或 file:<本地 tgz>
                                                   #    link:<本地仓库目录>
# 再把 "dsh-gadget" 加进本目录 package.json 的 dsh.profile.bundles 数组
```

`pnpm add` 只负责把包放进 `node_modules`；profile 还得知道这个组合包要参与组合——**两步都要做**
（插件页替你做了第二步）。仓库自带的 `cordis.patch.yml` 负责把 Host 入口接进插件树。

**卸载**：插件页里取消选择 / 移除；或 `pnpm remove dsh-gadget` 并从 `dsh.profile.bundles` 删掉。
移除后刷新页面，按钮消失，装过的遮罩会一起撤销。

状态文件：`~/.dsh/dsh-gadget/state.json`，格式
`{ version, sessions: { "<sessionId>": { disabled: [...] } } }`；删掉它等于全部恢复「全开」。
旧版 `~/.dsh-tool-switch/state.json` 会在首次启动时自动搬过去（旧文件保留，确认无误后可删）。

## 装完怎么验

```powershell
# 1) Host 路由活着：200；不带 session 应 400；随便一个路径应 404
#    注意：0.3.3 起路由接入宿主准入层，裸 curl 没有 DSH 会话 cookie 会得到 401，
#    要验接口请在浏览器 DevTools 里 fetch，或改用页面本身（页面请求自带 cookie）。
curl.exe "http://127.0.0.1:43129/gadget/state?session=test"
curl.exe "http://127.0.0.1:43129/gadget/state"

# 2) 客户端启动图里有这一行（bundle 也能取到）
node test\probe-client-graph.mjs
```

3. 页面里：输入框右下角出现 `⚙ 工具`。看不到就先 Ctrl+R，再查下面常见问题。

> 从 npm 装时 pnpm 直接取预构建 tarball，不碰 git，所以不受下一条影响。
> 从 GitHub 装时 pnpm 会按仓库里的 `package.json` 取源码（**要求 git ≥ 2.42**，因为仓库是 SHA-256）；
> 仓库不需要先打包，但必须让 `index.js`、`lib/`、`assets/`、`locale/`、`cordis.patch.yml` 都在仓库里
> （`.gitignore` 别把它们排除）。

## 常见问题

| 现象 | 处理 |
|---|---|
| `/gadget/state` 返回 **404** | 插件没被组合进来：确认它在 `dsh.profile.bundles` 里且已启用；看 `<HARNESS_DIR>\logs\harness.log` |
| 路由 200 但**没有按钮** | 客户端半侧没加载：Ctrl+R；再跑 `node test\probe-client-graph.mjs` 看启动图 |
| `resolves from multiple active Loader sources` | 同一份插件被两个来源解析到（装了两遍），删掉一处 |
| 改了代码没反应 | 客户端 bundle 按 mtime 热替换；Host 侧 `index.js` 需要重启 DSH 才重新导入 |
| 面板里有灰勾选的 `· 会话固定` | agent 作用域内注册的工具，框架规定 `tools.restrict` 管不到 |
| 想一次性恢复 | 面板点 `全开`，或删掉 `state.json` |

## 已知边界

- **agent 作用域里注册的工具关不掉**：框架规定「查看作用域自己的注册不受 restrict 影响」，这类工具标
  `· 会话固定` 且勾选框禁用（例如某些 preset 注册的 `ops_discover_tools`）。
- **只有按会话，没有全局默认**：新会话默认全开。
- **面板文案没走 i18n**：中文硬编码在 bundle 里。
- **HTTP 路由两层校验**：优先走 DSH 宿主准入层（`connection.requestRejection`，Host/Origin fence + 会话认证），
  `connection` 服务缺失时回落到自写检查——只接受回环 `Host`、拒绝跨站请求、`Origin` 必须与 `Host` 同源（否则 `403`）；
  因此如果 DSH 绑到非回环地址（`dsh web --host 0.0.0.0`），这些路由会拒绝服务。它只能改「本会话能用哪些工具」，不碰凭证、文件内容和执行权限。

## 开发

- `index.js` 是 Host 半侧（Cordis 插件，`inject: ['tools', 'agents']`），`lib/client.js` 是手写客户端 bundle，
  `cordis.patch.yml` 是组合包自带的补丁层（用包名挂载 Host 入口）。
- `lib/memory.js` 是手记存储（分区目录 + 一笔记一 txt），`lib/usage-note.js` 解析新会话的 `#0` 模板。
- 改动后先 `node --check index.js`、`node --check lib/client.js`；Host 侧改完要重启 DSH，
  `lib/client.js` 按 mtime 热替换，刷新页面即可。
