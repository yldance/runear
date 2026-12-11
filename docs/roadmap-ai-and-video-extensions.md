# English Listening Studio — Extension Roadmap (P1 / P2)

> 本文件沉淀 P0 之后的扩展演进蓝图，确保后续迭代与 P0 核心架构（`StudyItem` + `PlaybackScript` + `PlaybackCoordinator` + `AudioProvider`）无缝衔接。

---

## P1：视频 / 音频精听与 Chunk（连读/地道表达）切片循环

### 核心目标
导入本地英文视频或音频（播客、美剧、技术演讲等），配合字幕时间轴框选**连读 / 弱读 / 地道短语（Chunk）**，一键沉淀为可反复磨耳朵的 Chunk 卡片，并**直接复用到 P0 已建好的桌面悬浮窗与播放队列**。

### 架构对接点（P0 已预留）
1. **统一数据模型 `StudyItem`**（已在 `src/shared/models/study-item.ts` 预留 `itemType: 'chunk'` 与 `ChunkItemPayload`）：
   - `mediaSourceId`: 关联本地音视频文件（`media_sources` 表已在 SQLite schema 中预留）
   - `startMs` / `endMs`: 精确到毫秒的切片起止时间
   - `transcript`: 片段原文
   - `translationZh`: 中文翻译
   - `linkingNotes`: 连读/弱读/失爆拆解笔记（例如 `did you → /dɪdʒə/`）
2. **可插拔音频层 `AudioProvider`**：
   - 新增 `MediaSliceAudioProvider`：通过本地视频/音频片段提取（FFmpeg / WebAudio seek + end-time 拦截）实现 A-B 毫秒级无缝循环和变速（`0.65x ~ 1.25x`）。
3. **UI 模块**：
   - 替换主窗口中的 `VideoWorkbenchPlaceholder` 为完整精听工作台：播放器 + WaveSurfer 波形图 + SRT/VTT 字幕同步列表 + 一键「切片并加入悬浮窗队列」。

---

## P1.5 / P2：AI-Native 与 Antigravity / Gemini Voice 联动方案

### 1. 与 Antigravity（反重力）原生联动（Local Bridge API / MCP）

#### 定位分工
- **Antigravity 负责“智能备课与内容生产”**：解析文章/文档生词、按用户行业语境（如后端/供应链/电商）生成地道例句与连读笔记、根据错词本动态生成短对话或微播客。
- **English Listening Studio 负责“桌面无打扰沉浸磨耳朵”**：置顶悬浮窗、定制播报流、全局快捷键、本地离线播放与复习沉淀。

#### 落地架构
1. **Local Bridge HTTP Server（仅绑定 `127.0.0.1`）**：
   - 随 Electron Main Process 启动，支持 Token 鉴权（本地配置文件生成），零外网暴露。
   - 核心端点规划：
     - `GET /api/v1/wordbooks` — 列出所有词库与统计
     - `POST /api/v1/wordbooks/:id/items` — 批量写入 AI 生成的单词（含音标、释义、例句、连读提示）或 Chunk
     - `GET /api/v1/study-items?mastery=hard` — 读取用户标记为「模糊/难词」的列表，供 Antigravity 针对性出题或串词成文
     - `POST /api/v1/playback/start` — 远程启动会话并唤醒悬浮窗播放指定队列与播报模板
     - `POST /api/v1/playback/control` — 暂停 / 继续 / 下一个 / 切换播报模板
2. **Antigravity MCP Server 封装**：
   - 提供轻量 Node MCP Server，把上述 Local Bridge 能力暴露为 `els_import_words`、`els_get_hard_words`、`els_start_floating_session` 等工具。
   - 典型体验：在 Antigravity 对话中直接说 *“把这 12 个难词结合电商物流场景造句，推到我的英语悬浮窗循环听 3 遍”*，桌面悬浮窗立刻开始播放。

---

### 2. 内置可插拔 AI 引擎 & Gemini Live 双向语音模式

#### 2.1 可插拔 `AIProvider`（Gemini API / OpenAI 兼容接口）
- 可选在设置页填入 API Key，**不填时应用仍 100% 本地离线运行**。
- 支持能力：
  - **一键词条补全**：仅输入单词拼写，AI 自动补齐英美音标、核心释义、场景例句、例句翻译及连读/重音发音提示（`pronunciationTip`）。
  - **动态串词微播客**：选中本次练习的 10~20 个词或错词本，AI 实时编排成一段 1 分钟自然口语对话，转成音频直接进悬浮窗循环磨耳朵。
  - **视频字幕连读自动标注（联动 P1）**：对精听字幕批量识别连读、弱读、击穿音与地道 Chunk。

#### 2.2 高阶语音与实时口语陪练（Gemini Live API 路线）
- **为什么不强行 Hook Gemini 网页版 Voice Mode**：官方成品页面无开放本地接口，强行自动化脆弱且易失效。
- **正确演进路线**：基于 Electron 原生 WebAudio + 麦克风能力，通过 **Gemini Live API**（双向低延迟语音 WebSocket）在应用内打造专属 **Contextual Voice Mode**：
  - 听完一批词后一键进入「AI 语音抽测 / 情景对话」；
  - 将用户刚听过的词集与「模糊词」作为实时上下文注入系统提示词；
  - AI 用自然语音和你双向互动问答、纠音与情景复现，形成「盲听输入 → 语音输出」的完整闭环。
