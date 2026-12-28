import XCTest

final class FarmTests: XCTestCase {
    private func launchFarm(_ app: XCUIApplication, ready: String = "Try simulation") -> XCUIElement {
        // On a cold simulator the WebView can exist long before WKWebView
        // exposes its first controls. Wait for the requested entry point.
        app.launch()
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons[ready].waitForExistence(timeout: 45), ready)
        return web
    }

    func testControlConfirmationPresenter() throws {
        #if targetEnvironment(simulator)
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments.append("--preview-control-dialog")
        app.launch()
        let prompt = app.alerts.firstMatch
        XCTAssertTrue(prompt.waitForExistence(timeout: 12))
        let title = "Take on-site control of Microduck #000000?"
        XCTAssertTrue(prompt.staticTexts[title].exists)
        XCTAssertTrue(prompt.buttons["Confirm control"].exists)
        prompt.buttons["Cancel"].tap()
        XCTAssertTrue(prompt.waitForNonExistence(timeout: 3))
        #else
        throw XCTSkip("Simulator only")
        #endif
    }

    #if targetEnvironment(simulator)
    private func verifySimulatorOwner(delayed: Bool) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments += ["--preview-control-dialog", "--preview-face-id"]
        if delayed { app.launchArguments.append("--delay-control-window") }
        app.launch()
        let system = XCUIApplication(bundleIdentifier: "com.apple.LocalAuthenticationUIService")
        let field = system.secureTextFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 8))
        field.typeText("simulator\n")
        return app
    }

    func testSimulatorOwnerTransition() {
        let app = verifySimulatorOwner(delayed: false)
        let prompt = app.alerts.firstMatch
        XCTAssertTrue(prompt.waitForExistence(timeout: 15))
        XCTAssertTrue(prompt.buttons["Confirm control"].exists)
        prompt.buttons["Cancel"].tap()
    }

    func testSimulatorDelayedWindow() {
        let app = verifySimulatorOwner(delayed: true)
        let prompt = app.alerts.firstMatch
        XCTAssertFalse(prompt.waitForExistence(timeout: 1.5))
        XCTAssertTrue(prompt.waitForExistence(timeout: 6))
        XCTAssertTrue(prompt.buttons["Confirm control"].exists)
        prompt.buttons["Cancel"].tap()
    }

    func testSimulatorOwnerBackground() {
        let app = verifySimulatorOwner(delayed: true)
        XCUIDevice.shared.press(.home)
        expectation(for: NSPredicate { _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, evaluatedWith: app)
        waitForExpectations(timeout: 5)
        app.activate()
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 6))
        XCTAssertFalse(app.alerts.firstMatch.waitForExistence(timeout: 4))
    }
    #endif

    func testGuideLeavesConsole() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        let web = launchFarm(app, ready: "Add duck")
        web.buttons["Menu"].tap()
        let docs = web.links["Docs"]
        XCTAssertTrue(docs.waitForExistence(timeout: 8))
        docs.tap()
        // This may also be the simulator's first launch of Safari.
        let background = NSPredicate { _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }
        expectation(for: background, evaluatedWith: app)
        waitForExpectations(timeout: 30)
        app.activate()
        XCTAssertTrue(web.buttons["Add duck"].waitForExistence(timeout: 8))
    }

    func testChorusStop() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = XCUIApplication()
        let web = launchFarm(app)
        func label(_ text: String, _ prefix: Bool = false) -> XCUIElement {
            let match = NSPredicate(format: prefix ? "label CONTAINS[c] %@" : "label ==[c] %@", text)
            let item = web.descendants(matching: .any).matching(match).firstMatch
            XCTAssertTrue(item.waitForExistence(timeout: 12), text)
            return item
        }
        func capture(_ name: String) {
            let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            attachment.name = name
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        label("Try simulation").tap()
        label("Control").tap()
        label("Chorus").tap()
        label("beside them", true).tap()
        for duck in ["Pip", "Echo"] {
            label("Torque off " + duck).tap()
            label("Prepare " + duck).tap()
        }
        let start = label("Start chorus")
        XCTAssertTrue(start.isHittable && start.isEnabled && app.frame.contains(start.frame))
        XCTAssertGreaterThanOrEqual(start.frame.height, 44)
        capture("Chorus ready")
        start.tap()
        _ = label("Singing · part 1")
        _ = label("Singing · part 2")
        let stop = label("Stop all")
        XCTAssertTrue(stop.isHittable)
        XCUIDevice.shared.orientation = .landscapeLeft
        let rotated = NSPredicate { _, _ in
            app.frame.width > app.frame.height && stop.isHittable && app.frame.contains(stop.frame)
        }
        expectation(for: rotated, evaluatedWith: app)
        waitForExpectations(timeout: 12)
        XCTAssertGreaterThanOrEqual(stop.frame.height, 44)
        let leave = web.buttons.matching(NSPredicate(format: "label ==[c] %@", "Leave chorus"))
        XCTAssertEqual(leave.count, 2)
        for button in leave.allElementsBoundByIndex {
            XCTAssertTrue(button.isHittable && app.frame.contains(button.frame))
            XCTAssertGreaterThanOrEqual(button.frame.height, 44)
        }
        capture("Chorus")
        leave.element(boundBy: 1).tap()
        _ = label("Waiting for partner")
        _ = label("Out of chorus")
        XCTAssertEqual(leave.count, 1)
        capture("Chorus waiting")
        stop.tap()
        _ = label("All participating ducks stopped.")
        XCTAssertFalse(stop.exists)
        capture("Chorus stopped")
        label("Close dialog").tap()
        XCUIDevice.shared.orientation = .portrait
        let portrait = NSPredicate { _, _ in app.frame.width < app.frame.height }
        expectation(for: portrait, evaluatedWith: app)
        waitForExpectations(timeout: 12)
        web.swipeUp()
        let hold = label("Exit simulation")
        XCTAssertTrue(hold.isHittable && app.frame.contains(hold.frame))
        // Modern iOS exposes the system bar outside the app's accessibility tree.
        // Use the notch clearance on the default iPhone 17 simulator as a lower bound.
        let bar = app.statusBars.firstMatch
        let lowerBound: CGFloat = app.frame.height >= 812 && app.frame.width < 600 ? 44 : 20
        XCTAssertGreaterThanOrEqual(hold.frame.minY, bar.exists ? bar.frame.maxY : lowerBound)
        capture("Scrolled controls")
    }

    func testBundledFarm() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        let web = launchFarm(app, ready: "Add duck")
        func tap(_ text: String) {
            let element = web.descendants(matching: .any).matching(NSPredicate(format:"label ==[c] %@",text)).firstMatch
            XCTAssertTrue(element.waitForExistence(timeout: 12), text)
            element.tap()
        }
        func capture(_ name: String) {
            let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            a.name = name
            a.lifetime = .keepAlways
            add(a)
        }
        tap("Add duck")
        XCTAssertTrue(web.buttons["Connect nearby Local network · SSH"].waitForExistence(timeout: 8))
        XCTAssertFalse(web.buttons["Open a view-only link"].exists)
        XCTAssertTrue(web.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Pair with a code")).firstMatch.exists)
        capture("Pairing")
        tap("Connect nearby Local network · SSH")
        let find = web.buttons["Find nearby ducks"]
        let identify = web.buttons["Check identity"]
        XCTAssertTrue(find.waitForExistence(timeout: 8))
        XCTAssertTrue(identify.waitForExistence(timeout: 8))
        XCTAssertFalse(find.isEnabled)
        XCTAssertFalse(identify.isEnabled)
        capture("Native installer")
        tap("Close dialog")
        tap("Try simulation")
        tap("Control")
        tap("Take control")
        tap("The area is safe and I can see the duck.")
        tap("Confirm control")
        XCTAssertTrue(web.buttons["Release"].waitForExistence(timeout: 8))
        capture("Driving")
        tap("Stop")
        XCTAssertTrue(web.buttons["Take control"].waitForExistence(timeout: 8))
        capture("Simulated stop")
        for cycle in 1...20 {
            XCTContext.runActivity(named: "Return to view mode \(cycle)") { _ in
                tap("Take control")
                tap("The area is safe and I can see the duck.")
                tap("Confirm control")
                XCTAssertTrue(web.buttons["Release"].waitForExistence(timeout: 8))
                XCUIDevice.shared.press(.home)
                XCTAssertTrue(app.wait(for: .runningBackground, timeout: 8) || app.state == .runningBackgroundSuspended)
                app.activate()
                XCTAssertTrue(web.buttons["Take control"].waitForExistence(timeout: 12))
                XCTAssertFalse(web.buttons["Release"].exists)
                let stale = web.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@", "Old control generation"))
                XCTAssertFalse(stale.firstMatch.exists)
                if cycle == 20 { capture("Foreground") }
            }
        }
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(web.buttons["Menu"].waitForExistence(timeout: 10))
        Thread.sleep(forTimeInterval: 1.2)
        capture("Landscape")
        tap("Health")
        XCUIDevice.shared.orientation = .portrait
        Thread.sleep(forTimeInterval: 1.2)
        capture("Health")
        tap("Exit simulation")
        XCTAssertTrue(web.buttons["Add duck"].waitForExistence(timeout: 10))
    }
}

extension FarmTests {
    private func captureLayout(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func control(_ web: XCUIElement, _ label: String, contains: Bool = false) -> XCUIElement {
        let match = NSPredicate(format: contains ? "label CONTAINS[c] %@" : "label ==[c] %@", label)
        let item = web.descendants(matching: .any).matching(match).firstMatch
        XCTAssertTrue(item.exists || item.waitForExistence(timeout: 10), label)
        return item
    }

    private func rotate(_ app: XCUIApplication, landscape: Bool) {
        XCUIDevice.shared.orientation = landscape ? .landscapeLeft : .portrait
        let rotated = NSPredicate { _, _ in
            (app.frame.width > app.frame.height) == landscape
        }
        expectation(for: rotated, evaluatedWith: app)
        waitForExpectations(timeout: 10)
    }

    private func checkTabs(_ app: XCUIApplication, web: XCUIElement,
                           titles: [String] = ["Control", "Health", "Logs", "Device settings"]) {
        var previous = CGRect.zero
        for title in titles {
            let tab = web.buttons[title]
            XCTAssertTrue(tab.exists || tab.waitForExistence(timeout: 5), title)
            let box = tab.frame
            XCTAssertTrue(tab.isHittable && app.frame.contains(box), "\(title) outside viewport \(box)")
            XCTAssertGreaterThanOrEqual(box.minY, app.frame.maxY - 140, title)
            XCTAssertGreaterThanOrEqual(box.height, 44, title)
            XCTAssertGreaterThanOrEqual(box.width, 44, title)
            XCTAssertGreaterThanOrEqual(box.minX + 1, previous.maxX, title)
            previous = box
        }
    }

    func testNavigationLayout() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = XCUIApplication()
        let web = launchFarm(app)
        captureLayout("Welcome")
        web.buttons["Menu"].tap()
        _ = control(web, "Simulation controls")
        captureLayout("My farm")
        control(web, "Simulation controls").tap()
        _ = control(web, "Take control")
        checkTabs(app, web: web)
        captureLayout("Controls")
        if web.frame.width >= 720 && web.frame.height >= 1024 {
            let shortcut = control(web, "Simulator lab")
            XCTAssertTrue(shortcut.isHittable && web.frame.contains(shortcut.frame))
            XCTAssertLessThan(shortcut.frame.maxY, web.buttons["Control"].frame.minY)
        }
        control(web, "Full view").tap()
        let restore = control(web, "Exit full view")
        XCTAssertTrue(restore.isHittable && web.frame.contains(restore.frame))
        checkTabs(app, web: web)
        restore.tap()
        _ = control(web, "Full view")
        control(web, "Health").tap()
        let signals = control(web, "Joint signals", contains: true)
        captureLayout("Overview")
        signals.tap()
        _ = control(web, "Only issues", contains: true)
        captureLayout("Joint details")
        control(web, "Close dialog").tap()
        control(web, "Logs").tap()
        let query = control(web, "Search events")
        query.tap()
        query.typeText("missingevent")
        let empty = control(web, "No matching events.")
        let clear = control(web, "Clear filters")
        XCTAssertTrue(clear.isHittable)
        XCTAssertGreaterThanOrEqual(clear.frame.height, 44)
        let keyboard = app.keyboards.firstMatch
        if keyboard.exists {
            XCTAssertLessThanOrEqual(clear.frame.maxY, keyboard.frame.minY)
        }
        captureLayout("Search keyboard")
        clear.tap()
        XCTAssertTrue(empty.waitForNonExistence(timeout: 5))
        let start = web.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.42))
            .withOffset(CGVector(dx: 10, dy: 0))
        start.press(forDuration: 0.08, thenDragTo: start.withOffset(CGVector(dx: 235, dy: 0)))
        let echo = control(web, "Echo", contains: true)
        captureLayout("Duck list")
        echo.tap()
        _ = control(web, "Search events")
        _ = control(web, "Echo", contains: true)
        captureLayout("Duck logs")
        rotate(app, landscape: true)
        let search = control(web, "Search events")
        checkTabs(app, web: web)
        if web.frame.width >= 2 * web.frame.height && web.frame.height <= 540 {
            // XCUIScreen snapshots omit the physical sensor housing.
            let pause = control(web, "Pause")
            XCTAssertGreaterThanOrEqual(search.frame.minX, web.frame.minX + 44)
            XCTAssertLessThanOrEqual(pause.frame.maxX, web.frame.maxX - 44)
            XCTAssertTrue(pause.isHittable)
        }
        captureLayout("Logs landscape")
        control(web, "Health").tap()
        _ = control(web, "Joint signals", contains: true)
        if app.frame.width >= 720 && app.frame.height >= 680 {
            let last = control(web, "Bill")
            XCTAssertTrue(last.isHittable && app.frame.contains(last.frame))
            XCTAssertLessThan(last.frame.maxY, web.buttons["Health"].frame.minY)
        }
        captureLayout("Health landscape")
        control(web, "Device settings").tap()
        _ = control(web, "Local nickname", contains: true)
        rotate(app, landscape: false)
        _ = control(web, "Local nickname", contains: true)
        checkTabs(app, web: web)
        captureLayout("Device settings")
        control(web, "Menu").tap()
        control(web, "App settings").tap()
        _ = control(web, "About this terminal")
        captureLayout("App settings")
        control(web, "Close dialog").tap()
        control(web, "Pip", contains: true).tap()
        _ = control(web, "Local nickname", contains: true)
        control(web, "Exit simulation").tap()
        XCTAssertTrue(web.buttons["Add duck"].waitForExistence(timeout: 10))
    }

    func testSimulationNavigation() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = XCUIApplication()
        let web = launchFarm(app)
        web.buttons["Try simulation"].tap()
        func takeSimulation() {
            control(web, "Take control").tap()
            control(web, "The area is safe and I can see the duck.").tap()
            control(web, "Confirm control").tap()
            XCTAssertTrue(web.buttons["Release"].waitForExistence(timeout: 8))
            XCTAssertTrue(web.buttons["Stop"].isHittable)
        }
        func viewOnly() {
            XCTAssertTrue(web.buttons["Take control"].waitForExistence(timeout: 8))
            XCTAssertFalse(web.buttons["Release"].exists)
            XCTAssertFalse(web.buttons["Stop"].exists)
        }
        takeSimulation()
        web.buttons["Menu"].tap()
        _ = control(web, "Close sidebar")
        let edge = web.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.42))
        edge.withOffset(CGVector(dx: 250, dy: 0)).press(
            forDuration: 0.08, thenDragTo: edge.withOffset(CGVector(dx: 14, dy: 0)))
        viewOnly()
        takeSimulation()
        web.buttons["Health"].tap()
        _ = control(web, "Joint signals", contains: true)
        web.buttons["Control"].tap()
        viewOnly()
        takeSimulation()
        rotate(app, landscape: true)
        viewOnly()
        checkTabs(app, web: web)
        let take = web.buttons["Take control"]
        XCTAssertTrue(take.isHittable)
        XCTAssertGreaterThanOrEqual(take.frame.height, 44)
        XCTAssertLessThanOrEqual(take.frame.maxY, web.buttons["Control"].frame.minY)
        captureLayout("Rotated controls")
        control(web, "Exit simulation").tap()
        XCTAssertTrue(web.buttons["Add duck"].waitForExistence(timeout: 10))
    }

    func testChineseLayout() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        let web = launchFarm(app, ready: "体验模拟控制")
        let titles = ["控制", "健康", "日志", "设备设置"]
        captureLayout("Chinese welcome")
        web.buttons["菜单"].tap()
        _ = control(web, "模拟控制")
        captureLayout("Chinese farm")
        web.buttons["模拟控制"].tap()
        _ = control(web, "接管控制")
        checkTabs(app, web: web, titles: titles)
        captureLayout("Chinese controls")
        web.buttons["健康"].tap()
        _ = control(web, "关节信号", contains: true)
        captureLayout("Chinese health")
        web.buttons["菜单"].tap()
        _ = control(web, "关闭侧栏")
        captureLayout("Chinese drawer")
        web.buttons["关闭侧栏"].tap()
        rotate(app, landscape: true)
        checkTabs(app, web: web, titles: titles)
        captureLayout("Chinese wide health")
        web.buttons["控制"].tap()
        _ = control(web, "接管控制")
        captureLayout("Chinese wide controls")
        web.buttons["日志"].tap()
        _ = control(web, "搜索事件")
        rotate(app, landscape: false)
        checkTabs(app, web: web, titles: titles)
        captureLayout("Chinese logs")
        web.buttons["设备设置"].tap()
        _ = control(web, "本机名称", contains: true)
        captureLayout("Chinese device")
        web.buttons["退出模拟"].tap()
        XCTAssertTrue(web.buttons["添加鸭子"].waitForExistence(timeout: 10))
    }
}
