# Lantern Linux / Docker 部署指南

本部署包同时支持 **Docker Compose 一键部署（推荐）** 和 **Linux 原生 Node.js 直接运行**。

---

## 方式一：Docker Compose 部署（推荐，支持 amd64 / arm64）

### 前置条件
- Linux 服务器已安装 Docker 与 Docker Compose v2（`docker compose`）

### 启动步骤
```bash
# 1. 解压部署包
tar -xzf lantern-linux-docker-v1.5.0.tar.gz
cd lantern-linux-docker

# 2. 构建并后台启动（首次会自动编译多架构 Go 扫描器、前端和后端依赖）
docker compose up -d --build

# 3. 查看首次生成的登录密钥（Login Key）与存储密钥（Storage Key）
docker compose logs -f lantern
```

### 访问方式
- 浏览器打开：`http://<服务器IP>:5173`
- 输入日志中打印的 **Login Key** 登录主面板
- 访问「本地设备 → 存储浏览」或「本机终端」时，输入 **Storage Key**（位于 `./data/.storage_key`）

### 数据持久化
- 数据库、加密密钥与日志自动保存在当前目录的 `./data/`（挂载至容器 `/app/backend/data`）。
- 升级时只需替换代码后执行 `docker compose up -d --build`，`./data/` 中的数据不会丢失。

### 网络模式说明
- `docker-compose.yml` 默认使用 `network_mode: host` + `NET_RAW`/`NET_ADMIN`，使容器可以直接读取宿主机局域网 ARP 邻居表并收发 mDNS / SSDP 组播包。
- 若需修改监听端口，修改 `docker-compose.yml` 中 `environment` 的 `PORT=5173`。

---

## 方式二：Linux 原生直接运行（无需 Docker）

部署包内已预构建好：
- `frontend/dist/`（前端静态产物）
- `backend/bin/scanner`（Linux x86_64 Go 高速扫描器）

### 前置条件
- Node.js >= 18（推荐 20 LTS），以及编译 `node-pty` 所需的 `build-essential`、`python3`
- 可选推荐：`ffmpeg`（视频缩略图/RTSP）、`iputils-ping`、`iproute2`、`dnsutils`、`nmap`

```bash
# Debian / Ubuntu 安装运行依赖示例
sudo apt-get update
sudo apt-get install -y nodejs npm python3 build-essential ffmpeg iputils-ping iproute2 dnsutils
```

### 启动步骤
```bash
tar -xzf lantern-linux-docker-v1.5.0.tar.gz
cd lantern-linux-docker
chmod +x start.sh backend/bin/scanner
./start.sh
```

> 指定自定义端口：`PORT=8080 ./start.sh`

### 配置 systemd 守护进程（可选）
```ini
[Unit]
Description=Lantern LAN Discovery & Monitoring
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/lantern-linux-docker
Environment=PORT=5173
ExecStart=/usr/bin/node /opt/lantern-linux-docker/backend/src/index.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

---

## 平台功能差异说明
- **全功能支持**：Go/Python/原生局域网扫描、设备指纹识别、SSH/SNMP 硬件监控、自托管服务发现（qBittorrent / Aria2 / AList / Jellyfin / Emby 等）、自定义服务与 API 调试器、蜜柑计划 RSS、本地文件浏览器、Web 本机终端、媒体缩略图/RTSP 转流。
- **仅 Windows 支持**：WMI 远程 Windows 监控、基于 Windows UNC 的 SMB 挂载浏览（Linux 端接口会友好提示平台限制，不影响其他功能）。
