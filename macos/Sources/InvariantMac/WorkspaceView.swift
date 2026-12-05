import AppKit
import SwiftUI

struct WorkspaceView: View {
    @Environment(\.openWindow) private var openWindow
    @State private var model = WorkspaceModel()
    @State private var setup: WorkspaceMode?
    @State private var management = false
    @State private var inviteMessage: String?

    var body: some View {
        ScrollView {
            Group {
                if let space = model.selected { workspace(space) }
                else { welcome }
            }
            .padding(.horizontal, 34)
            .padding(.vertical, 28)
            .frame(maxWidth: 1200, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Brand.canvas)
        .safeAreaInset(edge: .top, spacing: 0) { topBar }
        .sheet(item: $setup) { mode in
            WorkspaceSetup(mode: mode) { name, parent, invitation in
                try await model.connect(mode: mode, name: name, parent: parent, invitation: invitation)
                management = false
                inviteMessage = nil
            }
        }
        .task {
            await model.refresh()
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(4)) } catch { break }
                if !model.demo {
                    await model.refresh()
                    await model.refreshFiles()
                }
            }
        }
    }

    private var topBar: some View {
        VStack(spacing: 0) {
            HStack(spacing: 14) {
                if let logo = Brand.wordmark {
                    Image(nsImage: logo).renderingMode(.template).resizable().scaledToFit()
                        .frame(width: 142, height: 47).frame(height: 27).clipped()
                        .foregroundStyle(Brand.ink).accessibilityLabel("INVARIANT")
                } else {
                    Text("INVARIANT").font(.headline)
                }
                Spacer()
                if model.selected != nil {
                    if model.demo { Text("Aperçu de démonstration").font(.caption).foregroundStyle(Brand.muted) }
                    Button("Mes espaces", systemImage: "square.grid.2x2") {
                        model.showSpaces()
                        management = false
                        inviteMessage = nil
                    }
                    .buttonStyle(.borderless)
                } else {
                    if Connection.load() != nil {
                        Button("Journal existant") { openWindow(id: "activity") }
                            .buttonStyle(.borderless)
                    }
                    Button("Rejoindre") { setup = .join }.buttonStyle(.bordered)
                }
            }
            .padding(.horizontal, 33).padding(.vertical, 11)
            Rectangle().fill(Brand.rule).frame(height: 1)
        }
        .background(Brand.surface)
    }

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 22) {
            VStack(alignment: .leading, spacing: 10) {
                Text("Tes espaces de travail")
                    .font(.system(size: 35, weight: .medium)).tracking(-0.9)
                    .accessibilityAddTraits(.isHeader)
                Text("Crée un espace pour ton équipe ou rejoins un espace avec l’invitation que tu as reçue.")
                    .foregroundStyle(Brand.paper.opacity(0.86))
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 390, alignment: .leading)
                HStack(spacing: 10) {
                    Button("Créer un espace", systemImage: "plus") { setup = .create }.buttonStyle(.borderedProminent)
                    Button("Voir la démo Manager") {
                        model.openDemo()
                        management = true
                    }
                    .buttonStyle(.bordered).tint(Brand.paper)
                }
                .controlSize(.large).padding(.top, 5)
            }
            .foregroundStyle(Brand.paper).padding(27)
            .frame(maxWidth: .infinity, minHeight: 218, alignment: .leading)
            .background {
                GeometryReader { proxy in
                    ZStack {
                        Brand.hero
                        if let cover = Brand.cover {
                            Image(nsImage: cover).resizable().scaledToFill()
                                .frame(width: proxy.size.width, height: proxy.size.height)
                                .clipped().accessibilityHidden(true)
                        }
                        LinearGradient(colors: [Brand.hero, Brand.hero.opacity(0.91), Brand.hero.opacity(0.22)], startPoint: .leading, endPoint: .trailing)
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 16))
            if let error = model.error { notice(error, icon: "exclamationmark.triangle") }
            if !model.spaces.isEmpty {
                Text("Mes espaces").font(.title2.weight(.medium)).accessibilityAddTraits(.isHeader)
                VStack(spacing: 0) {
                    ForEach(model.spaces) { space in
                        Button {
                            management = false
                            Task { await model.open(space) }
                        } label: {
                            HStack {
                                Image(systemName: "folder").frame(width: 22)
                                Text(space.name).fontWeight(.medium)
                                Spacer()
                                Text(space.online ? "En ligne" : "Hors ligne").font(.caption).foregroundStyle(Brand.muted)
                                Image(systemName: "chevron.right").font(.caption)
                            }
                            .padding(15)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        if space.id != model.spaces.last?.id { Divider() }
                    }
                }
                .background(Brand.surface, in: RoundedRectangle(cornerRadius: 12))
                .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Brand.rule) }
            }
        }
    }

    private func workspace(_ space: Workspace) -> some View {
        VStack(alignment: .leading, spacing: 22) {
            HStack(alignment: .center, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(space.name).font(.system(size: 34, weight: .medium)).tracking(-0.9)
                        .lineLimit(1).accessibilityAddTraits(.isHeader)
                    if let details = model.details {
                        Label(details.online ? "Hôte accessible" : "Hôte hors ligne", systemImage: details.online ? "link" : "link.badge.plus")
                            .font(.callout).foregroundStyle(Brand.muted)
                    } else {
                        Text("Connexion à l’espace…").font(.callout).foregroundStyle(Brand.muted)
                    }
                }
                Spacer()
                if model.details?.manager == true {
                    Picker("Vue", selection: $management) {
                        Text("Espace membre").tag(false)
                        Text("Manager").tag(true)
                    }
                    .labelsHidden().pickerStyle(.segmented).frame(width: 246)
                    if !model.demo {
                        Button("Copier l’invitation", systemImage: "link") {
                            Task {
                                do {
                                    let link = try await model.invitation()
                                    NSPasteboard.general.clearContents()
                                    NSPasteboard.general.setString(link, forType: .string)
                                    inviteMessage = "Invitation copiée."
                                } catch { inviteMessage = error.localizedDescription }
                            }
                        }
                        .buttonStyle(.bordered)
                    }
                }
            }
            if let inviteMessage { notice(inviteMessage, icon: "link") }
            if let error = model.error { notice(error, icon: "exclamationmark.triangle") }
            if !model.demo, let details = model.details, details.online, details.gate != "ready" {
                notice("Vérifie l’état du contrôle avec le responsable de l’espace. Les changements qui ne reçoivent pas d’autorisation restent locaux.", icon: "exclamationmark.shield")
            }
            if management, let details = model.details, details.manager {
                ManagerView(details: details)
            } else {
                MemberWorkspaceView(model: model, space: space)
            }
        }
        .foregroundStyle(Brand.ink)
    }

    private func notice(_ message: String, icon: String) -> some View {
        Label(message, systemImage: icon)
            .font(.callout).foregroundStyle(Brand.muted).padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Brand.surface, in: RoundedRectangle(cornerRadius: 8))
            .textSelection(.enabled)
    }
}

private struct WorkspaceSetup: View {
    let mode: WorkspaceMode
    let submit: (String, URL, String) async throws -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var parent: URL?
    @State private var invitation = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 17) {
            Text(mode == .create ? "Créer un espace" : "Rejoindre un espace")
                .font(.title.weight(.medium)).accessibilityAddTraits(.isHeader)
            Text(mode == .create
                 ? "L’app crée un dossier vide et démarre un hôte SyncHack avec le contrôle INVARIANT."
                 : "Colle l’invitation complète reçue de ton équipe. Les fichiers autorisés arriveront dans un nouveau dossier.")
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 7) {
                if mode == .join {
                    Text("Invitation").font(.callout.weight(.medium))
                    SecureField("Invitation SyncHack complète", text: $invitation).accessibilityLabel("Invitation")
                }
                Text(mode == .create ? "Nom de l’espace" : "Nom du dossier sur ce Mac").font(.callout.weight(.medium))
                TextField("Ex. Design Ops", text: $name)
                    .accessibilityLabel(mode == .create ? "Nom de l’espace" : "Nom du dossier sur ce Mac")
            }
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Emplacement du dossier").font(.callout.weight(.medium))
                    Text(parent?.path(percentEncoded: false) ?? "Choisis un dossier local ou un volume déjà monté.")
                        .font(.caption).foregroundStyle(.secondary).lineLimit(2).truncationMode(.middle)
                }
                Spacer()
                Button("Choisir…") { chooseParent() }
            }
            if let error {
                Label(error, systemImage: "exclamationmark.circle")
                    .font(.callout).foregroundStyle(Brand.status(.block).foreground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Divider()
            HStack {
                if busy { ProgressView().controlSize(.small).accessibilityLabel("Connexion en cours") }
                Spacer()
                Button("Annuler") { dismiss() }.keyboardShortcut(.cancelAction).disabled(busy)
                Button(mode == .create ? "Créer l’espace" : "Rejoindre l’espace") {
                    guard let parent, !busy else { return }
                    busy = true
                    error = nil
                    Task {
                        defer { busy = false }
                        do {
                            try await submit(name, parent, invitation)
                            dismiss()
                        } catch { self.error = error.localizedDescription }
                    }
                }
                .buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction)
                .disabled(busy || parent == nil || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                          || (mode == .join && invitation.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
            }
        }
        .textFieldStyle(.roundedBorder).padding(25).frame(width: 500)
        .interactiveDismissDisabled(busy)
    }

    private func chooseParent() {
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
}

private struct MemberWorkspaceView: View {
    let model: WorkspaceModel
    let space: Workspace

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Fichiers partagés").font(.title2.weight(.medium)).accessibilityAddTraits(.isHeader)
                    Text(model.folder.isEmpty ? "Dossier de l’espace" : model.folder).font(.callout).foregroundStyle(Brand.muted)
                }
                Spacer()
                if !model.demo {
                    if !model.folder.isEmpty {
                        Button("Dossier parent", systemImage: "arrow.up") {
                            Task { await model.openFolder(model.folder.split(separator: "/").dropLast().joined(separator: "/")) }
                        }
                    }
                    Button("Actualiser", systemImage: "arrow.clockwise") { Task { await model.openFolder(model.folder) } }
                    Button("Finder", systemImage: "folder") {
                        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: space.root)])
                    }
                }
            }
            if model.files.isEmpty {
                ContentUnavailableView(
                    "Aucun fichier partagé",
                    systemImage: "folder",
                    description: Text("Les fichiers apparaissent ici après leur synchronisation. Tu peux aussi retrouver le dossier dans le Finder.")
                )
                .frame(maxWidth: .infinity, minHeight: 176)
                .background(Brand.surface, in: RoundedRectangle(cornerRadius: 12))
            } else {
                VStack(spacing: 0) {
                    ForEach(model.files) { file in
                        if model.demo { fileLabel(file) }
                        else {
                            Button {
                                if file.dir { Task { await model.openFolder(file.path) } }
                                else { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: space.root).appending(path: file.path)]) }
                            } label: { fileLabel(file) }
                            .buttonStyle(.plain)
                        }
                        if file.id != model.files.last?.id { Divider() }
                    }
                }
                .background(Brand.surface, in: RoundedRectangle(cornerRadius: 12))
                .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Brand.rule) }
            }
            if let details = model.details {
                Text("Équipe").font(.title2.weight(.medium)).accessibilityAddTraits(.isHeader)
                ForEach(details.members) { member in
                    HStack {
                        Text(member.name).fontWeight(.medium)
                        if member.you { Text("Toi").foregroundStyle(Brand.muted) }
                        Spacer()
                        Text(member.presence.title).font(.caption).foregroundStyle(Brand.muted)
                    }
                }
            }
        }
    }

    private func fileLabel(_ file: WorkspaceFile) -> some View {
        HStack(spacing: 10) {
            Image(systemName: file.dir ? "folder" : "doc").frame(width: 20)
            Text(file.name)
            Spacer()
            if !model.demo {
                Image(systemName: file.dir ? "chevron.right" : "arrow.up.right").font(.caption).foregroundStyle(Brand.muted)
            }
        }
        .padding(13).contentShape(Rectangle())
    }
}
