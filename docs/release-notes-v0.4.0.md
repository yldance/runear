# RunEar（润耳）v0.4.0 — 美式播客主播团 + 分组推进 + 艾宾浩斯每日复习

> **Listen quietly, run smoothly.（悄悄磨耳，丝滑起飞）**

## 本版核心升级（涵盖 v0.2.0 ~ v0.4.0）
- **在线开源词库广场（22,348 词）**：内置「词库广场」，一键下载四六级 / 考研 / 雅思 / 托福 / BEC / 互联网技术 / 牛津 3000 共 8 套开源词书（托管于 [yldance/els-wordbooks](https://github.com/yldance/els-wordbooks)，不增大安装包体积）。
- **美式播客主播团 & 自然人声大升级**：
  - 升级 **96kbps 高清音频** + **TTS 原生神经语速**，消除浏览器前端变速产生的机械电音感；
  - 精选 8 位美式播客主播（`Ava / Andrew / Emma / Brian / Jenny / Steffan / Guy / Aria`），设置页支持 **🔊 一键试听** 与 **美式主播自动轮换**；
  - 默认开启 **单字真人母语词典录音**，并支持可选自填 Key 切换 **OpenAI 顶配播客语音**（`gpt-4o-mini-tts`）。
- **词书自动分组 & 艾宾浩斯「今日到期复习」**：
  - 大词书按每组词数自动划分「第 1 组 / 第 2 组 …」，自动记忆每本词书进度，主控台与悬浮窗均支持一键切「上一组 / 下一组」；
  - 听过的词按 `1天 → 3天 → 7天 → 15天 → 30天` 自动排期，首页一键开启「今日到期复习」。

## 安装方式（macOS Apple Silicon）
1. 下载附件 `RunEar-v0.4.0-mac-arm64.dmg`（106 MB）。
2. 双击打开，将 `RunEar.app` 拖进 `Applications`（应用程序）。
3. 首次打开若 macOS 提示未公证/已损坏，请在终端运行一次放行命令即可正常使用：
   ```bash
   xattr -cr "/Applications/RunEar.app"
   ```
