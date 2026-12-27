import XCTest

final class FarmTests: XCTestCase {
    func testGuideLeavesConsole() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launch()
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons["Add a duck"].waitForExistence(timeout: 20))
        let docs = web.links["Docs"]
        XCTAssertTrue(docs.waitForExistence(timeout: 8))
        docs.tap()
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 8) || app.state == .runningBackgroundSuspended)
        app.activate()
        XCTAssertTrue(web.buttons["Add a duck"].waitForExistence(timeout: 8))
    }

    func testChorusStop() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = XCUIApplication()
        app.launch()
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 20))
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
        label("Try the demo").tap()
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
        let hold = label("Stop")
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
        app.launch()
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 20))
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
        tap("Add a duck")
        XCTAssertTrue(web.buttons["Connect nearby Local network · SSH"].waitForExistence(timeout: 8))
        capture("Invitation")
        tap("Connect nearby Local network · SSH")
        let find = web.buttons["Find nearby ducks"]
        let identify = web.buttons["Check identity"]
        XCTAssertTrue(find.waitForExistence(timeout: 8))
        XCTAssertTrue(identify.waitForExistence(timeout: 8))
        XCTAssertFalse(find.isEnabled)
        XCTAssertFalse(identify.isEnabled)
        capture("Native installer")
        tap("Close dialog")
        tap("Try the demo")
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
        tap("Menu")
        tap("Health")
        XCUIDevice.shared.orientation = .portrait
        Thread.sleep(forTimeInterval: 1.2)
        capture("Health")
        tap("Exit demo")
        XCTAssertTrue(web.buttons["Add a duck"].waitForExistence(timeout: 10))
    }
}
