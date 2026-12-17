# Lantern 🏮

**局域网设备发现与监控面板**

Lantern 是一款自托管的 Web 应用，可以自动扫描、识别并监控局域网内的所有设备。相当于一个自带现代 UI 的网络资产清单工具。

![封面图](frontend/public/favicon.jpg)

> **💡 平台支持说明**
> - **Windows**：全功能支持（含开箱即用便携包、SMB 挂载浏览、WMI 远程监控）。
> - **Linux / Docker**：核心功能全支持（Go/Python/原生扫描、SSH/SNMP 监控、服务集成、本地文件浏览、Web 本机终端、媒体缩略图/RTSP）；仅 WMI 与 Windows UNC SMB 浏览依赖 Windows 环境。详见 [DEPLOY_LINUX.md](DEPLOY_LINUX.md)。

## 功能特性

🔍 **设备发现** — 通过 ARP、ICMP Ping 扫描以及高性能 Go 并发扫描器，自动发现局域网内所有在线设备。

🏷️ **智能识别** — 综合多种技术识别设备厂商、类型和操作系统：
- MAC OUI 数据库（200+ 厂商）
- ICMP TTL 操作系统指纹
- SNMP 探测（sysDescr/sysName）
- HTTP 标题/响应头抓取
- SSDP/UPnP 发现
- mDNS 服务发现
- NetBIOS 名称解析
- Nmap 集成（可选）

📊 **实时仪表盘** — 在线/离线状态、设备类型分布、操作系统占比、最近活动日志一目了然。

🔔 **通知推送** — 新设备上线、离线状态变化、新开放端口等事件支持 Webhook 和 Web Push 推送。

🔌 **端口扫描** — 内置 50+ 常见服务端口，支持自定义端口配置。

📁 **SMB 文件浏览器** — 在浏览器中浏览、上传、下载、重命名和删除 NAS/SMB 共享文件。

⬇️ **Aria2 集成** — 通过 Web UI 管理 Aria2 下载任务。

🎬 **蜜柑 RSS** — 浏览蜜柑计划订阅的番剧种子，支持一键推送到 qBittorrent。

💻 **本机 Web 终端** — 浏览器内通过 xterm.js + node-pty 访问宿主机 Shell（受独立 `STORAGE_KEY` 安全保护）。

🖼️ **媒体浏览器** — SMB 共享中的图片、视频、音频文件的缩略图预览。

## 项目架构

```
lantern/
├── backend/          # Node.js 后端 (Express + sql.js)
│   ├── src/          # 服务端源码
│   │   ├── routes/   # API 路由
│   │   ├── auth.js   # JWT 认证
│   │   ├── discover.js   # LAN 扫描逻辑
│   │   ├── db.js     # SQLite 数据库层
│   │   ├── smb.js    # SMB 客户端
│   │   ├── monitoring.js # SSH/WMI/SNMP 监控
│   │   ├── notifier.js   # WebPush + webhook
│   │   └── ...
│   └── data/         # 运行时数据
├── frontend/         # 前端 (React + Vite + TypeScript + Tailwind)
│   ├── src/          # React 组件、页面、状态管理
│   └── dist/         # 生产构建产物
├── scanner/          # Go 网络扫描器
│   ├── discovery/    # ARP, ICMP, mDNS, SSDP, 端口扫描
│   ├── identify/     # 设备指纹融合识别
│   ├── model/        # 数据结构
│   ├── oui/          # MAC OUI 查询
│   └── main.go       # CLI 入口
├── runtime/          # 内置运行环境（已 gitignore）
├── mikan_scanner.py  # 蜜柑 RSS 扫描器
└── build.ps1         # 构建脚本
```

## 下载与安装（普通用户）

### Windows 便携版
1. 前往 [Releases](https://github.com/lsaa4/Lantern/releases) 下载最新的 `lantern-portable-win-vX.Y.Z.zip`
2. 解压到任意目录
3. 双击 `start.bat` 启动
4. 控制台会打印登录密钥（`Login Key`）和存储密钥（`Storage Key`）
5. 浏览器打开 http://localhost:5173 ，粘贴登录密钥即可使用

> 便携包已内置 Node.js、ffmpeg、Python，无需额外安装任何依赖。
> 如需更丰富的操作系统指纹识别，可额外安装 [Nmap](https://nmap.org/) 并加入 PATH。

### Linux / Docker 部署
支持 Docker Compose 一键部署或 Linux 原生直接运行（详见 [DEPLOY_LINUX.md](DEPLOY_LINUX.md)）：

```bash
# Docker Compose（推荐，支持 amd64 / arm64）
docker compose up -d --build
docker compose logs -f lantern

# 或 Linux 原生运行（使用 lantern-linux-docker-vX.Y.Z.tar.gz）
tar -xzf lantern-linux-docker-vX.Y.Z.tar.gz
cd lantern-linux-docker
chmod +x start.sh && ./start.sh
```

## 快速开始（开发者）

### 前置依赖

- **Node.js** >= 18
- **Go** >= 1.22（可选，用于 Go 扫描器）
- **Python** 3.x（可选，用于蜜柑 RSS 扫描器）
- 支持 Windows、macOS、Linux

### 安装与运行

```bash
# 1. 安装后端依赖
cd backend
npm install

# 2. 安装前端依赖
cd ../frontend
npm install

# 3. 启动开发模式
cd ..
npm run dev
# 后端启动在 http://localhost:3001
# 前端启动在 http://localhost:5173
```

### 构建生产版本

```bash
npm run build:frontend
# 然后启动后端（会自带开发好的前端页面）：
cd backend
npm start
```

### 编译 Go 扫描器

```bash
cd scanner
go build -o scanner.exe main.go
```

将编译好的 `scanner.exe` 复制到 `backend/bin/` 目录。

## 首次登录

1. 打开浏览器访问 http://localhost:5173
2. 后端首次运行时会在终端输出随机生成的登录密钥
3. 输入该密钥即可登录

> 所有密钥都会在首次运行时自动生成在 `backend/data/` 目录，你也可以在管理界面中重新生成（仅限 localhost 访问）。

## 配置说明

所有设置均可在 Web 管理界面中配置：

| 配置项 | 说明 |
|--------|------|
| `scan.subnets` | 扫描的子网 CIDR（例如 `["192.168.1.0/24"]`） |
| `scan.interval` | 自动扫描间隔（秒），设为 0 关闭 |
| `scan.exclude_ips` | 跳过的 IP 地址 |
| `scan.exclude_macs` | 跳过的 MAC 地址 |
| `scan.engine` | 扫描引擎：`go`、`native`、`python` |
| `identify.snmp` | 启用 SNMP 指纹识别 |
| `identify.mdns` | 启用 mDNS 发现 |
| `identify.ssdp` | 启用 SSDP/UPnP 发现 |
| `identify.nmap` | 启用 Nmap 系统探测 |
| `notify.webhook_url` | 设备事件通知的 Webhook 地址 |

## 技术栈

- **后端：** Node.js、Express、sql.js（SQLite）
- **前端：** React 19、TypeScript、Vite、Tailwind CSS、HeroUI
- **扫描器：** Go（goroutine 并发扫描）
- **数据存储：** SQLite（单文件，无需额外服务）
- **网络协议：** ARP、ICMP、SNMP、mDNS、SSDP/UPnP、NetBIOS、SMB/CIFS

## 安全说明

- 🔑 **所有密钥均在首次运行时本地自动生成**，绝无硬编码
- 🏠 **密钥查看接口限制为仅 localhost 可访问**
- 🔐 **SMB 分享和监控凭据使用 AES-256-GCM 加密存储**
- 🚦 **登录接口有速率限制（15 分钟内 10 次尝试）**
- 🌐 **纯本地运行，不依赖任何云服务**

## 开源协议

MIT

---

<p align="center">
  <a href="https://github.com/lsaa4/Lantern">GitHub</a>
</p>
