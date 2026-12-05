import SwiftUI

struct ManagerTopology: View {
    let details: WorkspaceDetails
    let members: [WorkspaceMember]
    let trace: ManagerTrace?
    let selectedMember: String?
    let animatesNewRequests: Bool
    let selectMember: (String) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var animatedRequest: String?

    private var historicalActor: String? {
        guard let trace, !details.members.contains(where: { $0.id == trace.memberID }) else { return nil }
        return trace.actor
    }

    private var rowCount: Int { members.count + (historicalActor == nil ? 0 : 1) }
    private var boardHeight: CGFloat { max(238, CGFloat(rowCount) * 55 + 57) }

    var body: some View {
        GeometryReader { proxy in
            let map = MapLayout(size: proxy.size, memberCount: rowCount)
            let links = traceLinks(map)
            ZStack(alignment: .topLeading) {
                Canvas { context, size in
                    drawGrid(in: context, size: size)
                    drawConnections(map, links: links, in: context)
                }
                .accessibilityHidden(true)

                if let animatedRequest, case let .request(request)? = trace, request.id == animatedRequest, !links.isEmpty {
                    RoutePulse(links: links, color: trace?.color ?? Brand.accent)
                        .id(animatedRequest).accessibilityHidden(true).allowsHitTesting(false)
                }

                sectionTitle("Membres", in: map.members)
                sectionTitle("SyncHack", in: map.host)
                sectionTitle("Validation", in: map.gate)
                sectionTitle("Données", in: map.database)

                if members.isEmpty && historicalActor == nil {
                    Text("Aucun membre affiché")
                        .font(.caption).foregroundStyle(Brand.muted)
                        .frame(width: map.members.width, alignment: .leading)
                        .position(x: map.members.midX, y: map.host.midY)
                }
                ForEach(Array(members.enumerated()), id: \.element.id) { index, member in
                    let rect = map.member(at: index)
                    memberNode(member)
                        .frame(width: rect.width, height: rect.height)
                        .position(x: rect.midX, y: rect.midY)
                }
                if let historicalActor {
                    station(historicalActor, "Source archivée", icon: "clock", in: map.member(at: members.count))
                }
                station("Hôte", details.online ? "Accessible" : "Hors ligne", icon: "server.rack", in: map.host)
                station("Contrôle", gateCaption, icon: "checkmark.shield", in: map.gate, checkpoint: true)
                station("Base de données", "Versions et journal", icon: "cylinder", in: map.database)
                station("Stockage", storageCaption, icon: "externaldrive", in: map.storage)
            }
        }
        .frame(height: boardHeight)
        .background(Brand.canvas)
        .onChange(of: details.tracking?.requests.first?.id) { _, next in
            animatedRequest = nil
            guard !reduceMotion, animatesNewRequests, let next,
                  case let .request(request)? = trace, request.id == next else { return }
            animatedRequest = next
        }
    }

    private var storageCaption: String {
        guard let storage = details.tracking?.storage else { return "Contenu de l’espace" }
        let format = ByteCountFormatStyle(style: .file).locale(Locale(identifier: "fr_FR"))
        let used = storage.usedBytes.formatted(format)
        guard storage.quotaBytes > 0 else { return "\(used) · Sans quota" }
        return "\(used) / \(storage.quotaBytes.formatted(format))"
    }

    private var gateCaption: String {
        details.reviewOnly == true && details.gate == "ready" ? "Revue humaine" : details.gateTitle
    }

    private func sectionTitle(_ title: String, in rect: CGRect) -> some View {
        Text(title)
            .font(.caption.weight(.semibold)).foregroundStyle(Brand.muted)
            .frame(width: rect.width, alignment: .leading)
            .position(x: rect.midX, y: 22)
            .accessibilityHidden(true)
    }

    private func memberNode(_ member: WorkspaceMember) -> some View {
        let selected = member.id == selectedMember || trace?.memberID == member.id
        return Button {
            selectMember(member.id)
        } label: {
            HStack(spacing: 8) {
                PresenceMark(presence: member.presence)
                VStack(alignment: .leading, spacing: 3) {
                    Text(member.name).font(.callout.weight(.medium)).lineLimit(1)
                    Text(member.you ? "Cet appareil · \(member.presence.title.lowercased())" : member.presence.title)
                        .font(.caption).foregroundStyle(Brand.muted).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .background(selected ? Brand.accent.opacity(0.10) : Brand.surface, in: RoundedRectangle(cornerRadius: 8))
            .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(selected ? Brand.accent : Brand.rule) }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("\(member.name) · \(member.presence.title)")
        .accessibilityLabel("\(member.name), \(member.presence.title), \(member.owner ? "responsable" : "membre")")
        .accessibilityHint("Filtre le journal sur ce membre")
        .accessibilityAddTraits(member.id == selectedMember ? .isSelected : [])
    }

    private func station(_ title: String, _ detail: String, icon: String, in rect: CGRect, checkpoint: Bool = false) -> some View {
        HStack(spacing: 8) {
            Image(systemName: icon)
                .font(.callout.weight(.medium))
                .foregroundStyle(checkpoint ? Brand.paper : Brand.muted)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.callout.weight(.semibold)).lineLimit(1)
                Text(detail).font(.caption).lineLimit(1)
                    .foregroundStyle(checkpoint ? Brand.paper.opacity(0.82) : Brand.muted)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 10)
        .frame(width: rect.width, height: rect.height, alignment: .leading)
        .foregroundStyle(checkpoint ? Brand.paper : Brand.ink)
        .background(checkpoint ? Brand.hero : Brand.surface, in: RoundedRectangle(cornerRadius: 8))
        .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(checkpoint ? Brand.hero : Brand.rule) }
        .help("\(title) · \(detail)")
        .accessibilityElement(children: .combine)
        .position(x: rect.midX, y: rect.midY)
    }

    private func drawGrid(in context: GraphicsContext, size: CGSize) {
        let dots = Path { path in
            for x in stride(from: CGFloat(10), to: size.width, by: 13) {
                for y in stride(from: CGFloat(10), to: size.height, by: 13) {
                    path.addEllipse(in: CGRect(x: x, y: y, width: 1.25, height: 1.25))
                }
            }
        }
        context.fill(dots, with: .color(Brand.muted.opacity(0.17)))
    }

    private func drawConnections(_ map: MapLayout, links: [MapCurve], in context: GraphicsContext) {
        for (index, member) in members.enumerated() {
            draw(MapCurve(map.member(at: index), map.host), in: context,
                 color: Brand.muted.opacity(0.45), dashed: member.presence != .online)
        }
        for destination in [map.gate, map.database, map.storage] {
            draw(map.linkFromHost(to: destination), in: context, color: Brand.muted.opacity(0.38), dashed: true)
        }
        draw(MapCurve(map.gate, map.storage), in: context, color: Brand.muted.opacity(0.38), dashed: true)
        draw(MapCurve(map.gate, map.database), in: context, color: Brand.muted.opacity(0.38), dashed: true)
        if let trace {
            for link in links { draw(link, in: context, color: trace.color, emphasized: true) }
            if trace.isDecision {
                // The selected decision came from the host’s database-backed audit journal.
                draw(MapCurve(map.gate, map.database), in: context, color: trace.color.opacity(0.72), dashed: true)
            }
        }
    }

    private func draw(_ line: MapCurve, in context: GraphicsContext, color: Color, dashed: Bool = false, emphasized: Bool = false) {
        context.stroke(line.path, with: .color(color), style: StrokeStyle(
            lineWidth: emphasized ? 2 : 1, lineCap: .round, dash: dashed ? [3, 5] : []
        ))
        if emphasized {
            let end = line.end
            context.fill(Path(ellipseIn: CGRect(x: end.x - 3, y: end.y - 3, width: 6, height: 6)), with: .color(color))
        }
    }

    private func traceLinks(_ map: MapLayout) -> [MapCurve] {
        guard let trace else { return [] }
        var links: [MapCurve] = []
        if let index = members.firstIndex(where: { $0.id == trace.memberID }) {
            links.append(MapCurve(map.member(at: index), map.host))
        } else if historicalActor != nil {
            links.append(MapCurve(map.member(at: members.count), map.host))
        }
        switch trace {
        case let .request(request):
            let destination = switch request.target {
            case .gate: map.gate
            case .database: map.database
            case .storage: map.storage
            }
            links.append(map.linkFromHost(to: destination))
        case let .decision(event):
            links.append(MapCurve(map.host, map.gate))
            if event.committed { links.append(MapCurve(map.gate, map.storage)) }
        }
        return links
    }
}

struct PresenceMark: View {
    let presence: Presence

    var body: some View {
        Group {
            switch presence {
            case .online:
                Circle().fill(Brand.status(.allow).foreground).frame(width: 8, height: 8)
            case .offline:
                Circle().strokeBorder(Brand.muted, lineWidth: 1).frame(width: 8, height: 8)
            case .unknown:
                Image(systemName: "minus").font(.system(size: 8, weight: .semibold)).foregroundStyle(Brand.muted)
            }
        }
        .frame(width: 9, height: 10)
        .accessibilityHidden(true)
    }
}

private struct MapLayout {
    let members: CGRect
    let host: CGRect
    let gate: CGRect
    let database: CGRect
    let storage: CGRect
    let memberCount: Int

    init(size: CGSize, memberCount: Int) {
        self.memberCount = memberCount
        let inset = CGFloat(18)
        let spacing = max(24, size.width * 0.065)
        let available = max(0, size.width - 2 * inset - 3 * spacing)
        let center = (size.height + 30) / 2
        let commonHeight = CGFloat(52)
        let membersWidth = available * 0.28
        let hostWidth = available * 0.23
        let gateWidth = available * 0.21
        let dataWidth = available - membersWidth - hostWidth - gateWidth
        members = CGRect(x: inset, y: center, width: membersWidth, height: 0)
        host = CGRect(x: members.maxX + spacing, y: center - commonHeight / 2, width: hostWidth, height: commonHeight)
        gate = CGRect(x: host.maxX + spacing, y: center - commonHeight / 2, width: gateWidth, height: commonHeight)
        database = CGRect(x: gate.maxX + spacing, y: center - 76 - commonHeight / 2, width: dataWidth, height: commonHeight)
        storage = CGRect(x: database.minX, y: center + 65 - commonHeight / 2, width: dataWidth, height: commonHeight)
    }

    func member(at index: Int) -> CGRect {
        let offset = CGFloat(index) - CGFloat(max(0, memberCount - 1)) / 2
        let height = CGFloat(45)
        return CGRect(x: members.minX, y: host.midY + offset * 55 - height / 2, width: members.width, height: height)
    }

    func linkFromHost(to destination: CGRect) -> MapCurve {
        MapCurve(host, destination, bendX: destination == gate ? nil : gate.minX - 6)
    }
}

private nonisolated struct MapCurve {
    let start: CGPoint
    let end: CGPoint
    private let bend: CGPoint?

    init(_ startRect: CGRect, _ endRect: CGRect, bendX: CGFloat? = nil) {
        start = CGPoint(x: startRect.maxX, y: startRect.midY)
        end = CGPoint(x: endRect.minX, y: endRect.midY)
        bend = bendX.map { CGPoint(x: $0, y: endRect.midY) }
    }

    private var curveEnd: CGPoint { bend ?? end }
    private var controlX: CGFloat { (start.x + curveEnd.x) / 2 }

    var path: Path {
        Path {
            $0.move(to: start)
            $0.addCurve(to: curveEnd, control1: CGPoint(x: controlX, y: start.y), control2: CGPoint(x: controlX, y: curveEnd.y))
            if bend != nil { $0.addLine(to: end) }
        }
    }

    func point(at t: CGFloat) -> CGPoint {
        guard let bend else { return pointOnCurve(at: t) }
        let length = hypot(bend.x - start.x, bend.y - start.y)
        let portion = length / (length + end.x - bend.x)
        if t < portion { return pointOnCurve(at: t / portion) }
        let x = bend.x + (end.x - bend.x) * (t - portion) / (1 - portion)
        return CGPoint(x: x, y: end.y)
    }

    private func pointOnCurve(at t: CGFloat) -> CGPoint {
        let r = 1 - t
        let x = r * r * r * start.x + 3 * r * t * controlX + t * t * t * curveEnd.x
        let y = r * r * (r + 3 * t) * start.y + t * t * (t + 3 * r) * curveEnd.y
        return CGPoint(x: x, y: y)
    }
}

private struct RoutePulse: View {
    let links: [MapCurve]
    let color: Color
    @State private var progress = CGFloat.zero
    @State private var visible = true

    var body: some View {
        PulseShape(links: links, progress: progress)
            .fill(color)
            .opacity(visible ? 1 : 0)
            .task {
                withAnimation(.easeInOut(duration: 0.55)) { progress = 1 }
                do { try await Task.sleep(for: .milliseconds(550)) } catch { return }
                withAnimation(.easeOut(duration: 0.12)) { visible = false }
            }
    }
}

private nonisolated struct PulseShape: Shape {
    let links: [MapCurve]
    var progress: CGFloat

    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func path(in rect: CGRect) -> Path {
        guard !links.isEmpty else { return Path() }
        let step = progress * CGFloat(links.count)
        let index = min(Int(step), links.count - 1)
        let point = links[index].point(at: step - CGFloat(index))
        return Path(ellipseIn: CGRect(x: point.x - 4, y: point.y - 4, width: 8, height: 8))
    }
}
