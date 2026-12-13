# RunEar（润耳）

> **Listen quietly, run smoothly.（悄悄磨耳，丝滑起飞）**  
> 一款 **100% 本地运行** 的 macOS 英语听力练习桌面工具，专为 **边办公、边磨耳朵** 场景设计。  
> 低干扰全局置顶悬浮窗 · 可自由编排的单词播报流水线 · 22,000+ 在线开源词库广场 · 盲听遮罩 · 全局快捷键 · 自然人声与离线兜底。

📖 完整操作说明请查阅：[详细使用文档](docs/user-guide.md)

---

## 核心功能亮点

### 1. 不打扰办公的桌面置顶悬浮窗（Always-on-Top）
* **全桌面悬浮**：始终置顶于所有应用之上，支持跟随 macOS 全屏桌面 / 多工作区，不抢占当前输入焦点。
* **双形态一键切换**：
  * **极简单行条（Pill Mode, `364×54`）**：仅占屏幕一角，显示动态声波、当前词、播报步骤和快捷播放键，写代码/看文档几乎零存在感。
  * **精简卡片（Card Mode, `392×196`）**：展示音标、释义/例句、连读提示、**实时步骤进度条**，以及一键标记「模糊 / 熟词 / 收藏」。
* **自由拖拽与透明度调节**：支持 55%~100% 透明度调节，自动记忆屏幕位置，关闭主窗口不中断音频播放；支持菜单栏托盘与空闲状态**一键继续上次练习**。

### 2. 可高度定制的「单词播报流水线」（Playback Script）
不再受限于死板的固定朗读顺序，每个单词的播报步骤像积木一样自由勾选、排序和调参：
* 支持步骤：**美音/英音单词**、**逐字母拼读**、**中文释义**、**英文释义**、**英文例句**、**例句翻译**、**静音留白**。
* 每一步均可独立配置：**播报次数（1~5 遍）**、**美音/英音口音**、**步内语速（0.75x~1.25x）**、**播后停顿时长（0~2s）**，并实时显示预估单字耗时与支持**即时试听**。
* 内置 4 套开箱即用预设模板，支持复制、新建、自定义修改（保存后正在播放的会话即时热生效）：
  * `经典精听`：`单词美音×2 → 留白 0.8s → 中文释义 → 英文例句 → 例句翻译 → 单词英音`
  * `盲听磨耳朵`：`单词美音×2 → 英文例句×2 → 留白 1.2s → 中文释义 → 例句翻译`
  * `办公极速刷词`：`单词美音×2 → 中文释义`
  * `精记拼写`：`单词美音 → 逐字母拼读 → 中文释义 → 英文例句`

### 3. 专为听力打磨的体验增强
* **盲听遮罩（Blind Mode）**：悬浮窗默认模糊隐藏单词与释义，强迫用耳朵听；没听清时**鼠标悬停或按 `⌥+B`** 瞬间偷看。
* **灵活抽词与循环策略**：按词库 + 状态（全部 / 未掌握 / 模糊 / 收藏）筛选，自定义本次词数（10 / 20 / 30 / 50 / 自定义 / 全部）、顺序或随机、每词重复遍数、循环模式（列表循环 / 单词循环 / 单次播完）。
* **错词回炉机制**：听的过程中一键标「模糊」，自动插入后方队列加强复现；标「熟词」可自动移出本轮循环。
* **在线开源词库广场（22,000+ 词按需一键下载）**：独立托管于 [yldance/els-wordbooks](https://github.com/yldance/els-wordbooks)（不占安装包体积），内置 `jsDelivr + GitHub Raw` 双源加速拉取。首批收录 **四级 / 六级 / 考研 / 雅思 / 托福 / 商务 BEC / 互联网技术英语 / 牛津日常 3000** 共 8 套词书，一键导入本地 SQLite 离线使用，支持版本无损更新与社区 PR 贡献新词书。
* **本地词库管理**：除内置 3 套精选 Starter 词库外，支持新建词库、单字即时试听、多格式批量导入（粘贴或上传 `JSON` / `CSV` / `TSV` / 纯文本）及一键导出 `JSON`。
* **轻量学习统计**：自动记录今日听词次数、连续练习天数、掌握进度，并记住上次练习配置，打开即续听。

### 4. 美式播客主播团 + 真人词典单字发音 + 离线兜底
* **消除变速机械感**：全面采用 **96kbps 高清音频** 与 **TTS 原生神经语速（SSML Prosody）**，避免浏览器前端拉伸变速带来的电音失真。
* **8 位美式播客主播 + 轮换模式**：内置 `Ava / Andrew / Emma / Brian`（新一代 Multilingual 声线）及 `Jenny / Steffan / Guy / Aria` 共 8 位不同风格美式主播，设置页支持**一键试听例句**与**每词自动轮换主播**。
* **单词真人录音**：单个单词默认优先拉取真人母语词典发音，例句走美式播客语音，听感更自然真实。
* **可选 OpenAI 顶配播客语音**：支持自填 OpenAI / 兼容 API Key 切换 `gpt-4o-mini-tts`（`Coral / Ash / Sage / Ballad / Nova / Echo` 等电影级美式播客音色 + 语气指令），同一句合成后永久缓存本地。
* **离线永不卡死**：所有音频按内容哈希缓存到本地磁盘并后台预取后两词，断网自动无缝降级为 **macOS 原生离线语音**。

---

## 快速安装与使用（macOS）

### 方式一：下载安装包直接安装（推荐，30 秒上手）
1. 前往本仓库 [Releases 页面](https://github.com/yldance/runear/releases) 下载最新安装包：
   `RunEar-v0.3.0-mac-arm64.dmg`（适用于 Apple Silicon M1/M2/M3/M4 Mac）。
2. 双击打开 `.dmg`，将 **`RunEar.app`** 拖入右侧 **`Applications`（应用程序）** 文件夹。
3. **首次打开提示处理**（由于个人开源应用未购买 Apple 开发者公证证书，macOS 首次可能会提示“已损坏”或“无法验证开发者”）：
   在终端执行一次放行命令即可正常双击打开：
   ```bash
   xattr -cr "/Applications/RunEar.app"
   ```
   之后即可从「应用程序」、Spotlight 或程序坞直接双击运行，无需再打开终端。

### 方式二：从源码运行或自行打包 `.app / .dmg`（支持 Apple Silicon & Intel Mac）

> 环境要求：macOS + Node.js >= 20

```bash
# 1. 克隆仓库
git clone https://github.com/yldance/runear.git
cd runear

# 2. 安装依赖
npm install

# 3a. 直接开发模式启动体验
npm run dev

# 3b. 或一键打包为独立 macOS .app 与 .dmg 安装包（输出到 dist/）
npm run package:mac
```

---

## 全局快捷键（办公不切窗口操控）

| 快捷键 | 功能 |
| --- | --- |
| `⌥ + Space` | 播放 / 暂停（空闲时一键继续上次练习） |
| `⌥ + →` | 下一个单词 |
| `⌥ + ←` | 上一个单词 |
| `⌥ + R` | 重听当前单词 |
| `⌥ + M` | 标记 / 取消「模糊（难词）」 |
| `⌥ + B` | 开启盲听遮罩 / 临时偷看切换 |
| `⌥ + H` | 一键显示 / 隐藏桌面悬浮窗（老板键） |

> 注：所有快捷键可在应用内「偏好设置」随时关闭或查看；隐藏悬浮窗时默认继续后台播放（可按需改为隐藏即暂停）。

---

## 词库批量导入格式示例

在「词库管理 → 批量导入」中，支持直接粘贴文本或上传 `.txt / .csv / .tsv / .json` 文件：

```text
# 方式 1：极简文本（每行一词）
ubiquitous - 无处不在的
pragmatic | 务实的 | Keep it pragmatic. | 保持务实。

# 方式 2：CSV
term,meaningZh,exampleEn,exampleZh
mitigate,缓解；减轻,"This helps mitigate the impact.","这有助于缓解影响。"
```

```json
[
  {
    "term": "resilient",
    "phoneticUs": "/rɪˈzɪljənt/",
    "meaningZh": "有韧性的；容错能力强的",
    "exampleEn": "The pipeline must be resilient to network partitions.",
    "exampleZh": "链路必须对网络分区具备容错韧性。"
  }
]
```

---

## 技术架构与后续演进

* **技术栈**：Electron + React 19 + TypeScript + Tailwind CSS v4 + 本地 SQLite (`sql.js`) + Vite (`electron-vite`) + Vitest。
* **本地数据位置**：所有词库、播报模板、进度与音频缓存均保存在本机 `~/Library/Application Support/runear/`，无任何云端上传。
* **统一抽象设计**：主进程 `PlaybackCoordinator` 统一驱动主控台与悬浮窗，底层已预留 `StudyItem`（支持 `word` 与 `chunk`）和 `media_sources` 表结构。
* **P1 / P2 演进规划**（详见 [docs/roadmap-ai-and-video-extensions.md](docs/roadmap-ai-and-video-extensions.md)）：
  * **P1**：本地视频/音频精听工作台、波形与 SRT/VTT 字幕同步、连读/弱读 Chunk 切片 A-B 循环（直接复用当前悬浮窗）。
  * **P2**：本机 Local Bridge API / MCP 联动与可插拔 AI 引擎（一键补全场景例句、错词微播客、实时口语抽测）。

---

## 开发与测试命令

```bash
npm run typecheck   # TypeScript 类型检查
npm test            # 运行单元测试（Vitest）
npm run build       # 构建主进程与双渲染端
npm run package:mac # 打包独立 .app 与 .dmg 安装镜像
```

## License

[MIT](LICENSE)
