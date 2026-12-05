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
                Text(joining ? "Join a workspace" : "Create a secure workspace")
                    .font(.system(size: 26, weight: .medium)).tracking(-0.55)
                    .accessibilityAddTraits(.isHeader)
                Text(joining
                     ? "Paste the invitation your team sent you. INVARIANT checks the host and prepares your folder."
                     : "Choose a name and a location. INVARIANT creates the folder and starts the SyncHack host on this Mac.")
                    .foregroundStyle(Brand.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Picker("Access type", selection: $mode) {
                Text("Join").tag(WorkspaceMode.join)
                Text("Create").tag(WorkspaceMode.create)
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
                        Text("Team invitation").font(.callout.weight(.medium))
                        SecureField("Paste the full link", text: $invitation)
                            .accessibilityLabel("Team invitation")
                            .focused($entryFocused)
                        Text("Ask the owner who created the workspace for an invitation.")
                            .font(.caption).foregroundStyle(Brand.muted)
                    }
                }
                VStack(alignment: .leading, spacing: 6) {
                    let label = joining ? "Folder name on this Mac" : "Workspace name"
                    Text(label).font(.callout.weight(.medium))
                    let field = TextField("e.g. Design Ops", text: Binding(
                        get: { names[mode, default: ""] },
                        set: { names[mode] = $0 }
                    ))
                    .accessibilityLabel(label)
                    if joining { field } else { field.focused($entryFocused) }
                    if !name.isEmpty && !nameValid {
                        Text("Use up to 64 characters. Avoid slashes, colons and a leading dot.")
                            .font(.caption).foregroundStyle(Brand.status(.block).foreground)
                    }
                }

                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Folder location").font(.callout.weight(.medium))
                        Text(destinationLabel)
                            .font(.caption).foregroundStyle(Brand.muted)
                            .lineLimit(2).truncationMode(.middle)
                            .textSelection(.enabled)
                    }
                    Spacer()
                    Button(parent == nil ? "Choose…" : "Change…", action: selectParent)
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
                    Text(joining ? "Checking the host…" : "Preparing the workspace…")
                        .font(.callout).foregroundStyle(Brand.muted)
                        .accessibilityAddTraits(.updatesFrequently)
                }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).disabled(busy)
                Button(joining ? "Join workspace" : "Create workspace", action: connect)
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
        guard let parent else { return "Choose a local folder or a volume that is already mounted." }
        return nameValid ? parent.appending(path: name).path(percentEncoded: false) : parent.path(percentEncoded: false)
    }

    private func selectParent() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.directoryURL = parent ?? FileManager.default.homeDirectoryForCurrentUser
        panel.prompt = "Choose"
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
        if message.hasPrefix("The SyncHack engine") || message.hasPrefix("Node.js") || message.hasPrefix("The workspace was created") {
            return message
        }
        let source = message.lowercased()
        if source.contains("already exists") {
            return "A folder with this name already exists. Change the name or choose another location."
        }
        if source.contains("already synced") || source.contains("can't share") {
            return "Choose a location outside the workspaces that are already synced."
        }
        if source.contains("enoent") || source.contains("eacces") || source.contains("eperm") {
            return "The location is unavailable or protected. Choose a folder you can write to."
        }
        if source.contains("openssl") { return "The host certificate could not be created. Check that OpenSSL is available on this Mac." }
        if joining {
            if source.contains("expired") || source.contains("invite looks like") || source.contains("https invitation") {
                return "The invitation is incomplete or expired. Ask your team to copy it again."
            }
            if source.contains("does not advertise") {
                return "This host does not run the INVARIANT check. Ask for an invitation to a compatible workspace."
            }
            if source.contains("key does not match") || source.contains("certificate") {
                return "The host's identity could not be verified. Ask the owner for a fresh invitation."
            }
            return "Could not join the workspace. Check the network and ask the owner whether the app is open on the host Mac."
        }
        return "The workspace could not start. Check that the folder is accessible and try again."
    }
}
