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
                        .accessibilityHint(file.dir ? "Opens this folder" : "Shows this file in the Finder")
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
                    Button("Parent folder", systemImage: "arrow.up") {
                        browse(model.folder.split(separator: "/").dropLast().joined(separator: "/"))
                    }
                    .buttonStyle(.borderless)
                    Text(model.folder)
                        .foregroundStyle(Brand.muted)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .accessibilityLabel("Current folder, \(model.folder)")
                }
                .font(.callout)
            }
        }
    }

    private var fileTitle: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(model.demo ? "Demo files" : "Workspace files")
                .font(.title2.weight(.medium))
                .accessibilityAddTraits(.isHeader)
            if !model.demo {
                Text(model.details?.online ?? space.online
                     ? "Browse the files available here."
                     : "Host offline. You can still view the files that are available.")
                    .font(.callout)
                    .foregroundStyle(Brand.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder private var fileActions: some View {
        if !model.demo {
            HStack(spacing: 8) {
                Button("Open in Finder", systemImage: "arrow.up.right") {
                    openInFinder(model.folder, directory: true)
                }
                .buttonStyle(.borderedProminent)
                .disabled(locatingFile)
                Button("Refresh", systemImage: "arrow.clockwise") { browse(model.folder) }
                    .buttonStyle(.bordered)
                    .disabled(refreshing)
            }
        }
    }

    private var emptyFolder: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("No files to show")
                .font(.headline)
            Text("Drop your files in the Finder. Files sent by your team arrive here too.")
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
            Text("Workspace location").font(.caption.weight(.medium))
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
            Text("Network folders (NAS)")
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            Text("Enter the SMB address your team gave you to open the share in the Finder.")
                .font(.callout)
                .foregroundStyle(Brand.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var serverAction: some View {
        Button("Connect to a server", systemImage: "arrow.up.right") { showsServerConnection = true }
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
                finderError = "This location is no longer available. Refresh the files or check that the volume is mounted."
                return
            }
            if directory {
                if !NSWorkspace.shared.open(destination) {
                    finderError = "The Finder could not open this folder."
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
            Text("Connect to a file server")
                .font(.title2.weight(.medium))
                .accessibilityAddTraits(.isHeader)
            Text("Paste the SMB address your team gave you. The Finder uses the server's permissions and credentials.")
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 6) {
                Text("Server address").font(.callout.weight(.medium))
                TextField("smb://nas.team.local/Projects", text: $address)
                    .textFieldStyle(.roundedBorder)
                    .focused($addressFocused)
                    .accessibilityLabel("Server address")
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
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Continue in Finder", action: connect)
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
            error = "Enter only the SMB address, for example smb://nas.team.local/Projects."
            addressFocused = true
            return
        }
        if NSWorkspace.shared.open(url) { dismiss() }
        else { error = "The Finder could not open this address. Check the server name." }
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
