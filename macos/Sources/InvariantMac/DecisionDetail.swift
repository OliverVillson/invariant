import SwiftUI

struct DecisionDetail: View {
    let event: DecisionEvent
    let host: Host
    @State private var confirmApprove = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                header
                explanation
                if let pending = event.pending {
                    review(pending)
                }
                evidence
                context
            }
            .frame(maxWidth: 760, alignment: .leading)
            .padding(26)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(Brand.canvas)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(event.decision.title, systemImage: event.decision.symbol)
                .font(.caption.weight(.semibold))
                .foregroundStyle(Brand.paper)
                .padding(.vertical, 4)
                .padding(.horizontal, 8)
                .overlay {
                    RoundedRectangle(cornerRadius: 4)
                        .strokeBorder(Brand.paper.opacity(0.55), lineWidth: 1)
                }
            Text(event.fileName)
                .font(.system(size: 31, weight: .medium))
                .tracking(-0.9)
                .lineLimit(2)
                .accessibilityAddTraits(.isHeader)
            Text(event.path)
                .font(.system(.callout, design: .monospaced))
                .foregroundStyle(Brand.paper.opacity(0.84))
                .lineLimit(1)
                .truncationMode(.middle)
        }
        .foregroundStyle(Brand.paper)
        .padding(22)
        .frame(maxWidth: .infinity, minHeight: 146, alignment: .leading)
        .background(alignment: .trailing) {
            GeometryReader { geometry in
                ZStack(alignment: .trailing) {
                    Brand.hero
                    if let cover = Brand.cover {
                        Image(nsImage: cover)
                            .resizable()
                            .scaledToFill()
                            .frame(width: geometry.size.width, height: geometry.size.height)
                            .clipped()
                            .accessibilityHidden(true)
                    }
                    LinearGradient(
                        stops: [
                            .init(color: Brand.hero, location: 0),
                            .init(color: Brand.hero.opacity(0.93), location: 0.49),
                            .init(color: Brand.hero.opacity(0.16), location: 1)
                        ],
                        startPoint: .leading,
                        endPoint: .trailing
                    )
                }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 9))
    }

    private var explanation: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(event.status)
                .font(.title2.weight(.semibold))
                .foregroundStyle(Brand.ink)
                .accessibilityAddTraits(.isHeader)
            Text(event.reason)
                .font(.body)
                .foregroundStyle(Brand.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func review(_ pending: Overview.Pending) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let diff = pending.diff {
                ScrollView {
                    Text(diff.isEmpty ? AttributedString("(no line changes)") : colored(diff))
                        .font(.system(.callout, design: .monospaced))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(12)
                }
                .frame(maxHeight: 220)
                .fixedSize(horizontal: false, vertical: true)
                .background(Brand.surface, in: RoundedRectangle(cornerRadius: 7))
                .accessibilityLabel("Proposed change")
            } else {
                Label("This content is binary or too large to show. Approve only if you checked it on the author's machine.", systemImage: "eye.slash")
                    .foregroundStyle(Brand.muted)
            }

            if host.overview?.admin != true {
                Text("Only the project admin can answer this review.")
                    .foregroundStyle(Brand.muted)
            } else {
                if event.groupSize > 1 {
                    Text("This is a rename: your answer applies to both halves.")
                        .foregroundStyle(Brand.muted)
                }
                if !pending.approvable {
                    Text("It conflicts with another change, so it cannot be approved here.")
                        .foregroundStyle(Brand.muted)
                }
                HStack(spacing: 10) {
                    Button("Approve and publish") { confirmApprove = true }
                        .buttonStyle(.borderedProminent)
                        .disabled(!pending.approvable || host.busy)
                    Button("Reject", role: .destructive) { Task { await host.reject(pending.event) } }
                        .disabled(host.busy)
                    Spacer()
                    Text("Expires \(Date(timeIntervalSince1970: pending.expires / 1000), format: .dateTime.hour().minute())")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(Brand.muted)
                }
            }
        }
        .confirmationDialog("Publish \(event.fileName) to everyone?", isPresented: $confirmApprove) {
            Button("Approve and publish") { Task { await host.approve(pending.event) } }
        } message: {
            Text("The change from \(event.actor) is written to every member's folder.")
        }
    }

    /// Added lines in the allow colour, removed lines in the block colour, so a reviewer sees what changes.
    private func colored(_ diff: String) -> AttributedString {
        var out = AttributedString()
        for (i, line) in diff.split(separator: "\n", omittingEmptySubsequences: false).enumerated() {
            var part = AttributedString((i == 0 ? "" : "\n") + line)
            if line.hasPrefix("+") { part.foregroundColor = Brand.status(.allow).foreground }
            if line.hasPrefix("-") { part.foregroundColor = Brand.status(.block).foreground }
            out += part
        }
        return out
    }

    private var evidence: some View {
        HStack(alignment: .top, spacing: 1) {
            evidenceField("Policy", value: event.policyVerdict, note: event.policyRule)
            evidenceField("Risk assessment", value: event.detectorVerdict, note: "\(event.detectorModel) · advisory")
        }
        .padding(1)
        .background(Brand.rule)
        .clipShape(RoundedRectangle(cornerRadius: 7))
    }

    private func evidenceField(_ title: String, value: String, note: String) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title)
                .font(.callout)
                .foregroundStyle(Brand.muted)
            Text(value)
                .font(.title3.weight(.semibold))
                .foregroundStyle(Brand.ink)
            Text(note)
                .font(.system(.caption, design: .monospaced))
                .foregroundStyle(Brand.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Brand.surface)
        .accessibilityElement(children: .combine)
    }

    private var context: some View {
        VStack(alignment: .leading, spacing: 11) {
            Text("Change details")
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            Divider().overlay(Brand.rule)
            Grid(alignment: .leading, horizontalSpacing: 22, verticalSpacing: 10) {
                contextRow("Member", value: event.actor)
                contextRow("Recorded", value: event.date.formatted(.dateTime.month(.abbreviated).day().hour().minute()))
                contextRow("Latency", value: event.latency.map { "\($0) ms" } ?? "not reported")
                contextRow("Event", value: event.id)
            }
        }
        .foregroundStyle(Brand.ink)
    }

    private func contextRow(_ name: String, value: String) -> some View {
        GridRow {
            Text(name)
                .foregroundStyle(Brand.muted)
            Text(value)
                .font(.system(.callout, design: .monospaced))
                .textSelection(.enabled)
        }
    }
}
