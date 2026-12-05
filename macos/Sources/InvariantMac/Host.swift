import Foundation
import Observation

/// Where the gated host is and who we are to it. Written by `npm run invariant:admin`.
nonisolated struct Connection: Decodable {
    let server: URL
    let project: String
    let token: String

    static var file: URL {
        if let path = ProcessInfo.processInfo.environment["INVARIANT_CONNECTION"] {
            return URL(fileURLWithPath: path)
        }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".invariant-admin.json")
    }

    static func load() -> Connection? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(Connection.self, from: data)
    }
}

nonisolated struct HostError: LocalizedError {
    let errorDescription: String?
}

/// The Security Center state, refreshed from the host. Nothing here is invented locally:
/// when the host does not answer, the last data is shown as out of date.
@Observable
final class Host {
    private(set) var overview: Overview?
    private(set) var events: [DecisionEvent] = []
    private(set) var problem: String?
    /// The host's refusal of the last approve, reject or stop.
    var actionError: String?
    private(set) var busy = false

    private var connection: Connection?

    func watch() async {
        while !Task.isCancelled {
            await refresh()
            try? await Task.sleep(for: .seconds(2))
        }
    }

    func refresh() async {
        connection = Connection.load()
        guard connection != nil else {
            problem = "No connection file at \(Connection.file.path). In synchack/, run: npm run invariant:admin"
            overview = nil
            events = []
            return
        }
        do {
            let data = try await request("security")
            let fresh = try JSONDecoder().decode(Overview.self, from: data)
            overview = fresh
            events = DecisionEvent.list(from: fresh)
            problem = nil
        } catch {
            problem = "Host not reachable: \(error.localizedDescription)"
        }
    }

    func approve(_ event: String) async { await act("approve", ["event": event]) }
    func reject(_ event: String) async { await act("reject", ["event": event]) }
    /// `device` "*" is the emergency stop for everyone.
    func suspend(_ device: String, _ on: Bool) async { await act("suspend", ["device": device, "on": on]) }

    private func act(_ action: String, _ body: [String: Any]) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            _ = try await request("security/\(action)", body: try JSONSerialization.data(withJSONObject: body))
        } catch {
            actionError = error.localizedDescription
        }
        await refresh()
    }

    private func request(_ path: String, body: Data? = nil) async throws -> Data {
        guard let connection else { throw HostError(errorDescription: "not connected") }
        var request = URLRequest(url: connection.server.appendingPathComponent("api/p/\(connection.project)/\(path)"))
        request.timeoutInterval = 30
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("Bearer \(connection.token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let status = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(status) else {
            let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw HostError(errorDescription: message ?? "the host refused the request")
        }
        return data
    }
}
