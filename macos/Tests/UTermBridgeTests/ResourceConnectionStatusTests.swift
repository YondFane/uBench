import XCTest
@testable import UTermBridge

final class ResourceConnectionStatusTests: XCTestCase {
    func testUnknownBusyReadDoesNotMeanDisconnected() throws {
        let value = try ResourceConnectionStatus(.object(["closed": .bool(false), "connectedProfileIds": .null]))
        XCTAssertNil(value.connectedProfileIDs)
    }

    func testClosedServiceClearsProfilesEvenWithAnUnavailableList() throws {
        let value = try ResourceConnectionStatus(.object(["closed": .bool(true), "connectedProfileIds": .null]))
        XCTAssertEqual(value.connectedProfileIDs, Set<String>())
    }

    func testProfileIdentitiesRetainExactStringsAcrossTheJSONBoundary() throws {
        let ids = ["7B1D5D37-5714-4E5E-BFE2-9E4BB8467651", "18446744073709551615"]
        let value = try ResourceConnectionStatus(.object(["closed": .bool(false), "connectedProfileIds": .array(ids.map(JSONValue.string))]))
        XCTAssertEqual(value.connectedProfileIDs, Set(ids))
        XCTAssertThrowsError(try ResourceConnectionStatus(.object(["closed": .bool(false), "connectedProfileIds": .array([.unsigned(UInt64.max)])])))
    }

    func testMalformedOrAmbiguousStatusIsRejected() {
        for value: JSONValue in [
            .null,
            .object(["connectedProfileIds": .array([])]),
            .object(["closed": .bool(false)]),
            .object(["closed": .bool(false), "connectedProfileIds": .string("profile")]),
            .object(["closed": .bool(false), "connectedProfileIds": .array([.string("")])]),
            .object(["closed": .bool(false), "connectedProfileIds": .array([.string("profile"), .string("profile")])])
        ] { XCTAssertThrowsError(try ResourceConnectionStatus(value)) }
    }
}
