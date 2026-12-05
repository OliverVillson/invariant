import SwiftUI

struct WorkspaceReviewView: View {
    @State private var host: Host
    @State private var selectedID: DecisionEvent.ID?
    @State private var confirmStop = false

    init(model: WorkspaceModel, space: Workspace) {
        let id = space.id
        _host = State(initialValue: Host(
            reader: { try await model.securityOverview(for: id) },
            writer: { action, body in try await model.securityAction(action, fields: body, for: id) }
        ))
    }

    private var selected: DecisionEvent? { host.events.first { $0.id == selectedID } }
    private var canManage: Bool { host.overview?.admin == true && host.problem == nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 15) {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Modifications à synchroniser")
                        .font(.title2.weight(.medium)).accessibilityAddTraits(.isHeader)
                    Text(instructions)
                        .font(.callout).foregroundStyle(Brand.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 10)
                if canManage {
                    if host.overview?.stopped == true {
                        Button("Reprendre les écritures") { Task { await host.suspend("*", false) } }
                            .buttonStyle(.bordered).disabled(host.busy)
                    } else {
                        Button("Suspendre les écritures", systemImage: "pause") { confirmStop = true }
                            .buttonStyle(.bordered).disabled(host.busy)
                    }
                }
            }

            if let problem = host.problem {
                Text(problem)
                    .font(.callout).foregroundStyle(Brand.status(.review).foreground)
            }

            if host.events.isEmpty {
                if host.overview != nil {
                    ContentUnavailableView(
                        "Aucune modification enregistrée",
                        systemImage: "tray",
                        description: Text("Les modifications vérifiées par l’hôte apparaîtront ici.")
                    )
                    .frame(maxWidth: .infinity, minHeight: 180)
                } else if host.problem == nil {
                    ProgressView("Chargement des modifications…")
                        .frame(maxWidth: .infinity, minHeight: 150)
                }
            } else {
                HStack(alignment: .top, spacing: 0) {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 1) {
                            ForEach(host.events) { entry in row(entry) }
                        }
                        .padding(8)
                    }
                    .frame(width: 244, height: 410)
                    Divider().frame(height: 410)
                    if let selected {
                        DecisionDetail(event: selected, host: host, compact: true)
                            .id(selected.id)
                            .frame(maxWidth: .infinity)
                            .frame(height: 410)
                    } else {
                        ContentUnavailableView("Choisis une modification", systemImage: "doc.text")
                            .frame(maxWidth: .infinity)
                            .frame(height: 410)
                    }
                }
                .background(Brand.surface, in: RoundedRectangle(cornerRadius: 12))
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Brand.rule) }
            }
        }
        .task { await host.watch() }
        .onChange(of: host.events.map(\.id), initial: true) { _, ids in
            if selectedID.map(ids.contains) != true { selectedID = ids.first }
        }
        .alert("Action refusée par l’hôte", isPresented: Binding(
            get: { host.actionError != nil },
            set: { if !$0 { host.actionError = nil } }
        )) {
            Button("Fermer", role: .cancel) {}
        } message: {
            Text(host.actionError ?? "")
        }
        .confirmationDialog("Suspendre toutes les écritures de cet espace ?", isPresented: $confirmStop) {
            Button("Suspendre les écritures", role: .destructive) { Task { await host.suspend("*", true) } }
        } message: {
            Text("Les membres gardent l’accès aux fichiers reçus. Les changements restent locaux jusqu’à la reprise.")
        }
    }

    private var instructions: String {
        guard let overview = host.overview else { return "Consulte le résultat des vérifications effectuées par l’hôte." }
        if overview.stopped { return "Les écritures sont suspendues. Les fichiers déjà reçus restent accessibles." }
        if overview.service?.health?.mode == "human_review" {
            return overview.admin ? "Vérifie chaque modification avant de la publier dans les dossiers des membres."
                                  : "Tes modifications doivent être validées par le responsable avant leur partage."
        }
        return overview.admin ? "Vérifie les modifications retenues et décide de leur publication."
                              : "Consulte l’état de tes modifications envoyées à l’hôte."
    }

    private func row(_ event: DecisionEvent) -> some View {
        let active = event.id == selectedID
        let status = Brand.status(event.decision)
        return Button {
            selectedID = event.id
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 9) {
                Image(systemName: event.decision.symbol)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(status.foreground)
                    .frame(width: 16)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(event.fileName).font(.callout.weight(.medium)).lineLimit(1)
                    Text(event.decision.title).font(.caption).foregroundStyle(Brand.muted)
                }
                Spacer(minLength: 3)
                Text(event.date, format: .dateTime.hour().minute())
                    .font(.caption.monospacedDigit()).foregroundStyle(Brand.muted)
            }
            .padding(10)
            .background(active ? Brand.accent.opacity(0.1) : .clear, in: RoundedRectangle(cornerRadius: 7))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(active ? .isSelected : [])
    }
}
