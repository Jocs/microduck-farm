# Workers 发布与回退手册

## 服务边界

| 环境 | 地址 | Worker | Wrangler 选择 |
|---|---|---|---|
| 生产 | [microduckfarm.dev](https://microduckfarm.dev) | `microduck-farm` | `--env ""` |
| 预览 | [preview.microduckfarm.dev](https://preview.microduckfarm.dev) | `microduck-farm-preview` | `--env preview` |
| 回环 | [127.0.0.1:8787](http://127.0.0.1:8787/) | 本地 workerd，仅监听回环 | `pnpm preview` |

### 当前线上版本

[PR #1](https://github.com/Jocs/microduck-farm/pull/1) 合并到 `167ba43`。官网和控制台共用参照 kissqy V377 装配比例的 3D 模型，包含 14 个活动关节。模拟坐下用时 2 秒，起身用时 1 秒。[起坐分解图](evidence/iterations/microduck-v377-sit-stand.webp)展示了躯干位移和足部支撑的变化。本次仅验证模拟动作，实机运动写入保持关闭。

版本 0.1.0，协议 v1。预览和生产的[构建摘要和发布归档](evidence/release-check.json)一致，各自承接 [100% 流量](evidence/current-traffic.json)。保留上一版模型和 9 个旧版脚本及样式文件，供尚未刷新的页面加载。

| 环境 | UTC | 部署 ID | Worker 版本 ID |
|---|---|---|---|
| [预览](https://preview.microduckfarm.dev) | 2026-12-26 11:19:27 | `07c2c36f-eee2-4134-8059-cf550d7d2213` | `6db7131d-0c42-4cca-b813-6eb4872ad1aa` |
| [生产](https://microduckfarm.dev) | 2026-12-26 11:20:47 | `56d3382a-6a5c-46dd-bd3a-bf9df4b86710` | `d979f88d-90d5-49a0-8a6b-389650826a57` |

[预览](evidence/http-preview.json)和[生产](evidence/http-production.json)各核对 51 个静态文件，TLS、WebSocket、模拟遥测和沙盒清理检查均通过。两套环境各通过 8 项 Chromium 和 WebKit 测试，覆盖首页跟随、起坐、踢球、关节反馈和快速恢复。切换初期新模型曾短暂返回 404，随后两个域名均返回与构建一致的模型。需要回退时，按[回退步骤](#回退与数据)复核上一生产版本 `60f0218f-411e-41dc-9172-d24e795abac1`。详见[部署历史](evidence/deployments.json)。

### 上一版导航和品牌

官网和使用指南的页眉将 GitHub 放在控制台入口左侧，窄屏使用 GitHub 图标。页脚合并社区声明、隐私、许可证、GitHub 和语言切换。首页的十个常见问题统一排列，简体中文、繁体中文、英语及控制台文案统一采用 Microduck。健康接口的产品名称同步更新。

本轮代码提交为 `cf2522e`，版本 0.1.0，协议 v1。预览和生产的[归档与构建摘要](https://github.com/Jocs/microduck-farm/blob/090f166/docs/evidence/release-check.json)一致，两套环境均承接 [100% 流量](https://github.com/Jocs/microduck-farm/blob/090f166/docs/evidence/current-traffic.json)。

| 环境 | UTC | 部署 ID | Worker 版本 ID |
|---|---|---|---|
| [预览](https://preview.microduckfarm.dev) | 2026-12-23 02:50:44 | `fb5cbd34-65cb-41d1-aa5d-5f15006d9bee` | `0335ac35-81a5-43a7-9fcd-0ff6d19b7893` |
| [生产](https://microduckfarm.dev) | 2026-12-23 02:52:15 | `a418d660-df72-4093-8ab6-e1abc5f9b5e3` | `60f0218f-411e-41dc-9172-d24e795abac1` |

构建、类型检查、32 项单元测试及本地导航回归均通过。预览和生产分别通过 8 项 Chromium、WebKit 浏览器测试，以及 49 个静态文件、HTTPS、WebSocket 和模拟沙盒清理的逐项校验。查看[预览 HTTP 验收](https://github.com/Jocs/microduck-farm/blob/090f166/docs/evidence/http-preview.json)、[生产 HTTP 验收](https://github.com/Jocs/microduck-farm/blob/090f166/docs/evidence/http-production.json)和[部署历史](evidence/deployments.json)。若需要恢复上一版，可使用生产版本 `be91bb5b-acb7-423b-8b03-2e5bf2b11347`，按[回退步骤](#回退与数据)复核。

### 上一版首页与共享玩法

首页从 [Pip 找球](https://microduckfarm.dev/#demo)引向[模拟交接](https://microduckfarm.dev/#share)，再介绍农场、双鸭合唱和三种[上手方式](https://microduckfarm.dev/#start)。[十个常见问题](https://microduckfarm.dev/#faq)可从独立链接直接展开。首屏明确说明实机操控尚未开放，兼容性区域列出目标硬件和安装包的可用状态。英语、简体中文和繁体中文沿用页脚语言菜单。

本次以生产版本 `9c6d14f2-e713-49fe-adca-e53f700fcc8c` 为基线。控制台仅补充邀请期限和授权说明，并沿用与官网共用的玩法译名。两套环境的 Worker、协议和配置都与各自的上一版一致，主分支其他控制逻辑未随本次发布。版本 0.1.0，协议 v1。预览与生产的[构建和归档](https://github.com/Jocs/microduck-farm/blob/0e6935f/docs/evidence/release-check.json)一致，两个环境的最终版本分别承接 [100% 流量](https://github.com/Jocs/microduck-farm/blob/0e6935f/docs/evidence/current-traffic.json)。

| 环境或阶段 | UTC | 部署 ID | Worker 版本 ID |
|---|---|---|---|
| [隔离预览](https://preview.microduckfarm.dev) | 2026-12-23 01:44:31 | `eef352ae-3f17-4925-abc0-bdc8d1f247c7` | `0f63f6c2-f39a-4d10-8a14-cfbcc5f1615a` |
| [生产预加载](evidence/http-primed.json) | 2026-12-23 01:46:18 | `2e00a820-890b-4027-af7e-c6119bfbe6d7` | `13c1c9ea-aae8-4861-8a4f-e827ace0072b` |
| [生产](https://microduckfarm.dev) | 2026-12-23 01:51:50 | `ce54021c-9b34-4f17-89c6-e1d9bf5f6079` | `be91bb5b-acb7-423b-8b03-2e5bf2b11347` |

预加载阶段先添加 [7 个带哈希的脚本和样式文件](evidence/primed-bundles.json)，保留旧页面和 Worker。切换后，[预览](https://github.com/Jocs/microduck-farm/blob/0e6935f/docs/evidence/http-preview.json)和[生产](https://github.com/Jocs/microduck-farm/blob/0e6935f/docs/evidence/http-production.json)各核对 48 个静态文件、TLS、路由、WebSocket 和沙盒清理。若需恢复上一版页面，回退到预加载版本 `13c1c9ea-aae8-4861-8a4f-e827ace0072b`。详见[部署历史](evidence/deployments.json)和[回退步骤](#回退与数据)。

本地检查了 240 组浏览器、语言和宽度组合。[预览](evidence/browser-homepage-preview.json)和[生产](evidence/browser-homepage-production.json)分别通过 38 项首页相关测试，包含两个独立会话之间的单鸭邀请、批准、交接和撤销。所有交接均使用模拟鸭。首次预览中 WebKit 有一次未检测到第 9 题的焦点，单项连续复测和整组复测均通过。生产沙盒首次检查中 WebKit 未观察到模拟手柄提示，另一次 Chromium 请求因过期被拒绝。后续复测保留原有指令时效和断言。参见[多语言、布局和无障碍检查](evidence/homepage-checks.json)、[手机首屏](evidence/homepage-mobile.jpg)和[分享分镜](evidence/homepage-share.jpg)。

### 上一版多语言界面

2026-12-23 00:57:54 UTC 的生产版本 `9c6d14f2-e713-49fe-adca-e53f700fcc8c` 更新了首屏、分享预览和 GitHub 链接，官网与文档页的语言菜单移至页脚，控制台的语言菜单移至设置面板底部。参见[语言检查](evidence/language-checks.json)、[预览](evidence/browser-language-preview.json)及[生产](evidence/browser-language-production.json)记录。

### 上一版官网页脚调整

2026-12-22 17:04:50 UTC 的生产版本 `2a807687-49f2-4c58-975e-6308529dacf3` 调整了官网远程标题、官网及文档页的页脚。该版的[双浏览器排版实测](evidence/single-line.json)覆盖 300–3440 px。更早的综合验收版本为 `79bf8044-f6f4-49ad-ad9d-c69480b6488c`，见[全量结果](RESULTS.md)。

### 前一轮升级预检

2026-12-22 10:58:59–10:59:11 UTC 重新核对 Wrangler 身份与目标账户、Zone 状态、Workers Domains、两套服务的最新部署、HTTPS 与权威 DNS。主域与预览域都仍属于本项目，两台权威服务器对这两个域名的 A 和 AAAA 共 8 次回答均有权威标记。未发现重叠 Worker 路由。[升级预检记录](evidence/preflight-revision.json)。不改其他域名、DNS、付费选项或机密。

### 首次生产发布

2026-12-22 08:49:27 UTC，`microduck-farm` 通过自定义主域接管 100% 流量。部署 ID 为 `38a91397-7d6d-4428-bd04-5716c6a8e977`。首个生产版本为 `bc56c7a2-d403-4f21-997f-d2e5b4afd5d3`。这是以后发布的回退基线。此前主域没有同名版本。

预览部署 ID 为 `90c6feae-4930-46b2-b080-6caf194c9b3d`，版本为 `68b34757-32e7-4a5b-ada6-bfccb17d4dd5`。两次发布的构建摘要均为 `4d6979591fb8c301939b587cf68dc24999e7c830f70919e2fca4c3936f6dc978`。生产归档位于 `artifacts/releases/bc56c7a2-d403-4f21-997f-d2e5b4afd5d3/`。

初次解析时，权威 NS 先于本机解析缓存返回地址。启动版本检查后的 77.961 秒内发出 23 次请求，系统解析器恢复后取得精确生产版本。未修改主机 DNS，也未跳过证书检查。[首次公网验收](evidence/http-initial-production.json)和[第二次独立复测](evidence/first-release/http-production.json)均验证了系统 DNS、主体名为 microduckfarm.dev 的 Google Trust Services 证书、TLS 1.3、46 个路径请求、28 份静态文件、WebSocket 101、设备状态与清理。发布前的预览失败记录单独保留。

程序版本 0.1.0，协议 v1。[wrangler.jsonc](../wrangler.jsonc) 和锁文件固定兼容日 2026-12-17 及 Wrangler 4.176.2。使用 [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) 的 `ASSETS` 与 [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)。主域关闭 workers.dev 和临时版本链接。预览的主机名、Worker、SQLite 对象空间、凭据和 Cookie 均独立。生产中的演示与真实设备再通过命名空间、来源、身份、接口和本机存储隔离。

所有请求先到 Worker。`/api/health` 只报告状态、产品、协议、阶段及 `VERSION.id`。JSON 不缓存，未知 API 或资产保持 404。首页、文档与列入白名单的应用路由解析到各自构建的 HTML。HTML 每次验证，禁止中间节点注入脚本，预览与应用不索引。哈希资源缓存一年且不可变，其他静态文件一小时。CSP 禁止第三方脚本和嵌入，页面不允许摄像头、麦克风或位置权限。详见 [入口实现](../src/worker/index.ts)。

## 发布前检查

1. 从项目根目录用 `pnpm install --frozen-lockfile` 安装。执行 `source scripts/tools.sh`，查看 `pnpm exec wrangler whoami` 和目标账户中的 Zone。缺会话时使用官方交互登录或由环境注入授权。不要把登录输出、授权内容或配置目录加入仓库。
2. 只读检查目标 Zone 为 active、其所属账户与 Wrangler 一致、现有 Workers 服务和版本、Workers Domains、Zone Routes 与同名 DNS。若有既有生产版本，先留存该版本号、路由、绑定、上次构建、配置与迁移历史。只核对私有变量**名称**。新机器需恢复上一次 `artifacts/releases/<version>/`，旧页面可能仍在加载其动态模块。
3. 本轮发布前首次检查见 [preflight.json](evidence/preflight.json)。账户匹配，目标域初始没有生产 Worker、重叠路由或同名 Workers Domain。当前授权读取 DNS 记录清单返回 403。另向两台权威 NS 逐项查询 A、AAAA、CNAME、MX、TXT、CAA、HTTPS，共 14 次，均返回权威 NOERROR 且答案为空。该结果仅适用于所查名称和记录类型。没有修改其他解析或启用收费产品。
4. 若发现无关服务、冲突 DNS、付费提示或权限不足，保留原配置并隔离处理。禁止强制覆盖已有记录。未占用的自定义域名由 Wrangler 发布时建立绑定并签发 TLS。不要手工开放 SSH、8091 或设备端口。
5. 在目标变动前运行 `pnpm run test:all`。完整实时时钟测试约需半小时，另加构建和端到端验证。按[测试报告](TESTS.md)分辨硬件未验项。对将发布的包检查两个环境的 dry-run。

```sh
pnpm run deploy:dry
pnpm run deploy:preview
pnpm run test:deployed preview
FARM_ORIGIN=https://preview.microduckfarm.dev node --import tsx tests/competition.ts
```

## 生产变更与复核

预览通过后，如果本次只更新静态页面，而且 Worker、公共协议和配置都未改动，可先运行 `bash scripts/prime-production.sh` 验证历史归档和 Worker 并做 dry-run。检查无误后用 `bash scripts/prime-production.sh --publish` 添加新哈希资源，保留当前 HTML，核对实际部署及所有资源。此过程会建立一条独立生产版本记录。服务逻辑或绑定有变动时跳过这个可选步骤。

回到项目根目录后执行下方第一条。第二、三条只测已发布的公共沙盒。应错开同一来源的大批量申请，保留真实配额。浏览器回归在生产中让两个引擎分别等待 5 分钟实际过期。

```sh
pnpm run deploy
pnpm run test:deployed production
FARM_ORIGIN=https://microduckfarm.dev node --import tsx tests/competition.ts
```

- [发布脚本](../scripts/deploy.sh)执行类型、lint、单元、构建、上一版资源兼容、针对目标的 dry-run 和正式上传。检查 `DUCKS → DuckRoom`、`TICKETS → TicketDesk`、`ASSETS`、`VERSION`、`STAGE` 及包体。上传后查部署列表，要求最新部署以 100% 流量指向刚上传的版本。Wrangler 的 deployment ID 和 version ID 分别记录在[历史](evidence/deployments.json)。每次检查生成的[构建摘要](../scripts/build-digest.ts)覆盖 dist、核心、Worker 源码及配置。归档、加载上一版和重算验收报告均复核相应摘要。[独立复查](evidence/release-check.json)核对了两次 100% 部署和本地副本，并在临时目录故意改动备份配置，准备流程按预期中止。
- [归档脚本](../scripts/release-assets.ts)保存 dist、当前模块清单及 SHA-256、Worker dry-run 包、公共内核、配置与依赖锁，位置为 `artifacts/releases/<version>/`。保管目录时不需要复制 `.work`。下次发布带上上一生产版仍可能被请求的哈希模块，验证内容并拒绝同名冲突。若出现归档缺失告警，先从发布备份恢复。可重复发布前应恢复过期测试产生的本地 dist 到目标版本。
- [版本等待](../scripts/propagation.ts)在有上限的等待期内连续两次检查环境、版本、首页、演示、控制台和文档的 HTML，以及所有当前和保留的 JS / CSS 分块的实际字节。正式逐项校验随后单独执行。若上传已成功但查询断开，先检查 `pnpm exec wrangler deployments list --env ""` 与服务端状态，核对最近版本和 `.work/upload-production.log`，再按需执行 `node scripts/deployment.ts production`、`node scripts/release-assets.ts archive production` 和公共复核。不要因单个网络错误重复发布。
- [HTTP 验收](../scripts/public-smoke.ts)检查 DNS、TLS 主机与证书、HTML 正文及内容类型、标题、哈希资源、保护头、拒绝路径、健康版本和 WebSocket 101。测试结束撤销本次沙盒。用目标版本的 dist 作逐字节比对。
- [公网验收](../scripts/accept-public.sh)不启本地服务器。全新 Chromium 与 WebKit 上下文验证首页、首屏转头、黄带、找球、分享分镜、合唱试听、上手路径、兼容性、常见问题、自主踢球、深链、驾驶、健康、故障、合唱、单鸭配对、竞争、撤销及停止，再检查无障碍、锁屏模拟、独立名单与网络切换。测试使用自己的随机身份。只清理自己创建的沙盒，限流计数与过期票据按对象告警回收。保留 `docs/evidence` 下的净化摘要与截图，不发布原始 trace、Headers、完整链接或内部日志。
- 定期检查控制时效、503、429、握手及媒体失败阶段、时长、码率和实际 relay 比例。没有实时视频上传到 Worker。对异常先撤销写权限并提示现场确认。不可通过关闭校验、重放动作或强制赋权恢复连接。

### 额外复测和限流

三端争抢与完整验收分开运行，测试使用当前域名的真实配额。同一网络出口请依次执行。若刚跑过大量配对，等下一个 5 分钟窗口再开始下一组。创建和发码共用 24 次 / 5 分钟，预览邀请与兑换共用 12 次 / 分钟。标准验收已经覆盖两次真实过期等待，勿在同时段另开独立配对测试。

```sh
FARM_ORIGIN=https://microduckfarm.dev node --import tsx tests/competition.ts
FARM_ORIGIN=https://microduckfarm.dev pnpm run test:loading
pnpm run test:gallery
```

浏览器与命令行网络路径可能不同。若系统使用已配置的 HTTPS 代理，Node 22.22.3 可通过 `NODE_USE_ENV_PROXY=1` 和本机已有的 `HTTPS_PROXY` 使用相同出口。测试对 wss 显式传入 HTTPS agent。不会自动变更网络设置。比较报告中 `httpsEdge` 和 `socketEdge` 即可定位入口差异，勿记录代理信息、Cookie 或完整请求。网络迟滞时保留未通过记录，严禁放宽驾驶指令时效或补发过期输入。

模拟房间由本次测试的管理端撤销。测试中断时，优先使用仍持有该身份的终端清除，脚本只重试删除与复查。授权和测试房间有独立到期上限。禁止批量清空命名空间、使用其他访问者的身份或给生产接口另加通用清理入口。

## 私有变量和成本

`.env.example` 仅含本地非敏感参数。`.dev.vars.example` 是可选的 Worker 变量名称模板。本地单独复制到被忽略的 `.dev.vars`，每个环境独立维护。Wrangler 的私有变量变更也可能产生新版本，按发布流程记录和复核，不要在构建参数中传值。当前演示不依赖任何 TURN 付费凭据。

只有获得授权、确认费用与设备范围后才配置真实中继。参考 [Cloudflare Realtime TURN](https://developers.cloudflare.com/realtime/turn/generate-credentials/)。按环境交互输入以下三项，预览用 `--env preview`，不要共用生产授权。

```sh
pnpm exec wrangler secret put TURN_KEY_ID --env ""
pnpm exec wrangler secret put TURN_KEY_API_TOKEN --env ""
pnpm exec wrangler secret put TURN_DEVICE_IDS --env ""
```

最后一项设为 `paired` 时覆盖当前及以后完成配对的真机，无需逐只登记。也可填写用逗号分隔、不含空格的设备 ID 列表来限制范围。仅当 Bridge 和对应的原管理端或已配对终端都连接到信令服务时，才向双方签发有效期 3600 秒的 ICE 服务参数。访客、独立模拟器、配置缺失或范围以外的设备只返回 STUN 与 `relay:false`。上游异常明确失败。不要把长期令牌发送给客户端。

配对双方拿到的 ICE 配置保留 STUN 3478 用于直连，TURN 仅使用 TLS over TCP 443。设备端需要在 7 秒内完成候选收集。验证中继时要持续收取完整状态，不能只检查数据通道是否开启。视频和遥测分别查看实际选中路径。远程连接只允许查看。

设备注册、票据领取、TURN 申请及普通查询各有[请求配额](../src/worker/tickets.ts)。这些配额不限制中继字节数。按 [Cloudflare Realtime 计费说明](https://developers.cloudflare.com/realtime/sfu/platform/pricing/)核查账户用量。遥测与视频可能分别选择直连或中继，请分别核对 WebRTC 实际选中候选、接收帧和遥测时延。

## 回退与数据

首个生产版本之前没有同名发布。首次通过的发布是下一版的回退基线。不要把预览版本号用作生产回退目标。

1. 暂停继续发布。核验 `pnpm exec wrangler deployments list --env ""` 和 `pnpm exec wrangler versions list --env ""`。在[发布记录](evidence/deployments.json)中找到上一份验收通过的**生产 version**，检查其资源、私有变量、绑定和当前数据的兼容性。保留故障版本及脱敏证据。
2. 若版本兼容，使用下列命令。保留 Wrangler 提示核对环境和版本。回退本身也会创建新的部署。需要以实际部署列表更新审计记录并核验健康接口对应的版本，恢复该版本的 dist 后重新做 HTTP、配对、撤销、控制、停止和浏览器检查。

```sh
pnpm exec wrangler rollback "$GOOD_VERSION" --env "" --message "Restore last verified MicroDuck Farm build"
```

3. [Worker 版本回退](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)不恢复已写入的 DO 数据、已消费的一次性授权、外部服务或 DNS。当前采用 Wrangler 支持的 `exports` 声明两个 SQLite 对象，保留类名、绑定和命名空间。对象内表用幂等创建。按 [DO 迁移规则](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/)做兼容扩展，先读新旧结构，分批补全，确认无旧版本后再考虑清理。涉及不可逆类迁移或平台拒绝回退时，发布兼容当前数据的前向修复，禁止清空整个命名空间或恢复被撤销权限。
4. 对照 [WebSocket Hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)检查休眠和重启后的连接。授权记录可持久化，临时驾驶权不可沿用。重新连接只进查看，重新接管前不能移动。对迁移及恢复行为需同时检查现有终端和新终端。

## 本轮发布中的故障

- 13:48:51 UTC 预览检查时遇到一次 TLS 超时。使用现有网络配置对同一版本复核通过。13:54 和 13:56 UTC 的部署后，直连版本轮询仍在等待时，同一检查脚本通过系统网络连接已分别连续两次成功。因此结束两次重复的直连轮询，并分别单独完成严格的 HTTP、证书、WebSocket、遥测和沙盒清理检查。未因网络中断重复上传，也未关闭证书检查。
- 13:31:38 UTC 的玩法版本已完成上传，13:32:06 开始的[首次资源核对](evidence/http-first-assets.json)中控制台 JS 一次返回 404，两个并行 Chromium 场景未加载。13:32:36 独立校验同一版所有 44 份资源、WebSocket 及清理均通过。将发布门槛由连续两次核对 HTML 和版本扩展至所有 JS / CSS，包括延迟加载与上一版文件。预览、生产各核对两轮，两个引擎另做 57 项复测。随后修复游戏弹窗的小屏布局并重新验收。

- 升级前一次直接查询授权和一次 Python HTTP 探测分别返回 403。用现有 Wrangler 会话核对身份，再用 curl 和 Node 对两个域名校验 HTTPS 与已知版本，未放宽访问控制。一次 curl 直连超时后，使用本机已有的网络连接配置完成了上述复核。
- 10:59:20 UTC 预览升级后，健康接口已是新版本，首次读取首页成功。紧接着请求 `/#demo` 得到与上一版归档完全一致的旧 HTML。[校验记录](evidence/iterations/preview-propagation.json)。本次失败停在公开页面内容比较，尚未创建模拟身份。没有重复上传。10:59:53 UTC 在同一版本上重跑，52 个请求检查、34 份资源、WebSocket 与模拟授权清理均通过。随后收紧[版本等待](../scripts/propagation.ts)，要求版本和静态入口同时就绪，预览实测两次连续核对通过。


- 第一次预览上传成功，当前网络访问 workers.dev 时 TLS 未建立，详见[失败记录](evidence/http-workersdev-attempt.json)。检查未占用的预览子域后改用独立 Custom Domain，随后验证可信 HTTPS 与 WebSocket。这没有改生产域的解析。
- 首次自定义域预览暴露区域级分析脚本注入与 CSP 冲突。HTML 增加 `no-transform`，保持脚本来源限制，无需改区域设置。重验 HTML 与本地构建完全一致，控制台不再报错。后续补齐独立 favicon 请求及许可入口。
- 浏览器断连、过时控制及其他开发故障详见[测试报告](TESTS.md)。正式发布与回退均须以公网实测为准。
