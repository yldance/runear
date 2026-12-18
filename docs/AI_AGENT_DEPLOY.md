# RunEar（润耳）AI Agent 全自动部署指南

> **面向读者**：本指南专为 AI Coding Agent（Claude Code、Cursor、Antigravity、Codex、Windsurf 等）编写，同时也完全适合开发者手动执行。  
> **部署目标**：在一台全新的 macOS 电脑上，从零完成仓库克隆、依赖安装、本地离线语音/转写模型预置、测试校验与独立 `.app` 打包启动，使目标机器拥有与作者环境 **100% 一致、全部功能开箱即用** 的 RunEar 应用。

---

## 0. 执行约定（给 AI Agent）

1. **严格按顺序执行第 1–7 步**，每一步均附带校验命令；任何一步非零退出时，参考第 8 节「常见故障自愈手册」修复后再继续。
2. **禁止卡在交互式确认**：调用 `brew install` 时务必设置 `HOMEBREW_ASK=""` 或通过管道传入确认，避免非交互终端无限等待 `[y/n]`。
3. **禁止将个人视频或缓存提交回仓库**：离线模型必须下载到 macOS 应用数据目录 `~/Library/Application Support/RunEar/`，不要放到仓库目录里。
4. **支持国内/海外双源自动兜底**：所有模型下载命令均内置国内高速镜像（ModelScope / hf-mirror）与 HuggingFace 官方源兜底。
5. **无需任何付费 API Key**：以下完整流程全部使用 **100% 免费离线本地能力**（Kokoro-82M 离线 TTS + Whisper.cpp 离线转写 + 内置 Chromium / yt-dlp / ffmpeg 链接解析）。Gemini API Key 仅为可选增强项（翻译与连读标注），可在应用启动后由用户按需填写。

---

## 1. 环境前置检查

确认系统为 macOS，且已安装 `git`、`node (>= 20)`、`npm` 和 `brew`。

```bash
uname -s && uname -m
git --version
node -v
npm -v
brew --version | head -n 1
```

**验收标准**：
- `uname -s` 输出 `Darwin`（`arm64` 为 Apple Silicon M 系列芯片；`x86_64` 为 Intel Mac）。
- `node -v` 主版本号 `>= 20`（推荐 Node 20/22/24/26）。
- 若未安装 `brew` 或 `node`，先引导用户安装 Homebrew (`https://brew.sh`) 与 Node.js (`HOMEBREW_ASK="" brew install node`)。
- 可用磁盘空间建议 `>= 1.5 GB`（用于 `node_modules`、离线模型及 `.app/.dmg` 打包）。

---

## 2. 克隆仓库并安装 Node 依赖

```bash
# 可按用户偏好修改目标目录，默认 ~/Projects/runear
TARGET_DIR="${RUNEAR_DIR:-$HOME/Projects/runear}"
mkdir -p "$(dirname "$TARGET_DIR")"

if [ -d "$TARGET_DIR/.git" ]; then
  cd "$TARGET_DIR" && git pull --ff-only origin main
else
  git clone https://github.com/yldance/runear.git "$TARGET_DIR"
  cd "$TARGET_DIR"
fi

npm install
```

> **架构说明（Agent 必读）**：`package.json` 中的 `overrides` 使用仓库内置的 `vendor/empty-pkg` 屏蔽 `onnxruntime-node` 和 `sharp` 的原生二进制下载（Kokoro-82M 通过 WASM/ONNX Runtime 在 Worker 线程离线推理，不需要原生编译）。请勿删除 `vendor/empty-pkg` 或移除该 `overrides`。

---

## 3. 安装本地媒体与离线转写 CLI 工具（Homebrew）

RunEar 的「视频逐句精听」「抖音/B站/YouTube 链接解析」「DASH 音画无损合流」和「本地离线 Whisper 识别」依赖以下 3 个原生工具：

| 工具 | 二进制名 | 作用 |
| --- | --- | --- |
| `whisper-cpp` | `whisper-cli` | Apple Silicon Metal 加速离线英语语音转文字 + 词级毫秒时间戳（`-ojf`） |
| `yt-dlp` | `yt-dlp` | 解析下载 YouTube / B站 / 通用网页视频与平台自带字幕 |
| `ffmpeg` | `ffmpeg` / `ffprobe` | DASH 音画无损合流、提取 24kHz 轻音轨、生成 16kHz Whisper WAV、截取视频封面 |

执行非交互式安装：

```bash
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export HOMEBREW_NO_AUTO_UPDATE=1
export HOMEBREW_ASK=""

for pkg in whisper-cpp yt-dlp ffmpeg; do
  if ! brew list --formula "$pkg" >/dev/null 2>&1; then
    printf "y\n" | brew install "$pkg"
  else
    echo "[OK] $pkg already installed"
  fi
done
```

**验收命令**：

```bash
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
which whisper-cli yt-dlp ffmpeg ffprobe
whisper-cli --help 2>&1 | grep -q -- "-ojf" && echo "[OK] whisper-cli supports -ojf token timestamps"
```

---

## 4. 预下载两套 100% 离线 AI 模型（开箱即用，跳过首次等待）

RunEar 在 macOS 上的应用数据目录固定为：
```text
~/Library/Application Support/RunEar
```

> 注：macOS 默认 APFS 文件系统大小写不敏感，`RunEar` 与 `runear` 指向同一目录。

### 4.1 下载 Whisper 离线英语模型（`ggml-base.en.bin`，141 MB）

```bash
WHISPER_DIR="$HOME/Library/Application Support/RunEar/whisper-models"
WHISPER_MODEL="$WHISPER_DIR/ggml-base.en.bin"
mkdir -p "$WHISPER_DIR"

if [ ! -f "$WHISPER_MODEL" ] || [ "$(stat -f%z "$WHISPER_MODEL")" -lt 100000000 ]; then
  curl -fL --retry 3 --connect-timeout 20 \
    "https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin" \
    -o "$WHISPER_MODEL.part" \
  || curl -fL --retry 3 --connect-timeout 20 \
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin" \
    -o "$WHISPER_MODEL.part"
  mv "$WHISPER_MODEL.part" "$WHISPER_MODEL"
fi

ls -lh "$WHISPER_MODEL"
```

### 4.2 下载 Kokoro-82M 离线美式播客语音模型（`model_quantized.onnx` 88 MB + `tokenizer.json`）

```bash
KOKORO_DIR="$HOME/Library/Application Support/RunEar/models/kokoro-82m-v1.0-q8"
mkdir -p "$KOKORO_DIR"

if [ ! -f "$KOKORO_DIR/tokenizer.json" ] || [ "$(stat -f%z "$KOKORO_DIR/tokenizer.json")" -lt 1000 ]; then
  curl -fL --retry 3 --connect-timeout 20 \
    "https://modelscope.cn/models/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/master/tokenizer.json" \
    -o "$KOKORO_DIR/tokenizer.json.part" \
  || curl -fL --retry 3 --connect-timeout 20 \
    "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/tokenizer.json" \
    -o "$KOKORO_DIR/tokenizer.json.part"
  mv "$KOKORO_DIR/tokenizer.json.part" "$KOKORO_DIR/tokenizer.json"
fi

if [ ! -f "$KOKORO_DIR/model_quantized.onnx" ] || [ "$(stat -f%z "$KOKORO_DIR/model_quantized.onnx")" -lt 50000000 ]; then
  curl -fL --retry 3 --connect-timeout 20 \
    "https://modelscope.cn/models/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/master/onnx/model_quantized.onnx" \
    -o "$KOKORO_DIR/model_quantized.onnx.part" \
  || curl -fL --retry 3 --connect-timeout 20 \
    "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model_quantized.onnx" \
    -o "$KOKORO_DIR/model_quantized.onnx.part"
  mv "$KOKORO_DIR/model_quantized.onnx.part" "$KOKORO_DIR/model_quantized.onnx"
fi

ls -lh "$KOKORO_DIR"
```

**验收标准**：
- `ggml-base.en.bin` 大小约 `141 MB`（`> 100,000,000` 字节）。
- `model_quantized.onnx` 大小约 `88 MB`（`> 50,000,000` 字节），`tokenizer.json` 大小约 `3.4 KB`。

---

## 5. 类型检查与全量自动化测试

在打包前确保 TypeScript 类型检查与全部 Vitest 单元测试 100% 通过：

```bash
cd "${RUNEAR_DIR:-$HOME/Projects/runear}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

npm run typecheck
npm test
```

**验收标准**：
- `tsc --noEmit` 退出码为 `0`（0 errors）。
- `vitest run` 全部测试文件通过（当前为 11 个测试文件 / 40+ 条用例，覆盖本地 SQLite 存储、SRS 复习调度、播报脚本编译、Kokoro/TTS 降级、SRT/VTT & Whisper `-ojf` 词级断句、三档粒度重切、手动拆句、音频提取、抖音/B站/YouTube 链接及 DASH 分类、视频瘦身与本地删除）。

---

## 6. 打包独立 macOS 应用（`RunEar.app` + `.dmg`）并启动

> 如果你只需要开发调试，可直接执行 `npm run dev`；若要与作者本机完全一致的独立双击桌面应用，请执行以下打包与安装步骤。

```bash
cd "${RUNEAR_DIR:-$HOME/Projects/runear}"

# 若此前有旧实例在运行，先关闭
pkill -f "RunEar.app/Contents/MacOS/Electron" || true
hdiutil detach "/Volumes/RunEar" -force 2>/dev/null || true
rm -rf build/dmg-staging

# 一键构建 Electron/React 并打包为独立 RunEar.app 和 .dmg
npm run package:mac

# 可选：同步安装到系统「应用程序」目录，方便 Spotlight / 程序坞直接启动
rm -rf "/Applications/RunEar.app"
cp -R "dist/RunEar.app" "/Applications/RunEar.app"
xattr -cr "/Applications/RunEar.app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "/Applications/RunEar.app"

# 启动 RunEar
open "/Applications/RunEar.app"
```

---

## 7. 端到端健康校验清单（AI Agent 必须执行并向用户汇报）

执行以下一键检查脚本，确认所有子系统均已就绪且进程正常存活：

```bash
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
echo "=== 1. CLI Tools ==="
for bin in whisper-cli yt-dlp ffmpeg ffprobe; do
  command -v "$bin" || { echo "[FAIL] missing $bin"; exit 1; }
done

echo "=== 2. Offline Models ==="
test -s "$HOME/Library/Application Support/RunEar/whisper-models/ggml-base.en.bin" && echo "[OK] Whisper ggml-base.en.bin"
test -s "$HOME/Library/Application Support/RunEar/models/kokoro-82m-v1.0-q8/model_quantized.onnx" && echo "[OK] Kokoro model_quantized.onnx"
test -s "$HOME/Library/Application Support/RunEar/models/kokoro-82m-v1.0-q8/tokenizer.json" && echo "[OK] Kokoro tokenizer.json"

echo "=== 3. Online Wordbook Hub (yldance/els-wordbooks) ==="
curl -fsSI --max-time 10 "https://cdn.jsdelivr.net/gh/yldance/els-wordbooks@main/catalog.json" >/dev/null \
  || curl -fsSI --max-time 10 "https://raw.githubusercontent.com/yldance/els-wordbooks/main/catalog.json" >/dev/null \
  && echo "[OK] Online wordbook catalog reachable (22,000+ words on-demand)"

echo "=== 4. App Bundle & Running Process ==="
test -d "/Applications/RunEar.app" && echo "[OK] /Applications/RunEar.app exists"
sleep 2
pgrep -fl "RunEar.app/Contents/MacOS/Electron" && echo "[OK] RunEar is running!"
```

全部输出 `[OK]` 后，向用户汇报：
1. 应用位置：`/Applications/RunEar.app`（及源码目录 `dist/RunEar-v0.5.2-mac-arm64.dmg`）；
2. 已预装的本地离线能力：Kokoro-82M 美式播客语音、Whisper.cpp (`base.en`) 离线词级断句、抖音/B站/YouTube 链接解析与 DASH 音画无损合流；
3. 在线词库广场（无需额外克隆）：应用已内置指向 `https://github.com/yldance/els-wordbooks` 的双源加速地址（`jsDelivr CDN` + `GitHub Raw` 兜底），打开 App 进入「词库广场」即可一键下载 22,000+ 词汇（四六级/考研/雅思/托福/BEC/互联网英语/牛津 3000）到本地 SQLite 离线使用；
4. 可选个性化设置（提示用户在 App 内「偏好设置」自行操作即可）：
   - **视频存储目录**：默认已独立存放在 `~/Library/Application Support/RunEar/media-library`（内含 `videos/`、`audio/`、`thumbs/`），可在「偏好设置」或「视频精听 → 素材库」随时改到 `~/Movies/RunEar` 或外接硬盘；
   - **Gemini API Key（可选免费）**：前往 `https://aistudio.google.com` 获取免费 Key 填入「偏好设置 → Gemini AI」，即可启用「一键中文翻译 + 连读/弱读标注 + 点词查释义入词库」；不填也能 100% 离线使用全部精听与悬浮窗功能。

---

## 8. 常见故障自愈手册（Troubleshooting）

| 现象 | 原因 | Agent 自动修复命令 |
| --- | --- | --- |
| `hdiutil: create failed - 资源忙` | macOS Spotlight 正在索引 `build/dmg-staging` 或旧卷未卸载 | `hdiutil detach "/Volumes/RunEar" -force 2>/dev/null \|\| true; sleep 2; rm -rf build/dmg-staging && npm run package:mac` |
| `brew install` 卡住不动 | 新版 Homebrew 触发交互确认 `[y/n]` | 设置 `export HOMEBREW_ASK=""` 并用 `printf "y\n" \| brew install <pkg>` |
| 双击提示“RunEar.app 已损坏” | macOS Gatekeeper 隔离属性（未公证的个人开源应用） | `xattr -cr "/Applications/RunEar.app"` |
| Intel Mac 上找不到 `whisper-cli` / `ffmpeg` | Intel Mac 的 Homebrew 路径在 `/usr/local/bin` 而非 `/opt/homebrew/bin` | 代码已同时探测 `/opt/homebrew/bin` 和 `/usr/local/bin`，确保终端 `PATH` 包含两者即可 |
| YouTube 链接下载超时 | 网络环境无法直连 YouTube | RunEar 会自动读取 macOS 系统代理（Clash / Surge 等），开启系统代理后重试即可 |
| 某视频需要账号登录态（如受限 B站/抖音视频） | 平台风控限制游客访问 | 抖音默认由内置 Chromium 免 Cookie 解析；若个别视频仍需登录，在链接导入框展开「高级选项」选择本机 `Chrome` / `Edge` Cookie 即可 |
| 修改代码后想重新更新桌面版 | 旧进程仍在占用 `.app` | `pkill -f "RunEar.app/Contents/MacOS/Electron" \|\| true` 后重新执行第 6 步 |
