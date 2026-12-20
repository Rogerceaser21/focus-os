import XCTest
@testable import FocusOSShell

final class ShellLinksTests: XCTestCase {
    let base = URL(string: "https://rogerceaser21.github.io/focus-os/")!

    func testRecordLinkMapsOntoTheChannel() {
        let t = ShellLinks.target(for: URL(string: "https://focusos.tech/home?record=1")!, base: base)
        XCTAssertEqual(t?.absoluteString, "https://rogerceaser21.github.io/focus-os/home?record=1")
    }

    func testBrainDumpLinkKeepsItsQuery() {
        let t = ShellLinks.target(for: URL(string: "https://www.focusos.tech/home/?braindump=1")!, base: base)
        XCTAssertEqual(t?.absoluteString, "https://rogerceaser21.github.io/focus-os/home?braindump=1")
    }

    func testPreviewBaseKeepsItsPath() {
        let preview = URL(string: "https://rogerceaser21.github.io/focus-os/preview/")!
        let t = ShellLinks.target(for: URL(string: "https://focusos.tech/app")!, base: preview)
        XCTAssertEqual(t?.absoluteString, "https://rogerceaser21.github.io/focus-os/preview/app")
    }

    func testUnknownPathOpensTheStartPage() {
        let t = ShellLinks.target(for: URL(string: "https://focusos.tech/admin?x=1#y")!, base: base)
        XCTAssertEqual(t?.absoluteString, "https://rogerceaser21.github.io/focus-os/")
    }

    func testOtherHostsAndSchemesAreIgnored() {
        XCTAssertNil(ShellLinks.target(for: URL(string: "https://evil.example/home?record=1")!, base: base))
        XCTAssertNil(ShellLinks.target(for: URL(string: "http://focusos.tech/home")!, base: base))
        XCTAssertNil(ShellLinks.target(for: URL(string: "focusos://auth-callback")!, base: base))
    }

    func testInPageNavigationOnlyOnTheSameChannel() {
        let target = URL(string: "https://rogerceaser21.github.io/focus-os/home?record=1")!
        let js = ShellLinks.inPageNavigation(to: target, current: URL(string: "https://rogerceaser21.github.io/focus-os/app")!, base: base)
        XCTAssertNotNil(js)
        XCTAssertTrue(js!.contains("\"\\/focus-os\\/home?record=1\"") || js!.contains("\"/focus-os/home?record=1\""))
        XCTAssertNil(ShellLinks.inPageNavigation(to: target, current: nil, base: base))
        XCTAssertNil(ShellLinks.inPageNavigation(to: target, current: URL(string: "https://accounts.google.com/x")!, base: base))
    }
}
