# Changelog

## [1.5.0] - 2026-12-17

全栈 Bug 审计与安全加固版本，并正式提供 Linux / Docker 部署方案。

### 新增
- **Linux / Docker 部署支持**：新增多阶段 `Dockerfile`、`docker-compose.yml`、`.dockerignore`、`start.sh`、`DEPLOY_LINUX.md` 及 `scripts/package-linux.ps1` 打包脚本，支持 Docker Compose 一键部署（amd64/arm64）与 Linux 原生部署。
- **本机终端存储密钥门禁**：WebSocket `/api/terminal` 强制校验 `STORAGE_KEY`（`storage` scope）并校验 `Origin`，前端提供存储密钥解锁界面，彻底堵住普通登录令牌提权风险。
- **Aria2 无状态连接测试**：新增 `POST /api/aria2/test`，测试未保存的连接不再污染数据库。

### 修复与安全加固
- **数据库与凭据**：修复重启时反复清空 `monitoring_config` 凭据的迁移漏洞；修复 `sql.js` Statement 泄漏；屏蔽 `GET /settings`、`/export`、`/qb-credentials`、`/monitoring-config` 中的明文密文泄漏；统一加强 AES-256-GCM 认证标签校验。
- **认证与防 SSRF**：修复登录限流双重计数与跨 scope 重置、常量时间密钥比较、DNS 重绑定校验；集中封装 `net-guard.js` 拦截云元数据 / 非法协议 / 代理路径穿越，移除 Mikan 禁用 TLS 校验并限制种子下载域名白名单。
- **文件浏览、SMB 与媒体**：修复 SMB `401` 误触发主站登出（改为 `409`）、挂载跨路由 404、中文文件名缩略图失败、大文件预览 OOM 与危险盘符/系统目录保护；修复 FFmpeg RTSP 转流浏览器兼容性与 stderr 阻塞、`/api/media/sprite-img` 404、`time=0` 失效及流中止清理。
- **监控与服务发现**：修复 SNMP `subtree` 参数错误导致崩溃、SSH Linux/macOS `df` 解析、WMI 远端主机名与运行时间解析；修复服务发现覆盖自增 ID 导致 qBittorrent 凭据丢失的问题；完善 Jellyfin / Emby 区分与离线通知。
- **Go 扫描器与脚本**：消除 `d.Hostname` 并发竞态；修复 Windows `sendARP` 字节序与 `/32` 掩码溢出的 OOM；重写跨平台 ARP/ICMP/mDNS/SSDP/NetBIOS 探测；修复 Python 扫描器与诊断脚本的中文 Windows 输出解析；修复 `run.ps1` 只读 `$PID` 报错、`start.bat` 弃用 `wmic` 及打包脚本 PS 5.1 兼容性。
- **前端体验**：修复 Dashboard 筛选联动、设备列表多选/排序、自定义服务 `api_paths` 双重序列化、主题编辑器色相转换与保存覆盖、个性化实时预览、AList 登录后 401 循环、Aria2 分页与弹窗、qBittorrent 状态映射与蜜柑剧集匹配。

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
- 实时仪表盘、通知推送（Webhook）
- 端口扫描、SMB 文件浏览器、Aria2 集成
- 蜜柑 RSS、Web 终端、媒体浏览器
