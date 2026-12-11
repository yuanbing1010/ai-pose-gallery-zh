# VPS 连接与运维总表（GCP / 腾讯云 / Oracle Cloud）

本文档记录项目及周边自建服务所在全部 **4 台在线 VPS** 的 SSH 连接方式、别名配置、服务布局与常用运维命令，方便任意新会话或 AI 编码代理随时免密直连与排查。

> 安全约定：本文档会被 Git 跟踪，**严禁在文档中写入 API Key 明文、SSH 密码、Cookie 或 SSH 私钥正文**；相关密钥与密码分别保存在本机 `.dev.vars`、本机 `.env.vps`（Git 忽略）、Cloudflare Worker Secret（`MUSE_API_KEY`）以及各 VPS 对应服务的 `.env` / `config.yaml`。

## 0. 全部 VPS 速查表（均已配置 `~/.ssh/oci_vps` 免密登录）

本机 `~/.ssh/config` 已配置如下别名（私钥统一位于 `~/.ssh/oci_vps`，Windows PowerShell 对应 `"$env:USERPROFILE\.ssh\oci_vps"`），任意新会话可直接执行 `ssh -o BatchMode=yes <别名> "..."`：

| SSH 别名 | 云厂商 / 地域 | 公网 IP | 主机名 | SSH 用户 | 主要服务与域名 |
| --- | --- | --- | --- | --- | --- |
| `gcp-tokyo` | GCP（东京） | `34.84.121.143` | `gcp` | `oci-vps-2026` | `muse2api` (`muse.geminirun.com`)、`colab-gpu-studio` (`colab.geminirun.com`)、`dreamina-bridge` (`dreamina.geminirun.com`) |
| `tencent-tokyo` | 腾讯云（东京） | `43.167.192.126` | `VM-0-13-ubuntu` | `ubuntu` | `grok2api` + `warp` (`grok.geminirun.com`) |
| `oci-cpa` | Oracle Cloud（春川） | `168.110.113.12` | `instance-20260511-2139` | `ubuntu` | Nginx 反代 `cpa/ctm/grok/keeper.952723333.xyz` |
| `oci-nexusdock` | Oracle Cloud（春川） | `168.107.10.244` | `helper-ssh-fix` | `ubuntu` | `/opt/agentdock` · `nexusdock` (`nexusdock.9527233.best`) |

---

## 1. GCP 东京 VPS（`gcp-tokyo`）

| 项目 | 值 |
| --- | --- |
| 云厂商 / 地域 | Google Cloud Platform（东京） |
| 主机名 | `gcp` |
| 公网 IP | `34.84.121.143` |
| 操作系统 | `Debian GNU/Linux 13 (trixie)` |
| 规格 | 2 vCPU / 3.8 GiB 内存 + 2.0 GiB Swap |
| SSH 用户名 | `oci-vps-2026` |
| 本地私钥路径（通用 / Windows） | `~/.ssh/oci_vps`（PowerShell：`"$env:USERPROFILE\.ssh\oci_vps"`） |
| `sudo` 权限 | 支持免密或当前用户提权执行容器/Nginx 命令 |

### 快速连接命令（Windows PowerShell / CMD）

```powershell
# 推荐：使用 ~/.ssh/config 别名
ssh gcp-tokyo

# 或显式指定私钥
ssh -i "$env:USERPROFILE\.ssh\oci_vps" oci-vps-2026@34.84.121.143
```

非交互探活或超时保护连接：

```powershell
ssh -o ConnectTimeout=8 -o BatchMode=yes gcp-tokyo "hostname && sudo docker ps"
```

---

## 2. 已部署服务与域名信息

### 2.1 `muse2api`（Muse 生图网关）

| 项目 | 说明 |
| --- | --- |
| 服务名称 | `muse2api`（基于 `czg86389-hub/muse2api`） |
| 部署目录 | `/opt/muse2api`（`docker-compose.yml` + `docker-compose.override.yml` + `.env`） |
| 持久化数据目录 | `/opt/muse2api/data`（账号 Cookie、媒体缓存、任务状态） |
| Docker 容器 | `muse2api`（镜像 `muse2api:latest`），仅本机监听 `127.0.0.1:18610->18610/tcp` |
| 公网域名 | `https://muse.geminirun.com` |
| API Base URL | `https://muse.geminirun.com/v1` |
| DNS 解析 | Cloudflare `A` 记录：`muse.geminirun.com` → `34.84.121.143`（`proxied: false`，灰度仅 DNS 直连） |
| 反向代理与证书 | `/etc/nginx/sites-available/muse.geminirun.com`（软链至 `sites-enabled`）+ Let's Encrypt Certbot HTTPS |
| 管理面板 | `https://muse.geminirun.com/admin`（使用 `muse2api` 访问密钥登录，查看账号 Cookie 保活状态与队列任务） |

### 2.2 `colab-gpu-studio`（Colab GPU ComfyUI 控制台）

| 项目 | 说明 |
| --- | --- |
| 服务名称 | `colab-gpu-studio`（基于 `TizenryA/colab-gpu-studio` `v0.3.1`） |
| 部署目录 | `/opt/colab-gpu-studio`（`docker-compose.yml` + `.env`） |
| 持久化数据卷 | Docker 命名卷 `colab-gpu-studio_studio-data`（挂载到容器 `/data`，含 SQLite `studio.db`，**切勿执行 `docker compose down -v`**） |
| Docker 容器 | `colab-gpu-studio-api-1`（监听 `127.0.0.1:8788->8788/tcp`）、`colab-gpu-studio-worker-1`、`colab-gpu-studio-watchdog-1` |
| 预定域名 | `https://colab.geminirun.com`（Cloudflare `A` 记录 `proxied: false`，Nginx 反代 `/etc/nginx/sites-available/colab.geminirun.com` + Let's Encrypt Certbot HTTPS 已启用） |
| 登录与密钥来源 | 登录密码（`STUDIO_PASSWORD`）与加密密钥（`ENCRYPTION_KEY`、`SESSION_SECRET`）保存在 VPS `/opt/colab-gpu-studio/.env`；已配置 `GPU_REAL_ENABLED=1`、`GPU_STORAGE=drive` 与预算保护配额（见 `.env`） |

### 2.3 `dreamina-bridge`（即梦桥接）

| 项目 | 说明 |
| --- | --- |
| 部署目录 | `/opt/dreamina-bridge` |
| Docker 容器 | `dreamina-bridge`（监听 `127.0.0.1:8790->8790/tcp`） |
| 反向代理与域名 | `/etc/nginx/sites-available/dreamina.geminirun.com`（`https://dreamina.geminirun.com`） |
| 能力与持久化 | 生图走 Chromium CDP（`/data/profile`）；生视频（`/v1/videos/generations`、`/v1/videos/download`）走容器内置官方 `dreamina-canvas` CLI（OAuth 凭据持久化在 `/data/cli-home`） |

### 与本站 (`ai-pose-gallery-zh`) 的对接位置

- **供应商凭证**：D1 `suppliers` 表中 `sup_muse`（`Muse官方`），接口地址 `https://muse.geminirun.com/v1`，密钥引用 `env:MUSE_API_KEY`（脱敏显示 `m2a_***f17b`）。
- **默认渠道**：D1 `provider_channels` 表中 `ch_muse_default`，绑定画笔 `prof_muse_default`，默认走异步任务模式 `muse_tasks`（`POST /v1/images/tasks` + 轮询 `GET /v1/images/tasks/{task_id}`）。
- **密钥来源**：
  - 线上 Worker：Cloudflare Worker Secret `MUSE_API_KEY`
  - 本地 `pnpm dev`：仓库根目录 `.dev.vars` 中的 `MUSE_API_KEY`
  - VPS 上游：`/opt/muse2api/.env`

---

## 3. 常用排查与运维命令

```bash
# 1. 查看容器状态与实时日志
cd /opt/muse2api
sudo docker ps
sudo docker compose logs --tail=100 -f

# 2. 重启 muse2api 容器
cd /opt/muse2api && sudo docker compose restart

# 3. 检查服务就绪状态（无需密钥）与账号状态（需 Bearer Key）
curl -sS https://muse.geminirun.com/healthz
curl -sS https://muse.geminirun.com/readyz

# 从 .env 读取密钥验证 /admin/status
KEY=$(grep -E '^MUSE2API_API_KEY=' /opt/muse2api/.env | cut -d= -f2-)
curl -sS -H "Authorization: Bearer $KEY" https://muse.geminirun.com/admin/status

# 4. 检查 Nginx 配置与证书续期状态
sudo nginx -t
sudo systemctl status nginx --no-pager
sudo certbot certificates

# 5. 拉取 muse2api 上游更新并重建容器
cd /opt/muse2api
git pull
sudo docker compose up -d --build

# 6. colab-gpu-studio 常用运维（日志 / 重启 / 更新，切勿带 -v 删除数据卷）
cd /opt/colab-gpu-studio
sudo docker compose ps
sudo docker compose logs --tail=100 -f api worker watchdog
sudo docker compose restart
curl -fsS http://127.0.0.1:8788/api/health
```

---

## 4. 腾讯云东京 VPS

### 4.1 服务器与 SSH 连接信息

| 项目 | 值 |
| --- | --- |
| 云厂商 / 地域 | 腾讯云（东京） |
| 主机名 | `VM-0-13-ubuntu` |
| 公网 IP | `43.167.192.126` |
| 操作系统 | `Ubuntu 24.04.4 LTS`（内核 `6.8.0-138-generic x86_64`） |
| 规格 | 2 vCPU（Intel Xeon Platinum 8255C @ 2.50GHz）/ 1.9 GiB 内存 + 1.9 GiB Swap / 40 GiB 磁盘 |
| SSH 用户名 | `ubuntu` |
| 认证方式 | SSH 公钥免密登录（已部署 `~/.ssh/oci_vps.pub`，别名 `tencent-tokyo`）；原登录密码保留在本机 Git 忽略文件 `.env.vps` 中的 `TENCENT_TOKYO_VPS_PASSWORD` 作备用 |
| `sudo` 权限 | 支持免密 `sudo` |
| 基础运行环境 | Docker `29.10.1` + Docker Compose `v5.8.1` + Nginx `1.24.0` + Certbot `2.9.0`（`ufw` 当前为 `inactive`，端口放行由腾讯云防火墙/安全组控制） |

#### 快速连接命令（Windows PowerShell / CMD）

```powershell
# 推荐：使用 ~/.ssh/config 别名（免密）
ssh tencent-tokyo

# 非交互探活
ssh -o ConnectTimeout=8 -o BatchMode=yes tencent-tokyo "hostname && sudo docker ps"
```

### 4.2 已部署服务：`grok2api`

| 项目 | 说明 |
| --- | --- |
| 服务名称 | `grok2api`（基于 `chenyme/grok2api`） |
| 部署目录 | `/opt/grok2api`（`docker-compose.yml` + `docker-compose.override.yml` + `.env` + `config.yaml`） |
| 持久化数据卷 | Docker 命名卷 `grok2api_grok2api-data`（挂载 `/app/data`，含 SQLite `backend.db` 与媒体目录）、`grok2api_quality_guard_state` 与 `grok2api_warp-data`（**切勿执行 `docker compose down -v`**） |
| Docker 容器 | `grok2api`（`ghcr.io/chenyme/grok2api:latest`，仅本机监听 `127.0.0.1:8000->8000/tcp`）、`warp`（`caomingjun/warp:latest`，仅本机监听 `127.0.0.1:1080->1080/tcp`，容器内出口代理地址 `socks5://warp:1080`） |
| 公网域名与 API | `https://grok.geminirun.com`（管理面板与 `/v1/*` 接口同域；健康检查 `/healthz`；`config.yaml` 已开启 `auth.secureCookies: true` 与 `server.trustedProxies`） |
| DNS 解析 | Cloudflare `A` 记录：`grok.geminirun.com` → `43.167.192.126`（`proxied: false`，TTL `120`，仅 DNS 直连） |
| 反向代理与证书 | `/etc/nginx/sites-available/grok.geminirun.com`（软链至 `sites-enabled`，已关闭 `proxy_buffering` 以支持 SSE/WebSocket，`client_max_body_size 36m`）+ Let's Encrypt Certbot HTTPS |
| 密钥与初始管理员 | `jwtSecret`、`credentialEncryptionKey` 与 `bootstrapAdmin` 保存在 VPS `/opt/grok2api/config.yaml`（权限 `600`）；初始管理员凭据同步备份在本机 Git 忽略文件 `.env.vps`（`GROK2API_ADMIN_USER` / `GROK2API_ADMIN_PASSWORD`）。**首次登录后请修改密码，并按官方建议从 `config.yaml` 删除 `bootstrapAdmin`；写入账号后切勿更换 `credentialEncryptionKey`** |

### 4.3 常用运维命令

```bash
# 1. 查看容器状态与实时日志
cd /opt/grok2api
sudo docker compose ps
sudo docker compose logs --tail=100 -f grok2api

# 2. 健康检查与证书状态
curl -fsS https://grok.geminirun.com/healthz
sudo nginx -t && sudo certbot certificates

# 3. 重启服务
cd /opt/grok2api && sudo docker compose restart

# 4. 拉取最新镜像并升级（保留数据卷）
cd /opt/grok2api
git pull
sudo docker compose pull
sudo docker compose up -d
```

---

## 5. Oracle Cloud 春川 VPS

### 5.1 `oci-cpa`（`168.110.113.12`）

| 项目 | 值 |
| --- | --- |
| 云厂商 / 地域 | Oracle Cloud（春川） |
| 主机名 | `instance-20260511-2139` |
| 公网 IP | `168.110.113.12` |
| 操作系统 | `Ubuntu 24.04.4 LTS`（2 vCPU / 954 MiB 内存 + 1.0 GiB Swap） |
| SSH 用户名与认证 | `ubuntu` + `~/.ssh/oci_vps`（别名 `oci-cpa`） |
| Nginx 站点 | `cpa.952723333.xyz`（`127.0.0.1:8317`）、`ctm.952723333.xyz`（`8000`）、`grok.952723333.xyz`（`8001`）、`keeper.952723333.xyz`（`8080`） |

```powershell
ssh -o ConnectTimeout=8 -o BatchMode=yes oci-cpa "hostname && sudo docker ps -a && sudo systemctl status nginx --no-pager"
```

### 5.2 `oci-nexusdock`（`168.107.10.244`）

| 项目 | 值 |
| --- | --- |
| 云厂商 / 地域 | Oracle Cloud（春川） |
| 主机名 | `helper-ssh-fix` |
| 公网 IP | `168.107.10.244` |
| 操作系统 | `Ubuntu 24.04.4 LTS`（2 vCPU / 954 MiB 内存） |
| SSH 用户名与认证 | `ubuntu` + `~/.ssh/oci_vps`（别名 `oci-nexusdock`） |
| 已部署服务 | `/opt/agentdock` · Docker 容器 `nexusdock`（`127.0.0.1:18777->18777/tcp`），Nginx 站点 `nexusdock.9527233.best` |

```powershell
ssh -o ConnectTimeout=8 -o BatchMode=yes oci-nexusdock "hostname && sudo docker ps"
```
