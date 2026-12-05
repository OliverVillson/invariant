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
    typealias Reader = () async throws -> Overview
    typealias Writer = (String, [String: String]) async throws -> Void

    private(set) var overview: Overview?
    private(set) var events: [DecisionEvent] = []
    private(set) var problem: String?
    /// The host's refusal of the last approve, reject or stop.
    var actionError: String?
    private(set) var busy = false

    private var connection: Connection?
    private let reader: Reader?
    private let writer: Writer?
    private var generation = 0

    init(reader: Reader? = nil, writer: Writer? = nil) {
        self.reader = reader
        self.writer = writer
    }

    func watch() async {
        while !Task.isCancelled {
            await refresh()
            try? await Task.sleep(for: .seconds(2))
        }
    }

    func refresh() async {
        guard !busy else { return }
        generation += 1
        let requestGeneration = generation
        do {
            let fresh: Overview
            if let reader {
                fresh = try await reader()
            } else {
                connection = Connection.load()
                guard connection != nil else {
                    problem = "Connexion à l’hôte absente."
                    overview = nil
                    events = []
                    return
                }
                let data = try await request("security")
                fresh = try JSONDecoder().decode(Overview.self, from: data)
            }
            guard !Task.isCancelled, requestGeneration == generation else { return }
            overview = fresh
            events = DecisionEvent.list(from: fresh)
            problem = nil
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled, requestGeneration == generation else { return }
            problem = "Journal indisponible. Vérifie que l’hôte est accessible."
        }
    }

    func approve(_ event: String) async { await act("approve", ["event": event]) }
    func reject(_ event: String) async { await act("reject", ["event": event]) }
    /// `device` "*" is the emergency stop for everyone.
    func suspend(_ device: String, _ on: Bool) async { await act("suspend", ["device": device, "on": String(on)]) }

    private func act(_ action: String, _ body: [String: String]) async {
        guard !busy, problem == nil, overview?.admin == true else { return }
        busy = true
        generation += 1
        actionError = nil
        do {
            if let writer {
                try await writer(action, body)
            } else {
                var legacyBody: [String: Any] = body
                if let on = body["on"] { legacyBody["on"] = on == "true" }
                _ = try await request("security/\(action)", body: try JSONSerialization.data(withJSONObject: legacyBody))
            }
        } catch {
            actionError = error.localizedDescription
        }
        busy = false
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
