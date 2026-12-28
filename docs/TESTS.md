# MicroDuck Farm 验收报告

## iPhone 与 iPad 导航重构

2026-12-28 在 Apple Silicon 上通过 XCUITest 测试应用内的 WKWebView。标准款 iPad 使用 26.4.1 模拟器和深色模式，其他机型使用 26.5。下表为全屏竖向逻辑尺寸，单位为点。每台也都旋转到横向，检查中英文界面、页签位置、侧栏开合与切鸭、模拟接管和合唱停止。可在[离线图库](SCREENS.html#ios)按机型与场景筛选。

| 模拟器 | 竖向尺寸 | 原生用例 | 截图 |
| --- | --- | --- | --- |
| iPhone SE 第三代 | 375 × 667 | [4 项](evidence/ios/iphone-se-3rd-generation.json) | [小屏横向控制](evidence/ios/iphone-se-3rd-generation-chinese-wide-controls.webp) |
| iPhone 17 | 402 × 874 | [6 项](evidence/ios.json) | [侧栏](evidence/ios/chinese-drawer.webp) · [健康](evidence/ios/chinese-health.webp) · [日志](evidence/ios/chinese-logs.webp) · [设备设置](evidence/ios/chinese-device.webp) |
| iPhone 17 Pro Max | 440 × 956 | [4 项](evidence/ios/iphone-17-pro-max.json) | [竖向控制](evidence/ios/iphone-17-pro-max-chinese-controls.webp) · [旋转后日志](evidence/ios/iphone-17-pro-max-logs-landscape.webp) |
| iPad mini A17 Pro | 744 × 1133 | [4 项](evidence/ios/ipad-mini-a17-pro.json) | [竖屏健康](evidence/ios/ipad-mini-a17-pro-chinese-health.webp) · [横屏控制](evidence/ios/ipad-mini-a17-pro-chinese-wide-controls.webp) |
| iPad A16 | 820 × 1180 | [4 项](evidence/ios/ipad-a16.json) | [深色侧栏](evidence/ios/ipad-a16-chinese-drawer.webp) · [深色健康](evidence/ios/ipad-a16-chinese-health.webp) · [横屏控制](evidence/ios/ipad-a16-chinese-wide-controls.webp) |
| iPad Pro 13 英寸 M5 | 1032 × 1376 | [4 项](evidence/ios/ipad-pro-13-inch-m5.json) | [横屏健康](evidence/ios/ipad-pro-13-inch-m5-chinese-wide-health.webp) · [竖屏控制](evidence/ios/ipad-pro-13-inch-m5-chinese-controls.webp) |

[XCUITest](../src-tauri/ios/UITests/FarmTests.swift)检查每个页签可点击、至少 44 × 44 点且在窗口内。iPhone 17 另测添加流程、跳转系统浏览器和 20 次前后台切换。每次返回都要求已释放模拟控制。所有操纵只针对模拟鸭，未连接硬件。

在 iPad mini 模拟器中，另用深色模式检查了[反向横屏](evidence/ios/ipad-mini-a17-pro-window-right.webp)和[倒置竖屏](evidence/ios/ipad-mini-a17-pro-window-inverted.webp)，合计覆盖四个方向。拖动系统窗口右下角，把 744 × 1133 点的窗口缩到 375 × 938.5 点，[健康页切为单列](evidence/ios/ipad-mini-a17-pro-window-health.webp)，四个页签都能点击。在窄窗切到日志、[开合侧栏](evidence/ios/ipad-mini-a17-pro-window-menu.webp)，再放大到 744 × 1026 点，仍显示[同一只鸭子的日志](evidence/ios/ipad-mini-a17-pro-window-restored.webp)。

浮窗另测了手势冲突。从左侧 5 至 30 点范围内起滑时，WKWebView 收到了系统的手势取消事件。扩展识别范围后，在 375 × 947 点的窗口分别从左侧 36、40、44、48、56、60 点向右滑，再反向滑回，六次均能开合。随后在 375 × 742 点的浮窗内从 44 点处复测成功。

在全屏 iPhone 17 上，距左边缘 10、16 点处向右滑均能开栏，再反向滑动收起。36、44、56 点处起滑及从 10 点处纵向拖动均未误开侧栏。轻点健康列表左侧可以进入关节详情。浏览器还覆盖了输入框选择文字和相同窗口宽度下的两种手势范围。

iPad mini 和 iPhone SE 在首次模拟合唱时都出现过自动停止。用全新 SE 模拟器记录到，开始合唱后同时加载两张 3D 预览，页面主线程两次采样间隔达 956 毫秒，超过 845 毫秒的心跳时限。现在每只模拟鸭准备好时就初始化预览，开始合唱时复用原画布。换另一台全新 SE 复测，首次加载仍有 897 毫秒的间隔，但发生在加入前。两张预览就绪后，合唱期间最长心跳间隔为 206 毫秒。停止条件和时限保持不变。iPad mini 另在深色模式下连续三次完成合唱、单只退出、等待和全部停止。WebKit 与 Chromium 另有回归用例检查两个画布在加入前后都保持挂载。

在 iPhone SE 上，日志搜索无结果时，键盘工具栏曾挡住「清除筛选」。现在操作位于事件计数行。[键盘展开时的实际画面](evidence/ios/iphone-se-3rd-generation-search-keyboard.webp)中可以直接清除条件。原生测试实际输入关键词，核对按钮位置并点击，要求空结果提示消失。浏览器测试还检查中文输入法选字时按回车会保留焦点。

在同一机型上，清空搜索后立即从左侧拉出列表，曾出现松手时侧栏停在半途的情况。现在侧栏在整个窗口接收松手或取消事件。修复后，连续五轮输入、清除、侧滑、切鸭和旋转都通过了。浏览器另外覆盖手指在侧栏范围外松开，以及手势被系统取消的情况。

iPhone 17 Pro Max 曾在清除搜索、切换鸭子后旋转时把底栏挤出窗口。回归测试让可见区域先收缩，再调整外层窗口，确保键盘留白只影响日志内容。修复后，模拟器连续三轮导航通过，WebKit 和 Chromium 各复测五次。模拟器截图会隐藏灵动岛，原生测试还单独检查横屏搜索框和暂停按钮与两侧边缘的距离。

取消邀请后再手动输入模拟码，表单应为空，首次进入模拟农场仍显示三只示例鸭。切换农场后才到达的配对响应不能添加鸭子或改变当前页面。模拟接管确认期间收到断网事件时，弹窗会关闭，恢复连接后需要重新确认。

分享测试用内存中的服务替身延迟注册响应。在等待时退出模拟、重新进入并切换到 Echo，再送达旧响应。只有本次刚创建且尚未分享的模拟房间会被清理，旧连接不会重开，重新加载后仍选中 Echo。上述场景均在 WebKit 和 Chromium 中通过。

[独立模拟器](../tests/browser/standalone.spec.ts)解除视频冻结时，遥测可能比新画面先恢复。回归用例在这段时间暂停送帧，检查接管按钮保持禁用，恢复送帧后仍需手动接管。另在本地将画面恢复推迟 1.05 秒，并在接管后等 400 毫秒再按键。修复前 WebKit 能用冻结前的画面短暂接管，随后因画面过期自动释放。修复后，Chromium 直连和 WebKit 回环中继各连续通过两轮，均等到恢复后采集的新帧才允许接管。画龄上限仍为 500 毫秒。

浏览器主套件共通过 204 项，没有跳过或重试。Chromium 和 WebKit 各运行了 14 项 [iOS 布局测试](../tests/browser/ios-layout.spec.ts)，用内存中的配对记录和本地模拟器覆盖重名鸭、长列表、离线与过期读数、撤销、筛选记忆、旋转及窗口缩放。配对硬件只呈现查看入口。[视频测试](../tests/browser/camera.spec.ts)使用合成画面和本地 WebRTC 对端，验证点开才订阅，离开即关闭。

最终 `FARM_QUICK=1 pnpm test:all` 通过，含 59 项 TypeScript 测试、Go 竞态检查、32 项 Rust 测试、2 项 Worker 测试和独立监护检查。浏览器主套件加上生命周期及多终端配对共 207 项。并行运行模拟器或编译任务时，三轮本地 WebRTC 测试曾出现输入过期，其中两次在直连阶段，一次在回环中继阶段。最终一轮保持原时限，直连和回环中继各 20 次均通过。评审期间，在曾出现直连失败的工作副本中单独复跑同样的 40 次，也没有输入过期或拒绝。这次使用快速模式，未重复 30 分钟长测。

启动 `pnpm dev` 后，在另一终端执行 `node tests/accessibility.mjs --ios`。这次[自动无障碍检查](evidence/axe-ios.json)在 WebKit 和 Chromium 中分别检查简体中文的浅色和深色界面，覆盖 8 种窗口尺寸和 10 个场景。320 次扫描未检出违规项。扫描范围为浏览器中的 iOS 界面，未做真机 VoiceOver 测试。

首次验收在六台模拟器上共通过 26 项原生用例。评审修复后，在全新 iPhone 17 和 iPad mini A17 Pro 模拟器上分别复测了 6 项和 4 项，全部通过。安装从模拟器 ZIP 解压的应用后，分别检查了 [iPhone 17](evidence/ios/exported-app.webp)、[iPad mini](evidence/ios/ipad-mini-a17-pro-exported-app.webp) 和 [iPad A16](evidence/ios/ipad-a16-exported-app.webp) 的中文深色启动页。模拟器包和设备包均核对了 SHA-256、目标平台及设备类型，均支持 iPad 的四个方向和窗口模式。设备 ZIP 保持未签名。评审前的构建另做开发签名，在一台 iPhone 上验证了安装与启动。此次评审修复后未重装到该手机，iPad 只在模拟器中验证。

复测前用 `xcrun simctl list devices available` 查询空白专用模拟器，命令中的 `<UDID>` 换成相应设备的标识符。

```sh
pnpm build:ios
FARM_SIMULATOR_ID="<UDID>" pnpm test:ios
FARM_SIMULATOR_ID="<UDID>" pnpm test:ios:layout
pnpm test:gallery
```

完整测试用于主机型，其他机型逐台运行 `test:ios:layout`，结果按机型保存。要连续复测手势流程，可运行 `FARM_SIMULATOR_ID="<UDID>" bash scripts/ios-test.sh -only-testing:FarmTests/FarmTests/testNavigationLayout -test-iterations 5`。iPad 窗口缩放另行检查，需要在系统中启用窗口模式。

## Bridge 0.3.0 与原生控制台

2026-12-27 的软件检查均使用本地替身或模拟器。未连接实机。

- [关节流](../bridge/internal/zero/feedback_test.go)验证 R17 数据帧、标定、失效样本和 IMU。[模型](../tests/rig.test.ts)检查关节轴、方向、着地和缺测保持。[控制台](../tests/browser/feedback.spec.ts)对比关节读数变化前后的 WebGL 画面，并核对 15 路、缺一路、全部过期和恢复。
- [视频会话](../bridge/internal/farm/camera_test.go)和[转发器](../bridge/internal/rtc/camera_test.go)检查会话归属、迟到的请求、共享上游、最后一个观看端退出和同一会话重新订阅。[摄像头界面](../tests/browser/camera.spec.ts)覆盖关闭再开、后台关闭、失败重试和切换页签。每次连接都用不同宽度的合成视频验证客户端已解码新画面。未测量传感器到屏幕的延迟。
- [现场手柄](../tests/browser/pilot.spec.ts)和[原配对升级](../tests/browser/motion.spec.ts)使用模拟原生接口。无网卡 ARM64 虚拟机的 20 项检查通过，包括安装、升级、回退、服务中断与旧会话失效。新增动作键使用独立的软件替身验证。
- [iOS 模拟器](../src-tauri/ios/UITests/FarmTests.swift)检查启动到控制台、点击文档进入后台和返回控制台。Windows 完成交叉构建，Android 完成 Rust 检查及 Kotlin 主机编译和接口测试。两者均未做设备运行测试。

## Bridge 0.2.1 现场操纵的软件检查

新版增加已登记的 0.2.0 直接升级、兼容旧授权、独立轴行程、拖过外圈、松手、取消再次接管和空闲释放。Mac 原生测试用临时身份和环回服务器检查两种授权、设备与会话绑定、验证过期、切换、锁屏失效及旧连接关闭。WebView 用模拟接口测试确认交互、操控地址提示及释放等待期间的按键锁定。用户在一只真机上确认了前后、侧移和转向，详见[现场验收记录](HARDWARE.md)。

2026-12-27 使用与 Go 单测相同的内存监护替身按实际时间检查。连续输入 1,924 帧、持续 125.061 秒后控制仍有效。回中后继续发送心跳、重复零值和状态查询，120.060 秒后收到空闲释放。隔离 ARM64 虚拟机覆盖 0.2.0 → 0.2.1、回退和六向输入。结果仅说明软件行为。

另一次按实际时间运行的联测由 Mac 原生签名端连接本机模拟 Bridge。用临时身份模拟本人验证，正常释放，在第 3 秒再次确认接管。第 300 秒快速确认资格已过期，当前操纵仍在继续。第 306 秒主动释放，模拟端累计接受 4,663 帧输入。此时再次接管需重新验证。该测试没有调用系统身份验证弹窗，也没有连接真机。

用 WebKit 加载桌面构建的前端资源，通过测试管道接入 Rust 签名和状态处理代码，再经本机环回连接 Go 模拟 Bridge。摇杆持续按住 125.024 秒，发送 1,844 帧非零输入。松手 120.515 秒后界面显示已释放。模拟取消没有触发接管，再次确认后建立第二次会话。首次验证后第 302 秒仍在接管中，主动释放后界面要求重新验证。此处计时包含状态轮询和界面刷新，系统弹窗与运动服务均使用替身。

[手柄界面用例](../tests/browser/pilot.spec.ts)用内存中的原生接口替身覆盖授权、取消、回位、步行、头部、叫声、释放和异常锁定。[Go 测试](../bridge/internal/farm/pilot_test.go)覆盖签名归属、回读、过期和乱序。[ARM64 虚拟机](../tests/vm/guest.py)没有网卡，原装中控由回环模拟服务替代。记录中的 `simulatedPad` 表示模拟端收到了释放请求。它不能用于推算实体制动时间或距离。现场操作与实际验收见[操纵指南](LOCAL-CONTROL.md)和[硬件清单](HARDWARE.md)。

## MicroDuck Farm 0.1.0 历史验收报告

本轮对象为模拟预览、公开站、单鸭授权和信令、独立设备模拟器、原生软件与 ARM64 服务。日期为 2026-12-22，证据时间统一用 UTC。没有实体鸭。本文所说的速度归零、行为退出、关节反馈、控制归属，均以软件中可检查的状态或请求为准。真实运动写入保持关闭。硬件验收另列在[第二阶段清单](HARDWARE.md)。

[本轮实测表](RESULTS.md) · [完整测量摘要](evidence/acceptance.json) · [可重算统计代码](../scripts/report.mjs) · [部署历史](evidence/deployments.json) · [离线截图浏览器](SCREENS.html) · [生产原图](evidence/production/) · [实机差距](HARDWARE.md)

## 提交前复查

下表记录 2026-12-22 UTC 在本地隔离环境复现并修复的问题。线上验收记录按原部署版本保留，部署历史中首个临时 workers.dev 地址已脱敏。

| 操作 | 修复后的行为 | 回归用例 |
|---|---|---|
| 重送已完成的踢球动作，再用原 ID 查询 | 拒绝重复、乱序和过期的包，保留原动作的执行结果 | [设备状态机](../tests/device.test.ts) |
| 其他控制方占用或保护触发时尝试修复手柄 | 维护流程保留原占用和故障。首次配对和合唱准备均要求逐关节确认卸力 | [设备状态机](../tests/device.test.ts) |
| 导出含授权头、Cookie、带空格的网络名称和附加调试字段的事件 | 隐去敏感值，只导出列明的事件与关节字段 | [诊断导出](../src/core/protocol.ts) |
| 同一 Bridge 重连，旧连接稍后关闭 | 控制台仍能收到新连接的应答，真正断开时才再次显示离线 | [Worker 集成](../tests/worker.integration.ts) |
| 旧授权检查、ICE 配置或 SDP 操作在重连后才结束 | 过期结果无法注销或重启新连接 | [连接时序](../tests/transport.test.ts) |
| 按住 W 再按 Alt，随后松开 W。跨端接管尚未批准时离开驾驶页 | 松键归零，离开驾驶页撤回申请，不续期迟到的控制权 | [输入](../tests/browser/control.spec.ts) · [交接](../tests/browser/pair.spec.ts) |
| 键盘快速跳转到演示，或浏览器禁用本地存储 | 同批可见性通知取最后一条。无法存储时仍可在内存中体验三鸭，真实列表保持为空 | [浏览器降级](../tests/browser/degrade.spec.ts) |

共通过 [29 项单元测试](evidence/review/device.tap)、[2 项 Worker 集成测试](evidence/review/worker.tap)、[Go 竞态检测](evidence/review/bridge.log.txt)和 [4 项 Rust 测试](evidence/review/rust.log.txt)。独立模拟器完成[授权、视频、操控与撤销](evidence/review/manager.json)、[20 轮三端争抢](evidence/review/competition-local.json)、[50 轮失联保护](evidence/review/guard.json)以及 [20 次直连和 20 次中继](evidence/review/rtc.json)。本轮使用快速模式，30 分钟连续驾驶仍沿用下文的历史基线。

最终本地版本通过 [61 项浏览器用例](evidence/review/browser-local.json)，包含 Chromium 与 WebKit 的 58 项常规用例、2 项跨端配对和 1 项切换与断网压力测试，全部首次通过。此前复跑曾出现键盘跳转后模型一直处于加载状态，记录到同一批通知先不可见后可见，修复后连续跳转 30 次均能显示降级视图。[60 个无障碍检查场景](evidence/review/axe-local.json)未报告违规。[20 次锁屏冻结](evidence/review/lock-local.json)均归零并释放视频，[20 次切鸭和 20 次离线](evidence/review/lifecycle-local.json)均确认停止。

[空目录构建与两套 Workers 配置预演](evidence/review/clean-build.txt)通过。[索引复建](evidence/review/index-build.json)比对了 40 个网页文件、39 个原生资源文件、ARM64 Bridge 及其 gzip 包，均逐字节一致。实机运动、蓝牙和异地网络仍需单独验收。

## GitHub Actions

[首次推送的构建](https://github.com/Jocs/microduck-farm/actions/runs/51124574290)对应 `5c08466`。Windows MSVC 生成 x64 NSIS 安装包，Android 生成 ARM64 调试 APK。下载的两个 ZIP 均通过完整性检查，SHA-256 与 GitHub 一致。[校验记录](evidence/github-artifacts.json)区分了归档和包内文件的摘要。Android 的 APK v2 签名通过 apksig 检查，包名为 `dev.microduckfarm.app`，最低 API 26，包含 ARM64 原生库和 FarmVaultPlugin。合并后的清单关闭了备份和明文流量。两端仍需安装和运行验收。

[Apple 任务](https://github.com/Jocs/microduck-farm/actions/runs/51124574290/job/157878809905)生成 macOS 应用、iOS 模拟器包与未签名设备包。下载后已核对三份文件的摘要、ARM64 架构、目标平台、版本和应用标识，并验证 macOS 临时签名。在 iPhone 17、iOS 26.5 模拟器上，两项 UI 测试通过，20 次后台切回均恢复只读，生成 12 张截图。

首次软件任务在 WebKit 批准访问后等不到模拟遥测。原用例在本地连过三次，限制直连并且没有中继时重现了相同超时。首次 CI 日志不足以确认运行器的网络条件。[独立设备用例](../tests/browser/standalone.spec.ts)现在让 Chromium 直连，让 WebKit 强制走仅监听回环地址的独立 TURN 进程。两者都经过真实的授权、信令和视频传输。WebKit 只在创建连接时使用本机中继配置。连接后、打开视频和断线重连时均从实际 WebRTC 统计核对路径。修改后在本地各通过两轮，均未重试。公网 TURN 仍待实测。

[第二次软件任务](https://github.com/Jocs/microduck-farm/actions/runs/51129676276/job/157896787130)通过了两种浏览器的独立设备用例，但 Chromium 轮询未采到仅持续 510 毫秒的 Chirp。让测试端在点击后延迟 850 毫秒读取，复现了已收到完成回执但当前动作为空的情形。[动作测试](../tests/browser/control.spec.ts)改为在点击前监听另一个按钮，锁定时记录设备的动作名称和禁用状态，之后检查完成回执、动作清空和按钮解锁。没有延长模拟动作。Chromium 与 WebKit 各运行常规和延迟采样两种情况各两轮，8 次均通过，未重试。

[第三次 Apple 任务](https://github.com/Jocs/microduck-farm/actions/runs/51133747914/job/157911015199)在第七次后台切回时已显示只读，但出现了 `Old control generation`。在停止回执和下一条遥测之间触发失焦，Chromium 和 WebKit 都重现了旧代次指令被拒绝的问题。修复后，同一终端、设备启动周期和控制代次复用已确认的停止结果。设备状态更新后原结果失效，拒绝和未确认的停止可以重试。保留了旧代次拒绝和 iOS 安全断言。[浏览器复验](evidence/review/browser-stop-resume.json)覆盖 16 次时序复现和 8 次关联操作，全部通过。使用新建的 [iPhone 17 模拟器](evidence/review/ios-resume.json)再次运行两项 UI 测试，20 轮后台切回均恢复只读，横竖屏合唱和全部停止也通过。

## 单行标题与页脚

在 13:56 版复现了平板与大屏上的 Wi-Fi 断行。修复后本地、预览、生产各用两种浏览器检查 36 个宽度。首页标题 72 组，官网与文档页页脚共 144 组，均为单行且没有溢出。核对两处来源链接，确认 Anton 与 DM Sans 已加载。[测量](evidence/single-line.json) · [平板标题](evidence/iterations/wifi-tablet.jpg) · [宽屏标题](evidence/iterations/wifi-desktop.jpg) · [手机页脚](evidence/iterations/credit-mobile.jpg) · [桌面页脚](evidence/iterations/credit-desktop.jpg)

本次另跑 lint、类型检查、25 项单元与本地及正式站各 10 项页面视觉测试。[回归断言](../tests/browser/site.spec.ts)可用 `pnpm exec playwright test site.spec.ts --grep 'visual '` 复验。下文为前序完整测试，当时的原生包和连续驾驶数据未因网页排版变动重新生成。

## 13:56 UTC 玩法更新

- [正式站](https://microduckfarm.dev/#play)先展示探索、踢球、追光和合唱，再介绍多鸭、跨网和多端。跨网操控标为待实测，AI Agent / MCP 放在未来计划。桌面和 App 下载弹窗解释当前状态，不分发未签名包。接入图解区分首次安装和收到邀请两种路径。
- [浏览器](../tests/browser/missions.spec.ts)检查首屏头部与指针关联、暂停及恢复、黄带拖动与按键、四种玩法深链和停止。[分镜巡览](../tests/browser/tour.spec.ts)核对页面顺序、弹窗焦点、快速接入与慢加载下的导航位置。[小屏记录](evidence/pitch-layout.json)包含两种引擎、13 个视口、三个状态的 78 组实测。
- [自主踢球](https://microduckfarm.dev/app/demo?panel=football)只允许在隔离模拟器中显式接管后开始。三个[设备用例](../tests/device.test.ts)核对实时球位、脚的选择、完整越线、射偏、射高、中止与实机拒绝。浏览器另查设备态、进球计数、下一球和 STOP。[监护](evidence/guard.json)共 50 轮，包含 10 轮踢球进程超时或被强杀。每个环境的 20 轮三方抢控中有 5 轮踢球。
- Chromium 与 WebKit 合计[本地 59/59](evidence/browser-local.json)、[预览 57/57](evidence/browser-preview.json)、[生产 57/57](evidence/browser-production.json)。生产两次真实过期用例用时 310.309 秒和 308.610 秒。三个环境各核对 60 种页面状态，每个环境自动无障碍检查通过 1370 次，未报告违规。生产另用 [40 个全新浏览器上下文](evidence/loading-production.json)检查默认动效和加载，五种视口的首页就绪范围分别为 845–1143 ms 和 938–1860 ms。最终分组内无跳过或重试，此前遇到的错误和复测见下文。
- 最新汇总见[实测表](RESULTS.md)。本轮复验 Web、原生启动、模拟足球、独立控制权争抢和进程监护。独立 WebRTC、三鸭三终端连续 30 分钟、Linux VM 与 Android 编译验证保留同日早先结果，未为页面更新重复执行。这些记录不能推断实体鸭的执行效果。
- [部署手册](DEPLOY.md)分别记录预加载与正式切换。预览与正式域名的版本、配置和备份见[发布核查](evidence/release-check.json)。生产服额外关闭本地服务实测，11 个[站点端口](evidence/production-no-dev-server.json)在前后均无监听。按 [README 快速检查](../README.md#quick-demo-check)从网页接管、命中、回正、重试、换鸭、离线拒绝、打开完整控制台、退出并核对空列表。[两次独立复验](evidence/browser-offline-site.json)单列。

## 08:49 与 11:07 UTC 历史基线

首版于 08:49 UTC 部署，[首版结论](evidence/first-release/acceptance.json)保留作为回退参考。首轮验收后发现合唱开始与停止可能交错执行，手机横屏的退出控件也可能被遮挡。[并发回归](../tests/chorus.test.ts)、[横屏和安全区前后对照](DESIGN.md#横屏与系统安全区)及下文的失败记录说明了修复经过。

[发布前复查](evidence/preflight-revision.json)确认域名、Worker 与原部署均匹配。修复版在 10:59 UTC 更新预览站，完成 53 项浏览器检查和独立争抢复测。11:07 UTC 部署至 [microduckfarm.dev](https://microduckfarm.dev)。[发布复核](evidence/baseline-1107/release-check.json)确认两个最新部署的构建摘要均与工作区、对应的本地归档一致。临时修改备份配置的副本后，发布准备检查按预期拒绝使用该副本。

11:11:00–11:12:22 的[默认动效加载](evidence/baseline-1107/loading-production.json)覆盖正式域名上 40 个全新 Chromium 和 WebKit 上下文。两种浏览器各用五个视口打开四个入口。首页就绪分别为 774–842 和 811–1021 ms。十次从首页进入演示，渲染器均为 ready。没有横向溢出、意外 HTTP 错误、脚本报错或外站请求。带宽未做限制，未清除操作系统或 CDN 缓存。

11:11:57–11:13:11 另开[系统 Safari 无痕窗口](evidence/safari.json)，从官网第三幅分镜进入合唱。初始仅选择 Pip，Dot 离线。勾选模拟场景确认，再选 Echo。两只分别显示卸力已核实并准备完成后才可开始。两只先等拍，再显示不同声部，声音保持关闭。两个单独退出键与全停键同时可见。Echo 离开后 Pip 等待，按回车收到全部停止回执，确认复位，开始按钮禁用。关闭面板后控制台只读，退出模拟后设备数为零。该窗口没有建立共享房间。

[本地完整软件测试](evidence/pipeline.json)通过，原生构建与系统验证单独执行。两引擎合计本地 55/55，预览 53/53，生产 53/53，均无跳过或重试。各环境核查 44 种页面状态，自动无障碍扫描未报告违规。生产两次真实过期用例分别耗时 307.614 和 310.254 秒，包含申请和拒绝检查。三鸭三终端实际连续运行 1800.002 秒。逐秒 1800 份样本均有新增驾驶输入与解码帧。无意外停驶、会话释放或遥测过期。直连、回环 TURN、监护和原生运行结果按类别列入[11:07 版验收摘要](evidence/baseline-1107/acceptance.json)。

## 环境与复验命令

开发机为 Apple Silicon M4 Pro、48 GB、macOS 27.4。Git 2.54.0，Node 22.22.3，pnpm 12.16.1，Wrangler 4.176.2，Go 1.27.5，Rust 1.100.1，Xcode 27.3（27C47），XcodeGen 2.45.4。Playwright 1.66.1 使用 Chromium 161 与 WebKit 27.2。独立视频 peer 用 Google Chrome 159.0.8154.113 和 Go Pion，视频由测试进程生成，全部在授权的本机回环与隔离身份间传输。公网浏览器访问 Cloudflare 主机，无需本地开发服务器。

| 代号 | 根目录命令 | 平台和证据 |
|---|---|---|
| T | `pnpm test` | Node，25 项。用可控时钟检查设备状态、输入时序、帧时间戳和成本指标，另测清理重试与拒绝。[TAP](evidence/device.tap) |
| W | `pnpm run test:worker` | 先起 `pnpm preview`，SQLite DO 和真实 WS，2 项。[TAP](evidence/worker.tap) |
| B | `pnpm run test:all` 或 `pnpm run test:deployed production` | [本地](evidence/browser-local.json)、[预览](evidence/browser-preview.json)、[生产](evidence/browser-production.json)。按文件名和编号查测试标题、浏览器、时间及重试次数。公网复测只触及模拟授权 |
| G | `source scripts/tools.sh` 后 `(cd bridge && go mod verify && go vet ./... && go test -race -count=1 -v ./...)` | 真实 Go 服务、只读参考接口、监护进程和安装事务。[测试名、逐轮延迟](evidence/bridge.log.txt) |
| S | `pnpm run build:native && pnpm run build:peers` 后 `(cd src-tauri && cargo test --locked --lib)` | Rust russh 对隔离 Go SSH 服务与离线 TLS 服务。4 项，含拒绝分支。[结果](evidence/rust.log.txt) |
| V | `pnpm run test:linux-service` | 无网卡 ARM64 虚拟机与实际 systemd 安装包。[实测](evidence/linux-service.json) |
| K | `pnpm run build:peers && pnpm run test:guard` | Node 手动、探索、追光、人物、踢球五种进程与独立 Go 监护。[50 轮](evidence/guard.json) |
| R | `pnpm run test:all` 内的 `tests/rtc.mjs` | 三个独立设备、三个浏览器上下文、实际视频、真实 TURN 候选。[短测](evidence/rtc.json)、[逐次记录](evidence/rtc.ndjson)、[长测](evidence/soak.json)、[逐秒记录](evidence/soak.ndjson) |
| L | `pnpm run test:all` 内的 `tests/lock.mjs`、`tests/browser/lifecycle.spec.ts`、`tests/competition.ts` | Chromium CDP 冻结、断网事件及三端 WS 争抢。公网运行见[发布手册](DEPLOY.md) |
| I | `pnpm run build:ios && pnpm run test:ios` | iPhone 17、iOS Simulator 26.5、真实本地 WebView、XCUITest。[生命周期](evidence/ios.json)、[画面](evidence/ios/) |

[测试记录脚本](../scripts/test-evidence.mjs)只提取通过的测试名、统计和预期的构建属性，不归档命令行原始输出。全量本地命令从根目录运行，先按 [README](../README.md) 准备各工具链。设置 `FARM_NATIVE=0` 时仍运行适用的 Rust 测试、Guard、Web、Bridge、RTC 和长测，原生包可单独构建。设置 `FARM_QUICK=1` 会省略干净安装、30 分钟长测和末尾原生构建，保留短 RTC 与安全回归。VM 与公网单独运行。不要用缩短时钟的预览替代生产票据过期测试。

### 安装包与服务的独立复验

V 使用 [Ubuntu Minimal Noble arm64](https://cloud-images.ubuntu.com/minimal/releases/noble/release/) 的 `ubuntu-24.04-minimal-cloudimg-arm64.img`，实测系统为 24.04.5 LTS、systemd 255、内核 6.8.0-155-generic。镜像 SHA-256 为 `7796da5675bf13d2a9b7308b51b655433c4d405b5740994c75bab60ecb72b200`。发布目录会更新。镜像不匹配时取对应历史版本或按上游签名重新核验后再更新锁定值。测试不会执行未知镜像。

准备 Python 3.11+、xorriso、QEMU 和 AArch64 UEFI，本机 QEMU 11.1.3 通过 HVF 运行。把已核验镜像放在 `.work/vm/ubuntu.img` 或指定 `FARM_VM_IMAGE`。固件路径默认为 `/opt/homebrew/share/qemu`，可用 `FARM_QEMU_FIRMWARE` 覆盖。[主机脚本](../scripts/linux-service.py)只创建一次性覆盖层并挂载只读测试盘，`-nic none`。来宾只允许 lo。[来宾脚本](../tests/vm/guest.py)检查唯一主机名、挂载和初始状态后执行安装。请勿单独在宿主机运行来宾脚本。TLS、哈希比对、服务权限、故障与回退均在来宾执行。没有通过 SSH 连接用户网络上的任何主机。

## PRD 8.1 的 01–13 映射

下表每行的命令代号指向上节。文件位于 [tests](../tests/)、[Rust](../src-tauri/src/)、[Go](../bridge/internal/) 或对应平台目录。每个编号待实机确认的剩余部分见 [HARDWARE 逐项表](HARDWARE.md)。浏览器内使用观察器读取虚拟鸭发出的真实状态消息，不给页面注入伪成功回执。

| 编号 | 命令、测试文件与用例 | 预期 | 软件实测 |
|---|---|---|---|
| 01 | S `ssh.rs · real_ssh_transfer_and_recovery`，G `install_test.go · TestInterruptedBadHashHealthyReuseRecoveryAndRemoval`，V | 桌面和手机安装角色可分别中断重试，保留原始数据 | SSH 客户端实传包，拒绝权限不足、坏摘要与断传。首装、已装复用、卸载后另一角色重试均成功。来宾验证只有一组 Bridge 与监护服务，模型和标定字节不变。两种角色共用 Rust 实现，尚未在两台物理终端连鸭 |
| 02 | W `worker.integration.ts · 02 DO`，B `pair.spec.ts · 02` 的申请、片段、过期、独立名单四组 | 邀请只给一只鸭，需管理端同意，只能成功一次，撤销后无效 | 两端争兑仅一端获准。独立手机视口与 Web 各自取得 A。新增 C 不同步，移除只影响本机，重复添加打开已有卡片。核对 fragment 清除、无 Referer、过期 410 和无权 403 |
| 03 | T `device.test.ts · stable id`，B `site.spec.ts · 03 rename`，V 地址变更和重启 | 名称和地址不充当身份，重启无自动移动 | 检查短标识、同名卡片、选中持久化和归零。虚拟机由同一个受信根核验同一身份，重建服务后旧会话被拒 |
| 04 | T `device.test.ts · target, generation, chronology`，B `control.spec.ts · 04`，L `lifecycle.spec.ts` | A 先停，B 查看，迟到和重复动作无效 | 检查目标、回执、旧代次、乱序、A 末速和 B 未取得控制。左右踢球、鸣叫、坐下、回 HOME、保持与卸力分别操作。超时只查结果 |
| 05 | T `three terminals`，W `02 DO`，B `pair.spec.ts · handoff`，L `competition.ts` | 至多一个运动来源，停止和交接无需二次争抢 | 三端每轮恰一人获得权限，两份越权写拒绝。旧端先归零，新端再操作。AI、原中控、手柄和未知占用触发保护，旧包拒绝 |
| 06 | T `measured and target differ`，B `control.spec.ts · 06`，G `probe_test.go · TestReferenceReadOnly`、`TestMissingStaleAndDenial` | 15 个关节显示反馈和目标，缺测保持未知，状态过期冻结 | 检查投影、转头、姿态图旋转缩放、选中行、关节缺测、ToF 及 stale。V340 只报在线数量时不伪造角度。左右及俯仰的实物映射仍待标定 |
| 07 | T `pair, HID and virtual fault`，B `control.spec.ts · 07 controller` 和 `pair.spec.ts · preemption` | 首配安全门、灯态、发现、HID 和虚拟输入分层可恢复 | 模拟慢闪、快闪、候选、实体与虚拟层故障、重连、忘记。模拟手柄接入时两端退回查看，断开无自动接管。未使用真实蓝牙 |
| 08 | T `behaviors progress`、`simulator fault matrix`，B `control.spec.ts · 08 exploration`、`missions.spec.ts · Four mission links`，T `Auto soccer`，K `guard.mjs`，G `TestSurvivesKills`，L `competition.ts` | 自主活动按条件开始、退出，断连与进程失效可控 | 核验避障、暂时驾驶和恢复、拖动红点、人物跟走确认、目标丢失、足球射门计分、再开一球和四种模式结束。模拟设备进程被杀后由独立监护发出退出请求。超时仍存活的设备拒绝迟到指令 |
| 09 | T `simulated BLE preparation` 和 `chorus.test.ts`，B `control.spec.ts · 09 synchronized parts`、[声音观测](../tests/browser/sound.ts)，I `testChorusStop` | 两只合唱，区分等待、实际声部和退出，可单独恢复 | 分别确认卸力与准备。验证同拍、两种实际合成波形、加入第三声部、休止、单只退出、等待、全停及音库缺失。逐鸭检查 mode、part、owner 与速度清空。核对迟到的加入回执、新场次隔离和未确认成员 |
| 10 | R `rtc.mjs`，T `remote path requires vision`、`metrics.test.ts`，B `standalone.spec.ts · 10 full Web console` | 真实 WebRTC 帧、单路视频、远程低速、停止和强制中继 | host / host 与 relay / host 各 20 轮。独立浏览器还通过本地 Worker 完成管理确认、实际视频、驾驶、冻结、恢复、撤销。TURN 为回环测试进程，未经过家庭宽带或手机蜂窝 |
| 11 | T `clock.test.ts`，B `degrade.spec.ts · 11 touch`、`control.spec.ts · 04 / 11`、`suspend.spec.ts`，L，I | 视频停止或失焦即结束持续输入，恢复只查看 | 停止取帧、画面时间不可读、触控取消、重叠挂起、失焦、切换和掉线均检查归零、释放、重新订阅。浏览器冻结和 iOS 模拟器切后台分开运行 |
| 12 | S `network.rs · offline_tls_reconnect_checks_root_name_session_and_grant` 与 `ssh.rs`，G `TestOfflinePinnedLAN`、`TestDeniedMotionAndRedactedSummary`，T/B 诊断导出 | 无外网可用有效本地凭据，主机变化拒绝，诊断无敏感值 | 切换 TLS 根、身份、授权、SSH 指纹，旧凭据与会话失败。断外网来宾仍可重连。按鸭筛日志、暂停搜索、预览和下载脱敏 JSON |
| 13 | S `real_ssh_transfer_and_recovery`，G `TestUpgradeRollbackAndForeignUnits`、`TestBothUnitsMustStartInOneTransaction`、`TestRejectCorruptServiceAndVersionOnRollback`，V | 升级失败可恢复，卸载不损坏原系统 | 在实际 systemd 注入启动失败，恢复旧槽并重试，验手工回退、篡改阻断与离线撤销。卸载后第二次卸载幂等，参考服务、标定和模型保持可用 |

### 计时与样本解释

P95 取从小到大第 `ceil(0.95 × n)` 项。T 由虚拟时钟推进，五类场景各跑 20 轮，最大手动归零 225 ms，最大自主退出 850 ms。其余下列数字使用真实经过时间。虚拟结果不与真实采样合并。

R 使用已授权设备，从浏览器开始建立会话起，至 DataChannel 首个合法状态和实际解码回调首帧止，包括 WS 信令与协商。此计时不含配对、启动浏览器或人的操作时间。两条路径的第一轮各额外观察 3 秒，随后每轮 1.2 秒，停止后检查鸭端 owner 和全部速度。年龄由每一帧中编码的 24 位毫秒时钟与取帧时同一主机的时间差得到。只统计成功解码的图像。不是用网络往返时间推算。两条路径都处在本机，结果不能推断真实互联网 8 秒目标。

[本轮连接和视频数据](RESULTS.md)逐条列出起止、实际候选、样本量、首状态与首帧的最小值、P95、最大值、解码帧和画龄范围。两条路径均在回环验证。生产签发代码保留白名单和配额，未配置 Cloudflare TURN 凭据，未开通付费中继。

### 独立失联监护

监护独立于网页、Worker 与可能被 SIGKILL 的进程。手动限时 205 ms，自主心跳限时 810 ms。K 每种故障 25 轮，各含 5 次手动与 4 个自主模式各 5 次。G 单独运行 20 轮失联和 20 轮杀进程，每轮监测两类请求。[时延表](RESULTS.md)用监护端单调时钟从最后一次有效输入或心跳量至软件发出零速度或退出请求。收到端口关闭会早于超时处理。所有硬件确认字段均保持 `false`。

两类软件请求在本轮全部满足 300 和 1000 ms 目标。机身站稳时间、惯性位移、断电、真实控制服务能否收到退出，以及执行器是否确实执行均未验证。

## 问题与复测记录

| 观察 | 处理 | 复核 |
|---|---|---|
| 短横屏时接管按钮只露出一部分，自动点击会先滚动并掩盖裁切 | 横屏改为两列，点击前检查边界和四角命中 | [对照和复查](DESIGN.md#踢球准备弹窗)覆盖准备、接管和按键命中 |
| 打开下载弹窗后点 Games，延迟初始化演示时标题滑出视口 | 预留与实测一致的面板空间，在浏览器中延迟加载并定位标题 | [七种尺寸双引擎记录](evidence/games-anchor.json)显示正式站偏差小于 1 px |
| 较早的预览复测和生产争抢测试触及共享发码配额，首次玩法上线的部分边缘节点短时缺失脚本，后续预览仍出现过一次资源 404 | 保留线上限额，分开执行名单测试。提前分发新 JS 和 CSS，切换时校验所有哈希资源 | 同一版本独立核对，按环境复跑浏览器用例。13:59:48 UTC [发码返回 429 后已撤销房间](evidence/iterations/competition-quota.json)，14:00:04 UTC 重新启动[争抢测试](evidence/competition-production.json)，20 轮均通过并已清理。[部署记录](DEPLOY.md)。较早一项被打断的过期测试未能确认清理一间未授权模拟房间，配对码限时 5 分钟，沙盒自动过期 |
| 桌面自动化服务无法建立连接，测试脚本格式化后又出现启动语法错误 | 保留独立启动与验签步骤，修复入口函数，另开加载相同资源的 Tauri 测试窗口 | 本地原生 WebView 通过 15 项检查，未连接现场设备 |
| [早期 30 分钟记录](evidence/soak-interrupted.json)完整经过 1800 秒，但中途收不到新状态。另一次[短测](evidence/rtc-interrupted.json)只完成 16 路连接 | 当时的 Wrangler 开发目录仍被文件监视，改动无关文件可关闭测试中的 WebSocket。用 [isolated-worker.sh](../scripts/isolated-worker.sh) 在单独临时目录冻结实际 Wrangler bundle，分组创建 SQLite 数据，进程退出后清理 | 两种实际 ICE 候选各 20 轮跑完。另有[第一次持续通过的记录](evidence/soak-earlier.json)，06:58:30–07:28:30，35,395 个解码帧、画龄 P95 37 ms。后续收紧断续检测 |
| [下一次长测](evidence/soak-timeout.json)在约第 1454 秒出现调度间隙，最长状态间隔 281 ms，独立监护在 247.442 ms 发出归零。视频仍在解码且没有一秒过期，连续驾驶已被打断 | 同时发生过本机大型模拟器的关闭，未确认唯一原因。原结果保留为失败。改为监护意外超时立即收回驾驶权，后续迟到速度不能重新启动。持续检查每秒驾驶状态、累计输入间隔和起始归零时间，要求最大输入间隔小于监护的 205 ms 门槛 | K 逐轮核实过期后迟到指令被拒。完整重新跑 1800 秒，结果单列。保留[早期中断](evidence/soak-interrupted.ndjson.gz)、[首次通过](evidence/soak-earlier.ndjson.gz)、[超时运行](evidence/soak-timeout.ndjson.gz)以便复查 |
| [首次 VM](evidence/linux-service-first.json)密集安装和模拟失败恢复时触发 systemd 启动限流 | 维护期间先有序停止两个服务，只清理 Farm 自己的失败计数。成组启动后逐一确认，独立核验两个服务文件及二进制。启动竞争时等待监护套接字有上限 | Go 事务测试与隔离 Ubuntu 实际安装重跑。见[虚拟机证据](evidence/linux-service.json) |
| WebKit 抓图时锚点回滚，部分章节重复。手机横屏、手势退出及原生后台存在独立生命周期分支 | 增加可见区域、离屏、控制取消、恢复只读断言，调整窄屏布局，原生端转发窗口生命周期 | Chromium、WebKit 分别重走关键场景，XCUITest 另做 20 轮前后台。参见[视觉对照](DESIGN.md) |
| Windows、macOS、iOS 可执行文件中包含本机编译目录 | Rust 路径重映射，iOS 导出副本去掉对象调试路径，保留 Xcode 测试原件 | 对导出目录检查 UTF-8 和 UTF-16LE 本机目录字节，未发现残留。Windows 安装器解压校验四个载荷 |
| Android 目标检查发现 Tauri 插件配置类型无法推断 | 显式选择 Wry Runtime，新增隔离清单测试、Android Rust 交叉检查和 Clippy | [交叉检查](evidence/android.json)已通过。未进行 Android 运行验收 |
| 预览初始域名 TLS 连通失败、区域分析脚本注入被 CSP 拒绝 | 独立预览子域、禁止 HTML 中间改写、保持 CSP、补齐 favicon | 逐项比较线上与本地 HTML、资源和响应头。见[发布手册](DEPLOY.md) |

### 合唱和小屏操作

- 从首版新建四个并发用例，[其中三项失败](evidence/first-release/chorus-before.txt)。停止后仍可能收到加入成功的回执，重复准备可覆盖演出，过时的停止还能影响另一个场次。已对已请求和已加入的成员分别计数，让每条退出指令绑定发起会话与场次。晚到的回执不能恢复演出，未确认的停止会单列。见[回归测试](../tests/chorus.test.ts)。
- [首版横屏](evidence/first-release/webkit-844-chorus.jpg)和 iPhone 模拟器暴露了不同遮挡。原生首次点开始时误触遮罩并关闭弹窗，随后发现状态栏和单只退出仍有裁切。修复后在 5 个宽度和两种引擎做[12 项专项复测](evidence/browser-chorus-layout.json)。对开始和全停按键检查视口、四个角的命中及至少 44 px 高度。桌面按回车停止，触屏直接轻触，停止后清除现场确认。[前后对照](DESIGN.md#横屏与系统安全区)。
- 通过 AnalyserNode 观察原 Web Audio 图的增益输出，按钮启用前和静音后均无新音符。浏览器拒绝恢复声音时，播放按钮回到关闭状态并提示。高声部休止时原本仍会张嘴，现由模拟器和声音共读[同一音序](../src/core/score.ts)。这些测试不涉及麦克风、实机扬声器或蓝牙。

## 工程与打包复核

- [干净安装记录](evidence/clean-build.txt)来自单独的临时目录。按锁文件安装 136 项，lint、类型检查和 25 项单元通过。Vite 8.4.4 重新构建，dist 与候选目录逐字节一致。两个目标的 dry-run 均记录上传大小和 gzip 大小，包含两个 DO、Assets、版本与正确的阶段变量。Go 模块校验、vet、race、Rust 格式与 Clippy 检查通过。
- [仅用 Git 跟踪的文件复建](evidence/index-build.json)用 `pnpm run test:rebuild`。执行[复验脚本](../scripts/index-build.py)时，将索引导出至空临时目录，从冻结锁文件开始。不复制本机 node_modules、.work 或既有产物。重跑 lint、类型、单元和构建，比较 dist、dist-native 和 Linux ARM64 原件与 gzip。四者逐字节匹配。另做 Go 模块校验、vet 和 Rust 离线锁文件元数据检查。
- [管理端独立操作](evidence/manager.json)可用 `pnpm run test:manager` 一键重跑。[启动脚本](../scripts/manager-check.sh)创建独立 Worker 与私有临时目录，使用与 `pnpm sim Pip` 和 `pnpm sim:manage Pip` 相同的模拟器、监护与管理程序。两个浏览器上下文检查来源限制、单鸭申请和管理端批准、空闲后视频解码、键盘驾驶、明确停止和撤销。运行结束清理临时身份及 Worker 存储。
- Linux ARM64 文件为 `artifacts/duck-bridge-linux-arm64`，SHA-256 为 `b9a44faf12776e4800a8c6cc6bcc611e5dc4249c87accf7e1249980e80bd2bb2`。确定性 gzip 为 `d77e29f4e9202228b54cecc2a52a151f68eb40add09e8216b59c60e37a7dd11c`。进入 artifacts 执行 `shasum -a 256 -c SHA256SUMS`。宿主机没有安装或启动 ARM64 系统服务。
- [Windows x64](evidence/windows.json)通过 Rust GNU、Zig 0.15.2 与 NSIS 3.12 交叉构建。程序为 GUI 子系统，启用 ASLR、高熵地址与 NX，含资源，加载器等于官方 NuGet 包的 x64 文件。核对 ZIP 文件一致性、NSIS CRC 与 LZMA 解压后的 EXE、DLL、README 和声明各自 SHA-256。两包无分发签名。当前没有 Windows 运行环境，尚需在安装 WebView2 Runtime 的 Windows x64 上执行启动、凭据、断网、升级和卸载测试。Windows 原生构建命令为 `pnpm run build:windows`。
- [Android](evidence/android.json)已执行 Rust 类型检查、Clippy 与清单幂等测试。[插件 JVM 验证](evidence/android-kotlin.json)用临时 Java 21 运行时、Kotlin 2.2.21、Android 平台类和 Cargo 锁定的 23 个 Tauri Kotlin 文件，校验 26 个输入包的 SHA-256。模拟 Gradle 生成的 DEBUG 常量，实际编译插件，再通过[反射检查](../tests/FarmVaultContract.kt)验证 Activity 构造器、权限别名、access 命令、回调与生命周期签名。Tauri 有 6 个弃用警告，项目插件无警告。命令见 [README](../README.md)。宿主机无 Android SDK、NDK、已配置的完整 JDK 或 Android 模拟器。APK 的生成与签名检查见[云端构建](#github-actions)。系统弹窗和 Keystore 运行未验证。复验时准备 JDK 21、SDK 和 NDK，设置 `JAVA_HOME`、`ANDROID_HOME`、`NDK_HOME`，执行 `rustup target add aarch64-linux-android`、`pnpm run build:android`。用 arm64 模拟器或设备 `adb install -r` 安装产物后检查首次局域网许可、拒绝恢复、Keystore、触控取消、前后台和导出。
- [CI](../.github/workflows/verify.yml)含软件验证、macOS 与 iOS、Windows MSVC、Android。各提交的执行记录见[工作流历史](https://github.com/Jocs/microduck-farm/actions/workflows/verify.yml)。脚本不自动向商店或 Cloudflare 发布。前端和原生声明见[许可清单](LICENSES.md)。

### 实际启动与安装

- [macOS](evidence/macos.json) 于 13:48:35 在 Apple Silicon 上启动临时签名的正式包，复核进程和 ZIP 签名。系统桌面自动化没有连通，交互改在[同资源的独立 Tauri WKWebView](../src-tauri/examples/sandbox_check.rs)进行。15 项通过，覆盖空列表、安装入口、模拟三鸭、3D、左脚射门得分、中路重开、中断停止、健康与退出。窗口未注册真实设备命令。[上版独立操作](evidence/baseline-1107/macos.json)留作历史参考。
- [iOS](evidence/ios.json) 于 13:48:38.844–13:52:27.532 使用 iPhone 17、iOS 26.5 Simulator。XCUITest 两项通过，20 次切到后台后均回只读。复看 12 张画面，覆盖模拟操纵、横竖屏、停止、健康、单鸭授权、现场入口以及演出。首次安装截图捕捉到弹窗切换的中间帧，补充了搜索及身份核验按钮都已出现且禁用的断言，再重跑完整测试。[最终安装画面](evidence/ios/native-installer.webp)。另在 13:52:32–13:52:47 从 ZIP 解压、安装并启动[导出副本](evidence/ios/exported-app.webp)，核验安装后可执行文件相同，并复查 macOS ZIP 代码签名。设备目标为未签名构建。详见 [Apple 包验证](evidence/apple-export.json)和[归档脚本](../scripts/ios-package.sh)。模拟器无法检验实体手机权限弹窗、分发签名和真机蓝牙。
- [Linux](evidence/linux-service.json) 在 08:50:32.375–08:54:08.320 完成 14 项。隔离虚拟机内通过两个回环私有地址核验更址后保持同一身份。244 次参考接口读取，拒绝运动。对 Bridge 执行 SIGKILL 20 次，监护保持运行，服务 2092–2134 ms 重启，旧会话不能恢复。独立监护中断后服务对在 2124 ms 恢复。这里计的是服务可用时间，停止请求另由上表计时。重试升级、回退、撤销和卸载通过。证据经独立虚拟串口回传，避免系统登录提示干扰结果。

### 首次收紧连续性要求后的 30 分钟

[长测摘要](evidence/soak-verified.json)与[每秒记录](evidence/soak-verified.ndjson.gz)来自 08:16:14.046–08:46:14.106。实际运行 1800.002 s，收齐 1800 次观测。三个独立进程分别服务三个浏览器会话，Pip 推送一路视频并持续低速驾驶，Echo 和 Dot 仅传遥测。使用隔离 Wrangler、真实数据通道和 host 候选。三端分别为 19.617、19.616、19.616 Hz，状态最大间隔分别为 132.5、132.9 和 126.3 ms。三端过期、会话释放和非计划中断均为 0。

本轮接受 20445 次驾驶输入，输入最长间隔 114.111 ms。最后执行停止，未发生监护超时。解码 35286 帧，呈现 35083 帧，画龄 P95 为 166 ms，最大 257 ms。接收约 0.494 Mb/s，WebRTC 计数器记录 26 帧丢弃、丢包 0。三进程单核 CPU 均值约为 13.14%、0.27% 和 0.28%，RSS 峰值约 225.8、93.6 和 93.7 MiB。主进程 RSS 从约 176 MiB 增长至 226 MiB，30 分钟不足以排除长时内存增长。温度均为模拟值。

该轮结束后，运行中的外层脚本因文件行位置发生变化，在读取最后的条件结束语句时失败。上面保留实测记录，整条命令未计为成功。[验证脚本](../scripts/check.sh)改为启动时完整解析主函数，减少运行时编辑对已启动测试的影响。

### 首个统计周期出现零计数

09:49:59.449–10:19:59.509 的[下一轮](evidence/first-release/soak-startup.json)运行了 1800.002 秒，仍按失败计入[命令记录](evidence/first-release/pipeline-startup.json)。[原始观测](evidence/first-release/soak-startup.ndjson.gz)的第一秒出现驾驶状态为真、浏览器已发出 11 次周期输入、最近一次独立进程统计中的已接受数为零。第二秒已接受数为 12。全程解码 35063 帧，未出现其他中断标记、数据过期或控制权释放。单靠这些数字无法证明第一秒的连续性。

设备统计此前按 1 Hz 缓存，与浏览器实时读数处于不同时间点。改用独立进程只读 IPC 快照，额外记录设备端最长有效输入间隔。现在要求三路遥测、实际视频解码与呈现、第一笔有效输入都就绪后才启动 1800 秒计时。沿用应用的 65 ms 输入周期。逐秒要求已接受输入和解码帧都增长，非驾驶端始终空闲，起止差值用于汇总。首秒仍做完整断言。当前轮结果见[实测表](RESULTS.md)。

## 公网诊断经过

公网测试仅使用自主创建的模拟身份。域名、部署与还原记录见[发布手册](DEPLOY.md)。[首次 HTTP 验证](evidence/http-initial-production.json)和[首版直连](evidence/http-production-direct.json)的每组 46 个路径检查中包括 9 个预期 404，28 份构建资源与本地逐字节一致。

本轮[直连](evidence/http-revision-direct.json)与[浏览器回归前复核](evidence/http-production.json)都得到相同生产版本，分别核对了 52 个路径检查，其中有 9 个预期 404。34 份资源逐字节匹配，含供未刷新标签页继续加载的 6 个旧版分块。每次均验证内容、Content-Type、证书、阶段、版本、缓存、模拟边界、WS 101、遥测和撤销。生产网页没有从本地服务器加载资源。本地隔离的 30 分钟 WebRTC 负载与这一轮公网验证并行执行。

### 三端争抢和网络分歧

本轮[预览](evidence/competition-preview.json)及[生产](evidence/competition-production.json)各完成 20 轮，各拒绝 40 次越权写入，均无旧输入重放。最后一次有效续租至自主退出分别为 111–191 和 96–163 ms。两次结束都已清除测试房间。

在 09:06:14.653 开始的[完整 20 轮](evidence/first-release/competition-production.json)中，每轮预先生成同一控制代的三个申请，严格要求 1 次授予、2 次拒绝。三端同时发相反方向的命令，只接受驾驶端正向输入。核查三端都观察到同一代正向运动，观察端停止后，断开前后的旧命令均不能执行。每轮还会重获控制，轮换三种自主行为，主动切断驾驶端。最后一次有效续租至退出为 99–200 ms，另一个观察端看到归零用时 106–226 ms。重新连接均回到只读，越权运动与重放均为零。此项为三个独立 WebSocket 会话，浏览器和原生端另列。

以下六次因链路或时效未走完整流程。它们分别保留，均不记入最后的 20 轮，测试过程中未更改 240 ms 驾驶包时限或 1 秒自主退出要求。

| 开始 UTC | 完整轮数 | 中断位置与处理 |
|---|---:|---|
| [08:53:42](evidence/competition-production-timeout.json) | 13 | 第 14 轮驾驶包到达时过期，另两端无驾驶权，观察到的速度为零 |
| [08:55:36](evidence/competition-production-incomplete.json) | 0 | 第一次接管只有一个回执按时到达，后续观测速度为零 |
| [08:56:29](evidence/competition-production-network.json) | 0 | 登记后 TLS 建连超时，清理未获确认。下文单独核验 |
| [09:01:03](evidence/competition-production-packet.json) | 3 | 自主模式申请返回代次失效，拒绝继续 |
| [09:03:14](evidence/competition-production-old.json) | 5 | 驾驶包抵达时已超过时限，未执行 |
| [09:05:22](evidence/competition-production-distance.json) | 0 | HTTPS 已走本机已有出口，WebSocket 客户端单独建连，驾驶包全部过期 |

用同一主机的 HTTPS 与 WS 请求分别观察边缘入口，复现了 NRT 与 AMS 的差异。修正测试中 ws 库自建连接绕开 Node 已配置 HTTPS agent 的问题。按本机现有网络配置重跑，两种请求均到 NRT。跨网延迟依然受链路影响，生产遇到过期指令仍会拒绝。稳定链路的一次完整测试不能据此推断所有 WAN 环境都能驾驶。

第三次建连中断后，丢失响应的测试进程已经结束。通过 [Cloudflare 官方 Durable Object SQL 接口](https://developers.cloudflare.com/api/durable-objects/namespaces/methods/query/)按该次创建的精确毫秒、模拟名称、管理端、皮肤、空 Bridge、零授权访客、无有效待审请求和零 WS 凭据共同限定。命中单个本次测试记录，只删除这一行。立即复查 0 行，约 2 分钟和 32 分钟后又各复查一次，仍为 0。删除后立即从匿名 HTTP 复查为 403，未把这次响应写成 404。原管理凭据没有保存。[复查记录](evidence/competition-production-cleanup.json)不含身份和凭据。后续清理对本次身份重试并单独读回确认，删除响应丢失、授权不足与持续离线有专门的单元测试。

### 页面与验收脚本修正

- [最初回归](evidence/browser-production-initial.json)为 49/50。WebKit 横屏从兼容性锚点滚到第一幅分镜时，[画面](evidence/webkit-anchor-first.jpg)回到原位置。实际记录到 `1968 → 979 → 1968` 的[滚动轨迹](evidence/anchor-probe.json)。只改用滚轮后[首次专项](evidence/browser-production-wheel.json)为 5/6。[桌面追加观测](evidence/anchor-desktop.json)显示在锚点和图片尚在处理时紧接着发出滚轮输入，13 次中 1 次保持在原锚点。现在先等导航加载结束并核对标题可见，再用滚轮移动，解码目标图像，在截图前后分别检查至少 75% 图片位于视口。[两轮独立巡览](evidence/browser-production-tour.json)12/12。该项是检查脚本时序调整，未向网站添加滚动抢占。
- [第二轮浏览器验收](evidence/browser-production-teardown.json)为 47/50。三个 Chromium 用例的删除后核验主动请求了已移除的记录，预期 404 被页面错误审计捕获。将删除与复查改到同一管理端的请求上下文，要求返回 Unknown duck，页面错误检查保持原样。额外穿插的[独立配对检查](evidence/browser-production-interleaved.json)曾在最后一次换码时缺少 code。当时同一 5 分钟窗口叠加了冒烟、完整验收和独立检查。没有留存该次响应状态，不能确认具体原因。现先断言换码返回 200，再用返回码，完整验收与额外申请分时执行，不调高线上配额。

### 首次生产版本的加载与动态效果

[第一版生产加载记录](evidence/first-release/loading-production.json)在 09:15:42.048–09:17:01.456 取得。用 `FARM_ORIGIN=https://microduckfarm.dev pnpm run test:loading` 复测。两种引擎保持默认动画，在五种视口分别打开四个入口。每个组合使用新的浏览器上下文，未清空系统 DNS 和 CDN 缓存，无人为网络限速。每行列出五个视口的最小和最大值，单位为 ms。样本量不能代表全球访问分布。

| 浏览器与页面 | 首字节 | 首次内容绘制 | 观测到的最大内容绘制 | 页面就绪 |
|---|---:|---:|---:|---:|
| Chromium 首页 | 304–345 | 588–792 | 740–804 | 776–836 |
| WebKit 首页 | 284–311 | 480–634 | 720–824 | 772–874 |
| Chromium 真实空列表 | 287–436 | 824–1044 | 960–1164 | 872–1104 |
| WebKit 真实空列表 | 293–418 | 859–973 | 972–1108 | 920–1009 |
| Chromium 完整模拟器 | 291–326 | 848–904 | 856–1208 | 995–2543 |
| WebKit 完整模拟器 | 292–383 | 802–1020 | 963–1488 | 1762–2043 |
| Chromium 文档 | 281–317 | 588–748 | 588–748 | 684–786 |
| WebKit 文档 | 283–303 | 450–592 | 539–659 | 659–740 |

就绪从导航开始计时，等待各页指定内容、字体和两个绘制帧。首页要求海报成功解码且按钮可见，模拟驾驶要求输入可用和姿态渲染器已加载，竖屏默认检查健康面板。LCP 取页面网络空闲时观测的最近样本，与业务就绪的定义不同。40 个上下文均无页面错误、意外 HTTP 错误、外站 HTTP 请求或横向溢出。Chromium 非输入相关布局位移总和最大 0.01806，首页为零。WebKit 此处未暴露该指标，保留空值。

首页按下 Try the demo 至接管按钮与姿态渲染就绪，Chromium 155–1924 ms，WebKit 51–834 ms。10 个首页样本均为 ready。该段允许先滚到演示再加载 3D。Vite 对独立的 rig 模块给出尺寸提示，构建后 672.69 kB，gzip 168.50 kB，未通过调高构建阈值隐藏提示。WebGL 与海报失败另有独立降级用例。

### 首次生产版本的 Safari 手动使用检查

09:19:32–09:21:22，另开本机 Safari 无痕窗口，使用默认动画和实际 HTTPS 主域名。[13 条人工操作记录](evidence/first-release/safari.json)仅含界面观察，未创建共享房间。检查暖光工作台与首屏两个入口。接管 Pip，按右方向键约 285 ms，松开后偏航保持 14.7°。点画面中的紫球，偏航变为 21.7°、俯仰 −15.3°，出现命中提示。停止后只读，切换 Echo 使用独立姿态，离线 Dot 无法接管。进入完整控制台，验证确认前禁止接管、静止授予、W 松开保持、Nod 从 Accepted 到 Executed、停止回只读、健康页 15 关节和身体与头部 IMU、ToF。退出演示后真实列表为空。关闭该无痕窗口。
