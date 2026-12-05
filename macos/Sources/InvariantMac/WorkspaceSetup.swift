import AppKit
import SwiftUI

struct WorkspaceSetup: View {
    let submit: (WorkspaceMode, String, URL, String) async throws -> Void

    @Environment(\.dismiss) private var dismiss
    @FocusState private var entryFocused: Bool
    @State private var mode: WorkspaceMode
    @State private var names: [WorkspaceMode: String] = [:]
    @State private var parent: URL?
    @State private var invitation = ""
    @State private var error: String?
    @State private var busy = false

    init(mode: WorkspaceMode, submit: @escaping (WorkspaceMode, String, URL, String) async throws -> Void) {
        _mode = State(initialValue: mode)
        self.submit = submit
    }

    private var joining: Bool { mode == .join }
    private var name: String { names[mode, default: ""].trimmingCharacters(in: .whitespacesAndNewlines) }
    private var cleanInvitation: String { invitation.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var nameValid: Bool {
        !name.isEmpty && name.utf16.count <= 64 && !name.hasPrefix(".")
            && name.rangeOfCharacter(from: CharacterSet(charactersIn: "/\\:").union(.controlCharacters)) == nil
    }
    private var canSubmit: Bool {
        !busy && nameValid && parent != nil && (!joining || !cleanInvitation.isEmpty)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 9) {
                Text(joining ? "Rejoindre un espace" : "Créer un espace sécurisé")
                    .font(.system(size: 26, weight: .medium)).tracking(-0.55)
                    .accessibilityAddTraits(.isHeader)
                Text(joining
                     ? "Colle l’invitation reçue de ton équipe. INVARIANT vérifie l’hôte et prépare ton dossier."
                     : "Choisis le nom et l’emplacement. INVARIANT crée le dossier et lance l’hôte SyncHack sur ce Mac.")
                    .foregroundStyle(Brand.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Picker("Type d’accès", selection: $mode) {
                Text("Rejoindre").tag(WorkspaceMode.join)
                Text("Créer").tag(WorkspaceMode.create)
            }
            .labelsHidden()
            .pickerStyle(.segmented)
            .disabled(busy)
            .onChange(of: mode) { _, _ in
                error = nil
                entryFocused = true
            }

            VStack(alignment: .leading, spacing: 15) {
                if joining {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Invitation d’équipe").font(.callout.weight(.medium))
                        SecureField("Colle le lien complet", text: $invitation)
                            .accessibilityLabel("Invitation d’équipe")
                            .focused($entryFocused)
                        Text("Demande une invitation au responsable qui a créé l’espace.")
                            .font(.caption).foregroundStyle(Brand.muted)
                    }
                }
                VStack(alignment: .leading, spacing: 6) {
                    let label = joining ? "Nom du dossier sur ce Mac" : "Nom de l’espace"
                    Text(label).font(.callout.weight(.medium))
                    let field = TextField("Ex. Design Ops", text: Binding(
                        get: { names[mode, default: ""] },
                        set: { names[mode] = $0 }
                    ))
                    .accessibilityLabel(label)
                    if joining { field } else { field.focused($entryFocused) }
                    if !name.isEmpty && !nameValid {
                        Text("Utilise jusqu’à 64 caractères. Évite les barres obliques, les deux-points et le point initial.")
                            .font(.caption).foregroundStyle(Brand.status(.block).foreground)
                    }
                }

                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Emplacement du dossier").font(.callout.weight(.medium))
                        Text(destinationLabel)
                            .font(.caption).foregroundStyle(Brand.muted)
                            .lineLimit(2).truncationMode(.middle)
                            .textSelection(.enabled)
                    }
                    Spacer()
                    Button(parent == nil ? "Choisir…" : "Modifier…", action: selectParent)
                }
                .padding(12)
                .background(Brand.canvas, in: RoundedRectangle(cornerRadius: 8))
                .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Brand.rule) }
            }
            .textFieldStyle(.roundedBorder)
            .controlSize(.large)
            .disabled(busy)

            if let error {
                Label(error, systemImage: "exclamationmark.circle")
                    .font(.callout).foregroundStyle(Brand.status(.block).foreground)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Divider()
            HStack(spacing: 12) {
                if busy {
                    ProgressView().controlSize(.small).accessibilityHidden(true)
                    Text(joining ? "Vérification de l’hôte…" : "Préparation de l’espace…")
                        .font(.callout).foregroundStyle(Brand.muted)
                        .accessibilityAddTraits(.updatesFrequently)
                }
                Spacer()
                Button("Annuler") { dismiss() }.keyboardShortcut(.cancelAction).disabled(busy)
                Button(joining ? "Rejoindre l’espace" : "Créer l’espace", action: connect)
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!canSubmit)
            }
        }
        .padding(26)
        .frame(width: 520)
        .background(Brand.surface)
        .foregroundStyle(Brand.ink)
        .onAppear { entryFocused = true }
        .interactiveDismissDisabled(busy)
    }

    private var destinationLabel: String {
        guard let parent else { return "Choisis un dossier local ou un volume déjà monté." }
        return nameValid ? parent.appending(path: name).path(percentEncoded: false) : parent.path(percentEncoded: false)
    }

    private func selectParent() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.directoryURL = parent ?? FileManager.default.homeDirectoryForCurrentUser
        panel.prompt = "Choisir"
        panel.begin { response in
            if response == .OK { parent = panel.url }
        }
    }

    private func connect() {
        guard canSubmit, let parent else { return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                try await submit(mode, name, parent, cleanInvitation)
                dismiss()
            } catch {
                self.error = recovery(for: error)
            }
        }
    }

    private func recovery(for failure: Error) -> String {
        let message = failure.localizedDescription
        if message.hasPrefix("Le moteur") || message.hasPrefix("Node.js") || message.hasPrefix("L’espace a été créé") {
            return message
        }
        let source = message.lowercased()
        if source.contains("already exists") {
            return "Un dossier porte déjà ce nom. Change le nom ou choisis un autre emplacement."
        }
        if source.contains("already synced") || source.contains("can't share") {
            return "Choisis un emplacement en dehors des espaces déjà synchronisés."
        }
        if source.contains("enoent") || source.contains("eacces") || source.contains("eperm") {
            return "L’emplacement est indisponible ou protégé. Choisis un dossier où tu peux écrire."
        }
        if source.contains("openssl") { return "Le certificat de l’hôte n’a pas pu être créé. Vérifie la disponibilité d’OpenSSL sur ce Mac." }
        if joining {
            if source.contains("expired") || source.contains("invite looks like") || source.contains("https invitation") {
                return "L’invitation est incomplète ou expirée. Demande à l’équipe de la copier à nouveau."
            }
            if source.contains("does not advertise") {
                return "Cet hôte ne dispose pas du contrôle INVARIANT. Demande une invitation à un espace compatible."
            }
            if source.contains("key does not match") || source.contains("certificate") {
                return "L’identité de l’hôte n’a pas pu être vérifiée. Demande une invitation récente au responsable."
            }
            return "Impossible de rejoindre l’espace. Vérifie le réseau et demande au responsable si l’app est ouverte sur le Mac hôte."
        }
        return "L’espace n’a pas pu démarrer. Vérifie que le dossier est accessible et réessaie."
    }
}
