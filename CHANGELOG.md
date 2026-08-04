# Changelog

## [1.3.0] - 2026-07-27

首个 GitHub Release 便携版。

### 新增
- 全量便携包 `lantern-portable-win-v1.3.0.zip`，解压即用，无需安装 Node.js / Python / ffmpeg。
- 打包脚本 `scripts/fetch-runtime.ps1` 与 `scripts/package.ps1`，CI 与本地可复现构建。
- GitHub Actions release workflow，打 `v*` tag 自动构建并发布。
- `VERSION` 文件与 `/api/health` 版本号暴露。

### 修复
- `start.bat` 中 `node.exe` 路径修正为 `runtime\node.exe`，便携包可直接启动。

### 已包含功能
- 设备发现（ARP / ICMP / Go 并发扫描器）
- 智能识别（MAC OUI / TTL / SNMP / mDNS / SSDP / NetBIOS / Nmap）
- 实时仪表盘、通知推送（Webhook + Web Push）
- 端口扫描、SMB 文件浏览器、Aria2 集成
- 蜜柑 RSS、Web 终端、媒体浏览器
