import AppKit
import Darwin
import SwiftUI

struct AccessView: View {
    let model: WorkspaceModel
    let space: Workspace

    @State private var showsServerConnection = false
    @State private var finderError: String?
    @State private var locatingFile = false
    @State private var refreshing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            sharedFiles
            if !model.demo { networkStorage }
        }
        .foregroundStyle(Brand.ink)
        .sheet(isPresented: $showsServerConnection) { ServerConnectionSheet() }
        .onChange(of: space.id) {
            finderError = nil
            showsServerConnection = false
        }
    }

    private var sharedFiles: some View {
        VStack(alignment: .leading, spacing: 0) {
            fileHeader.padding(18)
            Divider()
            if model.files.isEmpty {
                emptyFolder.padding(18)
            } else {
                ForEach(model.files) { file in
                    if model.demo {
                        fileRow(file)
                    } else {
                        Button {
                            if file.dir { browse(file.path) }
                            else { openInFinder(file.path) }
                        } label: {
                            fileRow(file)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint(file.dir ? "Ouvre ce dossier" : "Affiche ce fichier dans le Finder")
                    }
                    if file.id != model.files.last?.id { Divider().padding(.leading, 50) }
                }
            }
            if !model.demo {
                Divider()
                fileLocation.padding(18)
            }
        }
        .background(Brand.surface, in: RoundedRectangle(cornerRadius: 16))
        .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(Brand.rule).allowsHitTesting(false) }
    }

    private var fileHeader: some View {
        VStack(alignment: .leading, spacing: 13) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 16) {
                    fileTitle.fixedSize(horizontal: true, vertical: false)
                    Spacer(minLength: 0)
                    fileActions.fixedSize()
                }
                VStack(alignment: .leading, spacing: 12) {
                    fileTitle
                    fileActions
                }
            }
            if !model.folder.isEmpty {
                HStack(spacing: 8) {
                    Button("Dossier parent", systemImage: "arrow.up") {
                        browse(model.folder.split(separator: "/").dropLast().joined(separator: "/"))
                    }
                    .buttonStyle(.borderless)
                    Text(model.folder)
                        .foregroundStyle(Brand.muted)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .accessibilityLabel("Dossier actuel, \(model.folder)")
                }
                .font(.callout)
            }
        }
    }

    private var fileTitle: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(model.demo ? "Fichiers de démonstration" : "Fichiers de l’espace")
                .font(.title2.weight(.medium))
                .accessibilityAddTraits(.isHeader)
            if !model.demo {
                Text(model.details?.online ?? space.online
                     ? "Parcours les fichiers disponibles ici."
                     : "Hôte hors ligne. Tu peux consulter les fichiers encore disponibles.")
                    .font(.callout)
                    .foregroundStyle(Brand.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder private var fileActions: some View {
        if !model.demo {
            HStack(spacing: 8) {
                Button("Ouvrir dans le Finder", systemImage: "arrow.up.right") {
                    openInFinder(model.folder, directory: true)
                }
                .buttonStyle(.borderedProminent)
                .disabled(locatingFile)
                Button("Actualiser", systemImage: "arrow.clockwise") { browse(model.folder) }
                    .buttonStyle(.bordered)
                    .disabled(refreshing)
            }
        }
    }

    private var emptyFolder: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("Aucun fichier à afficher")
                .font(.headline)
            Text("Dépose tes fichiers dans le Finder. Les fichiers envoyés par l’équipe arrivent aussi ici.")
                .font(.callout)
                .foregroundStyle(Brand.muted)
        }
        .frame(maxWidth: .infinity, minHeight: 76, alignment: .leading)
    }

    private func fileRow(_ file: WorkspaceFile) -> some View {
        HStack(spacing: 12) {
            Image(systemName: file.dir ? "folder" : "doc")
                .foregroundStyle(Brand.accent)
                .frame(width: 20)
                .accessibilityHidden(true)
            Text(file.name)
                .lineLimit(1)
                .truncationMode(.middle)
            Spacer()
            if !model.demo {
                Image(systemName: file.dir ? "chevron.right" : "arrow.up.right")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(Brand.muted)
                    .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    private var fileLocation: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("Emplacement de cet espace").font(.caption.weight(.medium))
            Text(space.root)
                .foregroundStyle(Brand.muted)
                .font(.caption.monospaced())
                .lineLimit(2)
                .truncationMode(.middle)
                .textSelection(.enabled)
            if let finderError {
                Label(finderError, systemImage: "exclamationmark.circle")
                    .font(.callout)
                    .foregroundStyle(Brand.status(.block).foreground)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var networkStorage: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .center, spacing: 18) {
                serverDescription
                Spacer(minLength: 12)
                serverAction.fixedSize()
            }
            VStack(alignment: .leading, spacing: 11) {
                serverDescription
                serverAction
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Brand.surface, in: RoundedRectangle(cornerRadius: 16))
        .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(Brand.rule).allowsHitTesting(false) }
    }

    private var serverDescription: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("Dossiers réseau (NAS)")
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            Text("Saisis l’adresse SMB fournie par ton équipe pour ouvrir le partage dans le Finder.")
                .font(.callout)
                .foregroundStyle(Brand.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var serverAction: some View {
        Button("Connecter un serveur", systemImage: "arrow.up.right") { showsServerConnection = true }
            .buttonStyle(.bordered)
    }

    private func browse(_ path: String) {
        guard !refreshing else { return }
        finderError = nil
        refreshing = true
        Task {
            defer { refreshing = false }
            await model.openFolder(path)
        }
    }

    private func openInFinder(_ relative: String, directory: Bool = false) {
        guard !locatingFile else { return }
        finderError = nil
        locatingFile = true
        let root = space.root
        let workspaceID = space.id
        Task {
            defer { locatingFile = false }
            let destination = await Task.detached {
                AccessDestination.local(root: root, relative: relative, directory: directory)
            }.value
            guard model.selected?.id == workspaceID else { return }
            guard let destination else {
                finderError = "Cet emplacement n’est plus disponible. Actualise les fichiers ou vérifie que le volume est monté."
                return
            }
            if directory {
                if !NSWorkspace.shared.open(destination) {
                    finderError = "Le Finder n’a pas pu ouvrir ce dossier."
                }
            } else {
                NSWorkspace.shared.activateFileViewerSelecting([destination])
            }
        }
    }
}

private struct ServerConnectionSheet: View {
    @Environment(\.dismiss) private var dismiss
    @FocusState private var addressFocused: Bool
    @State private var address = ""
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 13) {
            Text("Connecter un serveur de fichiers")
                .font(.title2.weight(.medium))
                .accessibilityAddTraits(.isHeader)
            Text("Colle l’adresse SMB fournie par ton équipe. Le Finder utilise les droits et identifiants du serveur.")
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 6) {
                Text("Adresse du serveur").font(.callout.weight(.medium))
                TextField("smb://nas.equipe.local/Projets", text: $address)
                    .textFieldStyle(.roundedBorder)
                    .focused($addressFocused)
                    .accessibilityLabel("Adresse du serveur")
                    .onChange(of: address) { error = nil }
            }
            if let error {
                Label(error, systemImage: "exclamationmark.circle")
                    .font(.callout)
                    .foregroundStyle(Brand.status(.block).foreground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Divider()
            HStack {
                Spacer()
                Button("Annuler") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Continuer dans le Finder", action: connect)
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
                    .disabled(address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(24)
        .frame(width: 470)
        .onAppear { addressFocused = true }
    }

    private func connect() {
        guard let url = AccessDestination.smb(address) else {
            error = "Saisis uniquement l’adresse SMB, par exemple smb://nas.equipe.local/Projets."
            addressFocused = true
            return
        }
        if NSWorkspace.shared.open(url) { dismiss() }
        else { error = "Le Finder n’a pas pu ouvrir cette adresse. Vérifie le nom du serveur." }
    }
}

private enum AccessDestination {
    nonisolated static func local(root: String, relative: String, directory: Bool) -> URL? {
        guard root.hasPrefix("/"), root != "/" else { return nil }
        let components = relative.isEmpty ? [] : relative.split(separator: "/", omittingEmptySubsequences: false)
        guard components.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }),
              relative.rangeOfCharacter(from: .controlCharacters) == nil else { return nil }

        // Compare POSIX paths as the engine does, including macOS aliases such as /private/tmp.
        guard canonicalPath(root) == root else { return nil }
        let base = URL(fileURLWithPath: root, isDirectory: true)
        let destination = components.reduce(base) { $0.appendingPathComponent(String($1)) }
        guard canonicalPath(destination.path) == destination.path else { return nil }

        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: destination.path, isDirectory: &isDirectory),
              isDirectory.boolValue == directory else { return nil }
        return destination
    }

    nonisolated private static func canonicalPath(_ path: String) -> String? {
        guard let resolved = realpath(path, nil) else { return nil }
        defer { free(resolved) }
        return String(cString: resolved)
    }

    nonisolated static func smb(_ address: String) -> URL? {
        let trimmed = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.rangeOfCharacter(from: .controlCharacters) == nil,
              !trimmed.contains("\\"),
              var components = URLComponents(string: trimmed), components.scheme?.lowercased() == "smb",
              let host = components.host, !host.isEmpty,
              host.rangeOfCharacter(from: .whitespacesAndNewlines.union(.controlCharacters)) == nil,
              !host.contains(where: { "/@\\%".contains($0) }),
              components.user == nil, components.password == nil, components.query == nil, components.fragment == nil,
              components.port.map({ 1...65535 ~= $0 }) ?? true else { return nil }

        let segments = components.percentEncodedPath.split(separator: "/")
        guard segments.allSatisfy({ segment in
            guard let decoded = segment.removingPercentEncoding else { return false }
            return decoded != "." && decoded != ".." && !decoded.contains("/") && !decoded.contains("\\")
                && decoded.rangeOfCharacter(from: .controlCharacters) == nil
        }) else { return nil }
        components.scheme = "smb"
        return components.url
    }
}
