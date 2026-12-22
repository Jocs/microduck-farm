# MicroDuck Farm

[英文官网](https://microduckfarm.dev/) · [四种玩法](https://microduckfarm.dev/#play) · [自主踢球](https://microduckfarm.dev/app/demo?panel=football) · [快速接入](https://microduckfarm.dev/#start) · [完整模拟控制台](https://microduckfarm.dev/app/demo) · [我的设备](https://microduckfarm.dev/app) · [英文指南](https://microduckfarm.dev/docs)

MicroDuck Farm 是逐只连接机械鸭的独立社区项目。当前版本 0.1.0 提供可操作的模拟预览、单鸭授权、云端信令、本地打包客户端和只读 Duck Bridge。无需账号或常开的电脑。预览不要求安装软件、摄像头权限或 TURN 凭据。

**硬件边界**　目标为 kissqy R3、Radxa ZERO 3W、15 个 HD1910、V377 与实际运行的 control.141。尚未连接实体鸭。真实固件只做有公开依据的只读探测和受限维护，不开放运动写入。模拟画面、BLE、回执和监护请求都不能证明实体能移动或能停稳。请保留原中控、标定、模型和现场保护。

[本轮实测数据](docs/RESULTS.md) · [01–13 验收与问题修复](docs/TESTS.md) · [离线截图浏览器](docs/SCREENS.html) · [本地构建说明](#原生客户端与-bridge)

## 新版玩法

在首页移动鼠标或在触屏上轻触，Pip 会转头追随。黄色信息带可拖动、用方向键横移或暂停。依次试试[探索](https://microduckfarm.dev/app/demo?panel=explore)、[自主踢球](https://microduckfarm.dev/app/demo?panel=football)、[激光追光](https://microduckfarm.dev/app/demo?panel=laser)和[合唱](https://microduckfarm.dev/app/demo?panel=chorus)。打开任一入口都不会自动申请控制权。

**自主踢球**　选择 Left、Center 或 Right，勾选模拟场地确认，依次点 **Take control of Pip** 和 **Start auto soccer**。观察鸭子找球、接近、选脚、射门与计分。可换位置按 **Next shot**，或随时用 **STOP** 结束。实体运动仍然关闭，手动左右脚动作保留。

可让多只鸭同时在线、切换操纵目标、让两只鸭同时合唱。远程控制待实机与跨网验证。桌面与移动端下载弹窗展示当前进度，尚无公开安装包。AI Agent 通过 MCP 控制属于后续规划。

## 第一次体验

1. 在[首页演示](https://microduckfarm.dev/#demo)选择 Pip，按 **Take control**。点紫球或用方向键转头，把球移到准星。看第一视角与关节姿态同步变化，松开、回正或重试。Echo 的视角不同，离线的 Dot 无法接管。
2. 打开 **Full demo console**，确认模拟场地安全后接管。在驾驶区聚焦后用 WASD、Q/E 和方向键，手机横放使用双摇杆。按 **STOP**，等待已执行且回到保持姿态。健康页可选关节，日志页可筛选和预览诊断。
3. 在模拟管理端打开 **Simulator lab** 注入断网或低电压，观察控制被收回，再按 **Recover**。试用探索、追光、人物跟踪和手柄向导。开 **Chorus**，按引导逐只准备 Pip 与 Echo，主动启用声音，再开始双声部。可单只离开，或在弹窗顶部按 **Stop all** 一起停止。每次停止只发给本次演出的参与者，按鸭核对结果。
4. 要验证两端交接，在 A 的 **Device settings** 中点 **Generate pairing code**。B 使用另一浏览器或独立隐私上下文打开[添加页](https://microduckfarm.dev/app/add)，选择 **Use a demo code**，输入 8 位码，检查并请求。A 核对终端短标识后批准。B 只会得到所选鸭。A 驾驶时，B 申请接管，A 执行 **Stop & hand over**，最后撤销 B。码仅一次有效，5 分钟失效。不要把码或链接贴进日志和工单。
5. **Reset demo** 恢复沙盒初值。**Exit demo** 返回真实列表。新浏览器初始为空。真实 Web 仅接收单鸭邀请，现场设置需本地 App。

### 只想快速检查一次

直接打开[找球演示](https://microduckfarm.dev/#demo)即可。要在已安装项目依赖和 Playwright 浏览器的开发机上做同一项自动检查，运行下面的命令。它在两个独立浏览器中从官网进入演示，检查接管、命中、回正、重试、切鸭、离线禁用和退出后的空列表。无需启动本地服务或等待配对码到期。

```sh
FARM_ORIGIN=https://microduckfarm.dev FARM_REPORT=.work/quick-demo.json pnpm exec playwright test --grep 'poster to Pip' --output=.work/quick-demo
```

发布验收另用下表的完整命令。实机到手后从 [M0 接口核查](docs/HARDWARE.md) 开始，先核对固件与只读信号，再决定具体硬件是否具备写入条件。

## 本地开发

从仓库根目录执行。推荐 Node 22.22.3、pnpm 12.16.1。Web 构建无需 Cloudflare 登录。本机已准备的工作区工具可通过 `source scripts/tools.sh` 选用。新机器按下方安装独立工具链，脚本优先复用现有 PATH。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 [127.0.0.1:8787](http://127.0.0.1:8787/) 查看带真实本地 Wrangler、SQLite Durable Objects 和内置演示的构建。开发模式另开 [Vite 5173](http://127.0.0.1:5173/)，代理 API 和 WebSocket。对路由、预渲染、缓存和 CSP 的验收使用 8787。按 Ctrl+C 退出。`pnpm preview` 只启动打包版 Worker。

| 任务 | 根目录命令 | 说明 |
|---|---|---|
| 静态检查和状态机 | `pnpm lint`、`pnpm typecheck`、`pnpm test` | 时钟、协议、反馈、异常与玩法 |
| 站点 | `pnpm build`、`pnpm deploy:dry` | 生成 dist，预览和生产分别 dry-run |
| 独立复现 | `bash scripts/clean-build.sh` | 临时目录锁定依赖构建，逐字节比对现有 dist |
| 浏览器 | `pnpm exec playwright install chromium webkit`，然后 `pnpm test:e2e` | 单独运行时先启动本地 Worker 并构建测试 peer |
| 全量验证 | `pnpm test:all` | 自动启动并关闭隔离服务，包含 30 分钟实时时钟与本机可用原生目标。快速检查用 `FARM_QUICK=1 pnpm test:all`，两者差异见[报告](docs/TESTS.md) |
| 独立复建 | `pnpm run test:rebuild` | 比较工作区与 Git 暂存区。从空目录安装并重建网页、原生资源、ARM64 Bridge 及确定性 gzip。需 Python 3.11+、Go 和 Cargo |
| Linux 服务 | `pnpm test:linux-service` | 独立可选，需已核验的 Ubuntu ARM64 镜像和 QEMU。不会在开发机安装服务 |
| 发布 | `pnpm deploy:preview`、`pnpm run deploy` | 第二条会修改生产。先看[部署和回退手册](docs/DEPLOY.md) |
| 复验现有发布 | `pnpm run test:deployed preview`、`pnpm run test:deployed production` | 核对发布版本，比较本地 dist，实际运行双引擎无痕浏览器。生产会等待 2 次真实 5 分钟过期 |
| 证据复核 | `pnpm run test:summary` | 从本机完整产物、运行记录和公网验收重算[中文实测数据](docs/RESULTS.md)与[统计摘要](docs/evidence/acceptance.json)。需保留本机 artifacts |
| 离线截图 | `pnpm run test:gallery` | 重建[截图浏览器](docs/SCREENS.html)索引，校验分辨率并用双引擎检查筛选与大图切换 |
| 常规动效加载 | `FARM_ORIGIN=https://microduckfarm.dev pnpm run test:loading` | 两个浏览器、五个视口、四条入口，每次新开上下文，记录加载和进入演示的耗时 |

本地系统测试需 Python 3.11+、Go 1.27.5、FFmpeg 含 libvpx、Chromium 与 WebKit。媒体测试优先用本机 Google Chrome。macOS 还使用 Rust 1.100.1、rustfmt、Clippy、Xcode 和 XcodeGen。Linux 若有系统库和 Rust 可设 `FARM_HOST_RUST=1`。本地测试使用回环地址，避免识别或接入用户局域网设备。

### 独立模拟鸭

`pnpm run test:manager` 可单独验证这一流程。脚本构建网页与媒体进程，启动隔离的本地 Worker、独立模拟鸭、监护进程与批准页面，使用两个浏览器上下文完成授权、视频解码、驾驶、停止与撤销。结束时关闭本次服务并清理临时目录。已有的本机名单和同名模拟鸭不受影响。需要 Chromium、FFmpeg 和上述本地系统测试依赖。

保留第一个终端的 `pnpm preview`，第二、三个终端分别运行以下两条命令。

```sh
pnpm sim Pip
pnpm sim:manage Pip
```

打开第三个终端打印的回环地址，在本机授权页签发单鸭邀请。另一个浏览器打开 [本地配对入口](http://127.0.0.1:8787/app/add)，这条路径使用独立模拟进程和本地设备协议，使用默认的普通输入框。请求后回授权页确认。状态、控制和合成视频通过两个独立 WebRTC peer 传输。重复使用同名进程会复用本机私有身份文件。可另起 Echo、Dot。不要并发运行同名进程。关闭终端即可终止，身份文件位于被忽略的 `.work/sim/`。两个命令都拒绝公网目标。

### 原生客户端与 Bridge

大型构建产物保存在本地 `artifacts/` 目录，未纳入 Git。按下表构建所需平台即可单独测试。完整归档还依赖各平台产物、发布备份和验收数据。备齐后可执行 `pnpm run pack:local` 复核并生成 `artifacts/MicroDuck-Farm-0.1.0-local.zip` 和 SHA-256 校验文件。

所有原生目标嵌入本地界面、SSH 事务与经过校验的 Linux ARM64 包。安装依赖见 [Tauri 平台指南](https://v2.tauri.app/start/prerequisites/) 和 [CI](.github/workflows/verify.yml)。先准备各目标 SDK 和 Rust target。

| 目标 | 命令 | 本地路径或说明 |
|---|---|---|
| ARM64 Linux | `pnpm bridge` | `artifacts/duck-bridge-linux-arm64`、`.gz`、`artifacts/SHA256SUMS` |
| macOS Apple Silicon | `pnpm build:mac` | `artifacts/macos/MicroDuck Farm.app`、`MicroDuck-Farm-local.zip`，本地临时签名 |
| iOS 模拟器 | `pnpm build:ios && pnpm test:ios` | `artifacts/iphonesimulator/Farm.app` 和 `artifacts/Farm-simulator.zip`，需要 aarch64-apple-ios-sim、XcodeGen 和 iOS runtime |
| iOS 设备 | `pnpm build:ios:device` | `artifacts/iphoneos/Farm.app` 和 `artifacts/Farm-unsigned.zip`，aarch64-apple-ios，未签名，不能直接安装 |
| Windows | `pnpm build:windows` | Windows MSVC、WebView2、Git Bash，生成 `src-tauri/target/release/bundle/nsis/` |
| Windows x64 交叉构建 | `pnpm run build:windows:cross` | Mac ARM64 上生成 `artifacts/windows/MicroDuck-Farm-x64-setup.exe` 和 `MicroDuck-Farm-x64-portable.zip`，均未签名 |
| Android | `pnpm build:android` | JDK 21、Android SDK、NDK、aarch64-linux-android，生成 `artifacts/android/` 下的 debug APK |

在 macOS 上可运行 `pnpm run build:native`，随后在项目根目录运行 `cargo run --manifest-path src-tauri/Cargo.toml --locked --release --features custom-protocol --example sandbox_check`。这个独立测试使用临时 WKWebView 打开本地资源，完成空列表、三鸭、踢球、停止和健康检查。不给测试窗口注册设备维护命令，也不会修改已安装应用的数据。

本机 Windows 交叉构建使用 `rustup target add x86_64-pc-windows-gnu`、Zig 0.15.2、NSIS 3.12 和 macOS 15.4 SDK。Zig 可在本地虚拟环境用 `python3 -m pip install --target .work/zigcc ziglang==0.15.2` 获取，或将其含 zig、lib 与 LICENSE 的安装目录传入 `FARM_ZIG_DIR`。可用 `FARM_MACOS_SDK` 指定 SDK。脚本检查 GUI 目标、导入库、资源、ASLR、NX、官方 WebView2 加载器、便携包及 NSIS 的校验值和解压内容。运行时需 Windows x64 上已安装 WebView2 Runtime。

Android 缺少 SDK 时，Mac 上仍可 `rustup target add aarch64-linux-android`，构建本地资源后运行 `pnpm run test:android:rust`，检查清单合并、插件位置与 Rust 平台代码。此命令使用 Clang 和 llvm-ar 或 Zig，仅做类型检查，不产出 APK。其参数不会带进正式 Android 构建。

另有 Kotlin 插件的独立 JVM 编译检查。准备 Python 3.11+、Java 21 和 curl，设置 JAVA_HOME，使用 `source scripts/tools.sh` 与 `cargo fetch --locked --manifest-path src-tauri/Cargo.toml` 取得锁定的 Tauri 源码。执行 `pnpm run test:android:kotlin`。第一次运行从 Maven Central 和 Google Maven 下载约 280 MB 的测试依赖，在项目的 .work 目录校验 SHA-256。该检查不会生成 APK。

现场管理只在主动确认并核对主机指纹后执行。Web 无远程 shell。使用前请读[现场清单](docs/HARDWARE.md)。各平台本次实际执行情况和签名状态记录在[测试报告](docs/TESTS.md)。仓库不包含账号、商店发布或签名证书。

## 阅读与复核

- [原始任务与附录](MicroDuck-Farm-Codex-MVP.md) · [逐项需求追踪](docs/TRACE.md) · [设计与参考对照](docs/DESIGN.md)
- [架构](docs/ARCHITECTURE.md) · [协议与时序](docs/PROTOCOL.md) · [上游证据](docs/UPSTREAM.md) · [实机验收清单](docs/HARDWARE.md)
- [部署、环境与回退](docs/DEPLOY.md) · [版本和部署历史](docs/evidence/deployments.json) · [测试与故障报告](docs/TESTS.md) · [截图和原始记录](docs/evidence/)
- 双击 [SCREENS.html](docs/SCREENS.html) 可离线按环境、浏览器、宽度和场景对照截图。点开后可用左右方向键翻页，Esc 关闭。
- [原创素材与许可](docs/LICENSES.md) · [前端第三方声明](public/notices.txt) · [环境模板](.env.example) · [Worker 私有变量模板](.dev.vars.example)

当前仓库不提供上游固件、训练模型、动作库、音乐或受限网格的分发权。扩展任何真实写入功能前须对照实机和对应许可。
