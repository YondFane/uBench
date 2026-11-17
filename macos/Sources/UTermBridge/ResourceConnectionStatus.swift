public enum ResourceConnectionStatusError: Error {
    case invalidPayload
}

public struct ResourceConnectionStatus: Equatable, Sendable {
    public let connectedProfileIDs: Set<String>?

    public init(_ value: JSONValue) throws {
        guard case .object(let fields) = value, case .bool(let closed)? = fields["closed"] else {
            throw ResourceConnectionStatusError.invalidPayload
        }
        if closed { connectedProfileIDs = Set(); return }
        switch fields["connectedProfileIds"] {
        case .null?: connectedProfileIDs = nil
        case .array(let values)?:
            let names = values.compactMap(\.string)
            let ids = Set(names)
            guard names.count == values.count, ids.count == names.count,
                  names.allSatisfy({ !$0.isEmpty }) else { throw ResourceConnectionStatusError.invalidPayload }
            connectedProfileIDs = ids
        default: throw ResourceConnectionStatusError.invalidPayload
        }
    }
}
