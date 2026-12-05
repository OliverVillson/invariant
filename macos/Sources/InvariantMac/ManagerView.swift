import SwiftUI

struct ManagerView: View {
    let details: WorkspaceDetails
    @State private var memberID: String?
    @State private var eventID: String?

    private var events: [SyncEvent] {
        guard let memberID else { return details.events }
        return details.events.filter { $0.memberID == memberID }
    }

    private var event: SyncEvent? {
        events.first { $0.id == eventID } ?? events.first
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Carte de synchronisation").font(.title2.weight(.medium)).accessibilityAddTraits(.isHeader)
                        Text("Sélectionne un membre ou un événement pour suivre son passage.")
                            .font(.callout).foregroundStyle(Brand.muted)
                    }
                    Spacer()
                    Text("\(details.members.count { $0.presence == .online }) en ligne")
                    Text("·").accessibilityHidden(true)
                    Text("\(details.members.count { $0.presence == .offline }) hors ligne")
                }
                .padding(.horizontal, 20)
                .padding(.top, 19)
                Divider()
                Topology(
                    details: details, focus: event, selectedID: memberID,
                    onSelect: { id in
                        memberID = memberID == id ? nil : id
                        eventID = nil
                    }
                )
                if let event {
                    HStack(spacing: 10) {
                        DecisionLabel(event: event)
                        Text(event.path).font(.system(.caption, design: .monospaced)).lineLimit(1).truncationMode(.middle)
                        Spacer()
                        Text(event.date, format: .dateTime.hour().minute()).font(.caption.monospacedDigit())
                    }
                    .foregroundStyle(Brand.muted)
                    .padding(.horizontal, 20).padding(.bottom, 15)
                }
            }
            .background(Brand.surface, in: RoundedRectangle(cornerRadius: 16))
            .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(Brand.rule) }

            HStack {
                Text("Journal des demandes").font(.title2.weight(.medium)).accessibilityAddTraits(.isHeader)
                Spacer()
                if memberID != nil {
                    Button("Tous les membres", systemImage: "xmark.circle") {
                        memberID = nil
                        eventID = nil
                    }
                    .buttonStyle(.borderless)
                }
            }

            if events.isEmpty {
                Text(details.monitoringAvailable ? "Aucune demande dans cette vue." : "Le journal est temporairement indisponible.")
                    .foregroundStyle(Brand.muted)
                    .padding(.vertical, 9)
            } else {
                auditList
            }
        }
        .onChange(of: details.members.map(\.id)) { _, members in
            if let memberID, !members.contains(memberID) {
                self.memberID = nil
                eventID = nil
            }
        }
    }

    private var auditList: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(events) { item in
                Button {
                    eventID = item.id
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: event?.id == item.id ? "circle.inset.filled" : "circle")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(event?.id == item.id ? Brand.accent : Brand.muted)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(item.path).font(.system(.callout, design: .monospaced)).lineLimit(1).truncationMode(.middle)
                            Text(item.actor).font(.caption).foregroundStyle(Brand.muted)
                        }
                        Spacer(minLength: 10)
                        DecisionLabel(event: item)
                        Text(item.date, format: .dateTime.hour().minute())
                            .font(.caption.monospacedDigit()).foregroundStyle(Brand.muted)
                            .frame(width: 72, alignment: .trailing)
                    }
                    .padding(.horizontal, 15).padding(.vertical, 10)
                    .background(event?.id == item.id ? Brand.accent.opacity(0.09) : .clear)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(event?.id == item.id ? .isSelected : [])
                if event?.id == item.id {
                    eventDetail(item)
                }
                if item.id != events.last?.id { Divider() }
            }
        }
        .background(Brand.surface)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Brand.rule) }
    }

    private func eventDetail(_ item: SyncEvent) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(item.reason).font(.callout).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 16) {
                if let rule = item.policyRule, !rule.isEmpty {
                    Label(rule, systemImage: "text.document")
                }
                if let verdict = item.detectorVerdict {
                    Label(verdict.replacingOccurrences(of: "_", with: " ").capitalized, systemImage: "waveform.path")
                }
                if let latency = item.latency {
                    Label("\(latency) ms", systemImage: "timer")
                }
            }
            .font(.system(.caption, design: .monospaced))
            .foregroundStyle(Brand.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, 38).padding(.trailing, 15).padding(.vertical, 11)
    }
}

private struct DecisionLabel: View {
    let event: SyncEvent

    var body: some View {
        let appearance = event.kind.map { Brand.status($0) }
        Text(event.title)
            .font(.caption.weight(.medium))
            .foregroundStyle(appearance?.foreground ?? Brand.muted)
            .padding(.horizontal, 8).padding(.vertical, 4)
            .background(appearance?.background ?? Brand.canvas, in: RoundedRectangle(cornerRadius: 5))
            .fixedSize(horizontal: true, vertical: false)
    }
}

private struct Topology: View {
    let details: WorkspaceDetails
    let focus: SyncEvent?
    let selectedID: String?
    let onSelect: (String) -> Void

    private let inset: CGFloat = 21
    private let row: CGFloat = 57
    private let nodeHeight: CGFloat = 48
    private var height: CGFloat { max(214, CGFloat(details.members.count) * row + 22) }

    var body: some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            let memberWidth = min(222, width * 0.30)
            let gateWidth = min(200, width * 0.28)
            let storeWidth = min(198, width * 0.27)
            let gateX = width * 0.53
            let storeX = width - inset - storeWidth / 2
            let centerY = proxy.size.height / 2
            let firstY = centerY - CGFloat(max(0, details.members.count - 1)) * row / 2
            ZStack(alignment: .topLeading) {
                Canvas { context, _ in
                    for (index, member) in details.members.enumerated() {
                        let start = CGPoint(x: inset + memberWidth, y: firstY + CGFloat(index) * row)
                        let end = CGPoint(x: gateX - gateWidth / 2, y: centerY)
                        let highlighted = focus?.memberID == member.id
                        connection(
                            from: start, to: end, context: context,
                            color: highlighted ? Brand.accent : Brand.muted.opacity(0.47),
                            active: highlighted, dashed: member.presence != .online && !highlighted
                        )
                    }
                    let start = CGPoint(x: gateX + gateWidth / 2, y: centerY)
                    let end = CGPoint(x: storeX - storeWidth / 2, y: centerY)
                    connection(
                        from: start, to: end, context: context,
                        color: focus?.committed == true ? Brand.accent : Brand.muted.opacity(0.39),
                        active: focus?.committed == true, dashed: focus?.committed != true
                    )
                }
                .accessibilityHidden(true)

                if details.members.isEmpty {
                    Text("Aucun membre confirmé").font(.caption).foregroundStyle(Brand.muted)
                        .frame(width: memberWidth).position(x: inset + memberWidth / 2, y: centerY)
                }
                ForEach(Array(details.members.enumerated()), id: \.element.id) { index, member in
                    memberNode(member)
                        .frame(width: memberWidth, height: nodeHeight)
                        .position(x: inset + memberWidth / 2, y: firstY + CGFloat(index) * row)
                }
                station(
                    "Contrôle", subtitle: details.gateTitle,
                    icon: "shield.lefthalf.filled", emphasis: true
                )
                .frame(width: gateWidth)
                .position(x: gateX, y: centerY)

                station("Stockage", subtitle: "Fichiers partagés", icon: "externaldrive", emphasis: false)
                    .frame(width: storeWidth)
                    .position(x: storeX, y: centerY)
            }
        }
        .frame(height: height)
    }

    private func memberNode(_ member: WorkspaceMember) -> some View {
        Button {
            onSelect(member.id)
        } label: {
            HStack(spacing: 9) {
                Image(systemName: member.owner ? "person.badge.key" : "person")
                    .font(.callout)
                    .foregroundStyle(Brand.muted)
                VStack(alignment: .leading, spacing: 2) {
                    Text(member.name).font(.callout.weight(.medium)).lineLimit(1)
                    Text(member.you ? "Toi · \(member.presence.title)" : member.presence.title)
                        .font(.caption).foregroundStyle(Brand.muted)
                }
                Spacer(minLength: 0)
                Circle()
                    .fill(member.presence == .online ? Brand.status(.allow).foreground : Brand.muted.opacity(0.65))
                    .frame(width: 7, height: 7)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(selectedID == member.id ? Brand.accent.opacity(0.10) : Brand.canvas, in: RoundedRectangle(cornerRadius: 9))
            .overlay {
                RoundedRectangle(cornerRadius: 9).strokeBorder(selectedID == member.id ? Brand.accent : Brand.rule)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selectedID == member.id ? .isSelected : [])
    }

    private func station(_ title: String, subtitle: String, icon: String, emphasis: Bool) -> some View {
        HStack(spacing: 9) {
            Image(systemName: icon)
                .foregroundStyle(emphasis ? Brand.paper : Brand.muted)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.callout.weight(.medium))
                Text(subtitle).font(.caption).foregroundStyle(emphasis ? Brand.paper.opacity(0.80) : Brand.muted)
            }
            Spacer(minLength: 0)
        }
        .foregroundStyle(emphasis ? Brand.paper : Brand.ink)
        .frame(maxWidth: .infinity, minHeight: 55, alignment: .leading)
        .padding(.horizontal, 10)
        .background(emphasis ? Brand.hero : Brand.canvas, in: RoundedRectangle(cornerRadius: 9))
        .overlay { RoundedRectangle(cornerRadius: 9).strokeBorder(emphasis ? Brand.accent : Brand.rule) }
        .accessibilityElement(children: .combine)
    }

    private func connection(from start: CGPoint, to end: CGPoint, context: GraphicsContext, color: Color, active: Bool, dashed: Bool) {
        let middle = (start.x + end.x) / 2
        let path = Path {
            $0.move(to: start)
            $0.addCurve(to: end, control1: CGPoint(x: middle, y: start.y), control2: CGPoint(x: middle, y: end.y))
        }
        context.stroke(path, with: .color(color), style: StrokeStyle(lineWidth: active ? 2 : 1, dash: dashed ? [4, 5] : []))
        if active {
            let point = CGRect(x: end.x - 3, y: end.y - 3, width: 6, height: 6)
            context.fill(Path(ellipseIn: point), with: .color(color))
        }
    }
}
