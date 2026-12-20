import Foundation
import XCTest
import GuestKit

final class GuestSessionTests: XCTestCase {
    func testSeparateInstancesAndBoundedStorage() {
        let a = GuestSession(), b = GuestSession()
        XCTAssertNotEqual(a.id, b.id)
        XCTAssertTrue(a.write(Data([1]), for: "tasks"))
        XCTAssertNil(b.read("tasks"))
        XCTAssertFalse(a.write(Data(repeating: 0, count: 65537), for: "tasks"))
        XCTAssertEqual(a.read("tasks"), Data([1]))
        XCTAssertTrue(b.write(Data([2]), for: "tasks"))
        a.clear()
        XCTAssertNil(a.read("tasks"))
        XCTAssertEqual(b.read("tasks"), Data([2]))
    }

    func testPeerStepsAreBoundToRegisteredGuestControls() throws {
        let controls: Set<String> = ["board.add", "board.clear"]
        let taps: Set<String> = ["board.add"]
        let first = ["element":"board.add", "expect":"tap"]
        let plan = try GuestTestPlan(checks: [first, ["element":"board.clear", "expect":"enabled"]],
                                     controls: controls, tappable: taps)
        XCTAssertEqual(plan.steps.map(\.id), ["board.add", "board.clear"])
        let invalidPlans: [[[String:String]]] = [[], Array(repeating: first, count: 5),
                        [["element":"library.delete", "expect":"tap"]],
                        [["element":"board.clear", "expect":"tap"]],
                        [["element":"board.add", "expect":"tap", "path":"p"]],
                        [["element":"board.add", "expect":"tap board.add\nfind"]]]
        for invalid in invalidPlans {
            XCTAssertThrowsError(try GuestTestPlan(checks: invalid, controls: controls, tappable: taps))
        }
    }
}
