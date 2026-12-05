import Foundation

enum Decision: String, Decodable {
    case allow, review, block

    var title: String {
        switch self {
        case .allow: "Allowed"
        case .review: "Needs review"
        case .block: "Blocked"
        }
    }

    var symbol: String {
        switch self {
        case .allow: "checkmark"
        case .review: "pause"
        case .block: "xmark"
        }
    }
}

enum ActivityFilter: String, CaseIterable, Identifiable {
    case all, review, allow, block

    var id: Self { self }

    var decision: Decision? {
        switch self {
        case .all: nil
        case .review: .review
        case .allow: .allow
        case .block: .block
        }
    }

    var title: String {
        decision?.title ?? "All activity"
    }

    var symbol: String {
        switch self {
        case .all: "list.bullet.rectangle"
        case .review: "tray"
        case .allow: "checkmark.circle"
        case .block: "xmark.circle"
        }
    }
}

// MARK: - What the host sends (GET …/security)

nonisolated struct Overview: Decodable {
    let admin: Bool
    let project: String
    let stopped: Bool
    let members: [Member]
    let pending: [Pending]
    let events: [Record]
    let answers: [Answer]
    let service: Service?

    struct Member: Decodable, Identifiable {
        let device: String
        let name: String
        let owner: Bool
        let suspended: Bool
        var id: String { device }
    }

    struct Pending: Decodable {
        let event: String
        let group: String?
        let expires: Double
        let member: String
        let path: String
        let version: Int
        let to: String?
        let approvable: Bool
        let diff: String?
    }

    struct Record: Decodable {
        let at: Double
        let member: String
        let path: String
        let base_version: Int
        let hash: String?
        let event_id: String
        let decision: Decision
        let reason: String
        let response: String?
        let outcome: String
    }

    struct Answer: Decodable {
        let action: String
        let outcome: String
        let event_id: String
    }

    struct Service: Decodable {
        let health: Health?
        let scopes: [String: [String]]?

        struct Health: Decodable {
            let ready: Bool?
            let mock: Bool?
        }
    }
}

/// The security service's own answer, as stored by the host.
nonisolated struct ServiceAnswer: Decodable {
    struct Policy: Decodable {
        let verdict: String?
        let rule_ids: [String]?
    }
    struct Detector: Decodable {
        let verdict: String?
        let model_version: String?
    }
    let policy: Policy?
    let detector: Detector?
    let latency_ms: Double?
}

// MARK: - What the views show

struct DecisionEvent: Identifiable {
    let id: String
    let path: String
    let actor: String
    let date: Date
    let decision: Decision
    let status: String
    let reason: String
    let policyVerdict: String
    let policyRule: String
    let detectorVerdict: String
    let detectorModel: String
    let latency: Int?
    /// Set while a human can still answer this review.
    let pending: Overview.Pending?
    /// How many changes are answered together (2 for a rename).
    let groupSize: Int

    var fileName: String {
        path.split(separator: "/").last.map(String.init) ?? path
    }

    /// One row per change: clients send a held change again, and each attempt is logged.
    static func list(from overview: Overview) -> [Self] {
        var seen = Set<String>()
        return overview.events.compactMap { record in
            let change = "\(record.member)\u{0}\(record.path)\u{0}\(record.base_version)\u{0}\(record.hash ?? "-")"
            guard seen.insert(change).inserted else { return nil }
            let waiting = overview.pending.first {
                $0.member == record.member && $0.path == record.path && $0.version == record.base_version && $0.to == record.hash
            }
            let answer = overview.answers.first { $0.event_id == record.event_id }
            let response = record.response
                .flatMap { try? JSONDecoder().decode(ServiceAnswer.self, from: Data($0.utf8)) }
            // "Needs review" only while a human can still answer; afterwards show what happened.
            let decision: Decision = if waiting != nil {
                .review
            } else if let answer {
                answer.action == "approve" && answer.outcome == "published" ? .allow : .block
            } else if record.decision == .review {
                .block
            } else {
                record.decision
            }

            let status: String = if waiting != nil {
                "Waiting for a human"
            } else if let answer {
                if answer.action == "reject" { "Rejected" }
                else if answer.outcome == "published" { "Approved and published" }
                else { "Approval failed: \(answer.outcome)" }
            } else if record.outcome == "held" {
                record.decision == .review ? "Held, no longer approvable" : "Not published"
            } else {
                record.outcome == "ok" || record.outcome == "merged" ? "Published" : "Not published (\(record.outcome))"
            }

            return Self(
                id: record.event_id,
                path: record.path,
                actor: record.member,
                date: Date(timeIntervalSince1970: record.at / 1000),
                decision: decision,
                status: status,
                reason: record.reason,
                policyVerdict: response?.policy?.verdict?.capitalized ?? "Not run",
                policyRule: response?.policy?.rule_ids?.joined(separator: ", ") ?? "host rule",
                detectorVerdict: response?.detector?.verdict?.replacingOccurrences(of: "_", with: " ").capitalized ?? "Not run",
                detectorModel: response?.detector?.model_version ?? "no detector answer",
                latency: response?.latency_ms.map { Int($0) },
                pending: waiting,
                groupSize: waiting?.group.map { group in overview.pending.count { $0.group == group } } ?? 1
            )
        }
    }
}
