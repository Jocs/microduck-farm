# 接入依据

## 2026-12-28 · Bridge 0.3.1 起坐与左脚踢

V377 HD1910 的 `pad.bindings` 可只列 A、B、X、Y、LB、RB 六项，未列出方向下。Bridge 0.3.1 在[绑定检查](../bridge/internal/zero/buttons.go)中区分两种情况。若明确报告 `dpad_down → sit_toggle`，沿用 WebPad 方向下。若报告恰好是上述六项，另核对 `sitstand` 模型和技能目录中唯一的内置 `sit_toggle`。缺项、重复或绑定冲突均不能触发此路径。

V377 WebPad 不接受 LB 按键帧。左脚踢要求 [v4 现场授权](PROTOCOL.md#已登记-mac-的现场会话)、LB 绑定 `kick_left`、技能目录和模型均就绪。左踢和六项绑定下的起坐由 [Bridge 监护进程](../bridge/internal/zero/pad.go)经本机原装中控发送固定的 `action=skill`。绑定查询不向 `robotd` 发送动作。按键在输入前被拒绝时保留会话，释放不确定时仍锁定驾驶。

[按键及回执测试](../bridge/internal/zero/pad_test.go)与[旧采样测试](../bridge/internal/farm/pilot_tap_test.go)使用软件替身。0.3.1 的起坐、左踢和装死流程尚未做真机验收。

## 2026-12-27 · Bridge 0.3.0 对照 V377

本次离线核对使用本机的 [Console Studio V377 发行包](https://github.com/kissqy/Microduck-kissqy/releases/tag/console-studio-v377)、包内 `source/Microduck-R3-0.23.2-HD1910.tar.gz` 和此前的 V377 接口审查记录。下表列出可复查的文件和 Farm 的适配范围。协议细节见[单鸭协议](PROTOCOL.md)。

| 范围 | V377 对照文件 | Farm 采用的行为 |
| --- | --- | --- |
| 原始反馈 | `raw_telemetry.py`、`static/raw-telemetry.js`、`robotd/src/raw_stream.rs`、`robotd/src/raw_codec.rs` | 固定订阅 `robot.rawSubscribe`，核对 `r17.raw.v1` 与 `u32le`。类型 1 更新 JSON 元数据，类型 2 读取当帧动态数据，类型 4 检查慢速健康信息。旧动态读数不能冒充新帧 |
| 关节和健康 | `zero_robot.py`、`service_data.py`、`static/metrics.js`、`duck-control/src/feetech_snapshot.rs` | 8091 摘要保留 CPU 温度、策略和占用。R17 提供控制循环、实测角与逐路反馈。总线电压沿用移动端的中间样本，最低单路电压单列。原始计数不能直接当成 mA |
| 3D 姿态 | `static/pose-state.js`、`static/duck.js`、`telemetry.py` | 按关节名和 ID 对齐左右腿与颈头转轴，机身姿态来自重力向量和相对航向。[Farm 模型](../src/web/views/kinematics.ts)有 14 个活动关节，34 号鸭嘴反馈在健康页单列。目标值不参与实测姿态 |
| 视频 | `static/camera.js`、`mediad/src/producer.rs`、`mediad/src/pipeline.rs` | 参照 `welcome → list → startSession` 选择首个视频生产者。Bridge 在 ZERO 本机协商，按观看会话转发 H.264。源不可用或编码不兼容时不提供画面。无法从解码时刻验证采集延迟 |
| 模拟手柄 | `static/webpad-controls.js`、`remote_input.py`、`controls.py`、`robotd/src/main.rs`、`robotd/src/play_dead.rs` | 对照按键绑定、装死期间的零速保持、Select 短按卸力和长按关机。新增按键须由现场 Mac 单独签署 v3 范围。旧版接管保留原行程、时限和按键范围，远程连接仍只读 |

[反馈解码](../bridge/internal/zero/feedback_test.go)、[视频转发](../bridge/internal/rtc/camera_test.go)、[按键帧](../bridge/internal/zero/pad_test.go)和[授权范围](../bridge/internal/farm/pilot_test.go)均有隔离测试。[姿态页面](../tests/browser/feedback.spec.ts)和[相机开关](../tests/browser/camera.spec.ts)使用合成数据。这些用例无法确认目标 ZERO 上的套接字权限、mediad 配置、标定方向和实际动作结果。实机验收仍由现场用户完成。

## 2026-12-27 · V377 桌面模拟手柄

参考本机的 [kissqy Console Studio V377](https://github.com/kissqy/Microduck-kissqy/releases/tag/console-studio-v377) 发行包，核对模拟手柄的按键映射、环回输入帧、控制归属和释放语义。用户在同一只设备上分别验证过原装中控和 Farm 的行走。自动化运动测试只使用隔离的模拟接口。适配与画面由 Farm 独立实现，没有随包分发中控代码、模型、音频或图形。支持范围见[现场操纵](LOCAL-CONTROL.md)。

V377 的 `webpad-controls.js` 用各轴到圆心的距离除以对应半径，并独立限制到 ±1。`remote_input.py` 对每个绝对值小于 0.10 的轴回零。Bridge 0.2.1 仅在新版 Mac 明确确认全行程后按此范围传递左杆和右杆转向。离线对照以记录器代替运动服务，检查两根摇杆的六个方向及回中。两个版本的现场观察见[硬件清单](HARDWARE.md)。

原装桌面版 8090 使用「模拟手柄」面板。ZERO 的 8091 网页默认进入「操控」页，`static/mobile/app.js` 会准备手柄和读取移动方式。`zero_robot.py` 的状态只返回当前已知的 `input_mode`。重启后这个字段可能为空，Farm 保留未知状态，不推断为行走，也不自动打开网页。

桌面端 8090 的 `/api/snapshot` 和 ZERO 上 8091 的 `/api/mobile/status` 报告内容不同。后者的 `behavior_motion` 提供 HOME、策略和行为状态，没有桌面端完整的 `state.safety` 与 `state.move`。Farm 手柄中的输入百分比和「中控检测到输入」分别来自本地操纵和当前的输入状态回读，不表示实际运动已完成。

## 2026-12-22 · 初次核对

核对了上游公开发布说明、GitHub 内容接口返回的文件与站点指南。以下为本次查询到的 Git blob 短标识和可验证范围。未取得 V377 实机接口样本，未复制任何上游网格、二进制、音库、训练产物或程序。

| 资料 | 接入结论 |
|---|---|
| [指南](https://kissqy.github.io/Microduck-kissqy/build/start.html)、[主页](https://github.com/kissqy/Microduck-kissqy) e1a73318、[V360](https://github.com/kissqy/Microduck-kissqy/releases/tag/console-studio-v360)、[V377](https://github.com/kissqy/Microduck-kissqy/releases/tag/console-studio-v377) | R3 飞特目标。12 月 7 日 V360 从 control.128 / 核心 0.15.1 切到 control.138 / 0.23.2，含探索、追光。12 月 20 日 V377 是 control.141 / 0.23.2，增加人物、双击 Y 和抱起选项。实际运行版本、设备应用和能力需要分别读取。 |
| [versions](https://github.com/kissqy/Microduck-kissqy/tree/main/versions) 0fbaf0a8、[V340](https://github.com/kissqy/Microduck-kissqy/blob/main/versions/v340/firmware/README-SOURCE.md) f53e04b9、[旧档](https://github.com/kissqy/Microduck-kissqy/blob/main/microduck-hd1910/README.md) 3c5356cc | 目录实查 v167、v260、v297-bate、v302、v313、v315、v340。V340 随包 control.128 仅作只读契约参照，不能从目录 README 判断最新发布。 |
| [zero_web](https://github.com/kissqy/Microduck-kissqy/blob/main/versions/v340/console/zero_web.py#L150-L230) 0f79db4a、[zero_robot](https://github.com/kissqy/Microduck-kissqy/blob/main/versions/v340/console/zero_robot.py#L299-L329) 6eec2468 | 在鸭端 loopback 依次 GET /api/mobile/health、hello 建立局部 Cookie、status、skills。status/stream 是状态事件。servo_sample_fresh 控制有效性，battery_v 是在线舵机电压排序的中间样本，非剩余百分比。摘要无 15 个角度或完整视频，不补造。 |
| [controls](https://github.com/kissqy/Microduck-kissqy/blob/main/versions/v340/console/controls.py) 0160f549、[gamepad_repair](https://github.com/kissqy/Microduck-kissqy/blob/main/versions/v340/console/gamepad_repair.py) 47d9ec31 | V340 有 owner、seq、AI 和手柄仲裁。不能据此启用 V377 POST control/release。GameSir 的发现、蓝牙、HID、虚拟 Xbox、gamesir-xboxd、padd 各自可能失败。 |
| [chorale_setup](https://github.com/kissqy/Microduck-kissqy/blob/main/versions/v340/console/chorale_setup.py#L50-L75) fff807fc、[robotctl 0.23.2](https://github.com/pollen-robotics/microduck/blob/daemon-v0.23.2/robotctl/src/main.rs)、[cheatsheet](https://github.com/pollen-robotics/microduck/blob/main/docs/robot/cheatsheet.md) 0b169969 | 准备前读扭矩、bluetooth、btd 和音库，配置后重启 robotd。RobotChorale 请求和 robot.state 反馈分离。BLE 可影响附近已授权鸭，非互联网分组。 |
| [架构](https://github.com/pollen-robotics/microduck/blob/main/docs/design/architecture.md) 19cc0826、[robotd](https://github.com/pollen-robotics/microduck/blob/main/docs/design/robotd-design.md) fd7d4b35 | 运动与媒体服务独立。速度归零、行为退出、姿态保持和扭矩关闭含义不同。Farm 不替代原始保护。 |
| [远程设计](https://github.com/pollen-robotics/microduck/blob/main/docs/design/remote-access-design.md) 431622ce、[mediad](https://github.com/pollen-robotics/microduck/blob/main/mediad/src/main.rs) 445cf390、[WebRTC](https://webrtc.org/getting-started/turn-server) | 复用信令与媒体分离思路。独立身份、信令、ICE、数据通道和中继，不能假设官方账号与媒体插件在复刻机可用。 |
| [训练](https://github.com/pollen-robotics/microduck_rl) 3f2852e7、[模型来源](https://github.com/kissqy/Microduck-kissqy/blob/main/microduck-hd1910/docs/MODEL-PROVENANCE.md) 4ac1a736、[分项授权](https://github.com/kissqy/Microduck-kissqy/blob/main/LICENSE) ae12e85f、[权利说明](https://github.com/kissqy/Microduck-kissqy/blob/main/microduck-hd1910/docs/SOFTWARE-MODEL-RIGHTS.md) 30138973 | 暂不接入训练与模型部署。上游许可按组件区分，本项目不再分发这些组件。 |
