import AppKit
import SwiftUI

struct WorkspaceView: View {
    private enum Section: String, CaseIterable {
        case access = "Files and access"
        case activity = "Workspace activity"
        case review = "Changes"
    }

    @Environment(\.openWindow) private var openWindow
    @State private var model = WorkspaceModel()
    @State private var setup: WorkspaceMode?
    @State private var section = Section.access
    @State private var inviteMessage: String?
    @State private var copyingInvite = false

    var body: some View {
        ScrollView {
            Group {
                if let space = model.selected {
                    workspace(space)
                } else {
                    welcome
                }
            }
            .padding(.horizontal, 34)
            .padding(.top, 25)
            .padding(.bottom, 34)
            .frame(maxWidth: 1340, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .foregroundStyle(Brand.ink)
        .background(Brand.canvas)
        .safeAreaInset(edge: .top, spacing: 0) { topBar }
        .sheet(item: $setup) { mode in
            WorkspaceSetup(mode: mode) { mode, name, parent, invitation in
                try await model.connect(mode: mode, name: name, parent: parent, invitation: invitation)
                section = .access
                inviteMessage = nil
            }
        }
        .task {
            while !Task.isCancelled {
                if !model.demo {
                    await model.refresh()
                    await model.refreshFiles()
                }
                do { try await Task.sleep(for: .seconds(2)) } catch { break }
            }
        }
    }

    private var topBar: some View {
        VStack(spacing: 0) {
            HStack(spacing: 14) {
                if model.selected != nil {
                    Button("My workspaces", systemImage: "chevron.left") {
                        model.showSpaces()
                        section = .access
                        inviteMessage = nil
                    }
                    .buttonStyle(.borderless)
                } else {
                    wordmark
                }

                Spacer()

                if model.demo {
                    Text("Demo · sample data")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(Brand.muted)
                } else if model.selected == nil, Connection.load() != nil {
                    Button("Log of a configured host") { openWindow(id: "activity") }
                        .buttonStyle(.borderless)
                } else if model.details?.manager == true {
                    Button("Copy invitation", systemImage: "link", action: copyInvitation)
                        .buttonStyle(.bordered)
                        .disabled(copyingInvite || model.details?.online != true)
                }
            }
            .padding(.horizontal, 34)
            .frame(height: 51)
            Rectangle().fill(Brand.rule).frame(height: 1)
        }
        .background(Brand.surface)
    }

    private var wordmark: some View {
        Group {
            if let logo = Brand.wordmark {
                Image(nsImage: logo).renderingMode(.template).resizable().scaledToFit()
                    .frame(width: 142, height: 47).frame(height: 26).clipped()
                    .accessibilityLabel("INVARIANT")
            } else {
                Text("INVARIANT").font(.headline)
            }
        }
    }

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 26) {
            VStack(alignment: .leading, spacing: 13) {
                Text("Your workspaces")
                    .font(.system(size: 38, weight: .medium)).tracking(-1.1)
                    .accessibilityAddTraits(.isHeader)
                Text("Create a secure workspace for your team, or join theirs with an invitation.")
                    .font(.body)
                    .foregroundStyle(Brand.paper.opacity(0.9))
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 350, alignment: .leading)
                HStack(spacing: 12) {
                    Button("Join a workspace") { setup = .join }
                        .buttonStyle(.borderedProminent)
                        .tint(Brand.paper)
                        .foregroundStyle(Brand.hero)
                    Button("Create a workspace") { setup = .create }
                        .buttonStyle(.bordered)
                        .tint(Brand.paper)
                }
                .controlSize(.large)
                .padding(.top, 5)
            }
            .foregroundStyle(Brand.paper)
            .padding(32)
            .frame(maxWidth: .infinity, minHeight: 224, alignment: .leading)
            .background {
                GeometryReader { proxy in
                    ZStack {
                        Brand.hero
                        if let cover = Brand.cover {
                            Image(nsImage: cover).resizable().scaledToFill()
                                .frame(width: proxy.size.width, height: proxy.size.height)
                                .clipped().accessibilityHidden(true)
                        }
                        LinearGradient(
                            stops: [.init(color: Brand.hero, location: 0.12),
                                    .init(color: Brand.hero.opacity(0.96), location: 0.43),
                                    .init(color: Brand.hero.opacity(0.1), location: 1)],
                            startPoint: .leading, endPoint: .trailing
                        )
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 16))

            if let error = model.error { notice(error, icon: "exclamationmark.triangle") }

            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("On this Mac").font(.title2.weight(.medium)).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Explore activity", systemImage: "arrow.up.right") {
                        model.openDemo()
                        section = .activity
                    }
                    .buttonStyle(.borderless)
                    .help("Opens the owner demo with sample data")
                }
                if model.spaces.isEmpty {
                    Text("Workspaces you create or join appear here.")
                        .font(.callout).foregroundStyle(Brand.muted)
                        .frame(maxWidth: .infinity, minHeight: 70, alignment: .leading)
                        .padding(.horizontal, 18)
                        .background(Brand.surface, in: RoundedRectangle(cornerRadius: 12))
                        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Brand.rule) }
                } else {
                    VStack(spacing: 0) {
                        ForEach(model.spaces) { space in
                            Button {
                                section = .access
                                inviteMessage = nil
                                Task { await model.open(space) }
                            } label: {
                                HStack(spacing: 11) {
                                    Image(systemName: "folder").frame(width: 20).accessibilityHidden(true)
                                    Text(space.name).fontWeight(.medium)
                                    Spacer()
                                    Label(space.online ? "Online" : "Offline",
                                          systemImage: space.online ? "circle.fill" : "circle")
                                        .font(.caption).foregroundStyle(Brand.muted)
                                    Image(systemName: "chevron.right").font(.caption).accessibilityHidden(true)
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
    }

    private func workspace(_ space: Workspace) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 7) {
                Text(space.name)
                    .font(.system(size: 32, weight: .medium)).tracking(-0.85)
                    .lineLimit(1).accessibilityAddTraits(.isHeader)
                if let details = model.details {
                    HStack(spacing: 15) {
                        Label(details.online ? "Host reachable" : "Host offline",
                              systemImage: details.online ? "checkmark.circle" : "circle")
                        Text(details.manager ? "Workspace owner" : "Workspace member")
                    }
                    .font(.callout).foregroundStyle(Brand.muted)
                } else {
                    Label("Checking the connection…", systemImage: "ellipsis")
                        .font(.callout).foregroundStyle(Brand.muted)
                }
            }

            HStack(spacing: 4) {
                navigation(.access)
                if model.details?.manager == true {
                    navigation(.activity)
                }
                if !model.demo {
                    navigation(.review)
                }
                Spacer()
            }
            .overlay(alignment: .bottom) {
                Rectangle().fill(Brand.rule).frame(height: 1).allowsHitTesting(false)
            }
            if let inviteMessage { notice(inviteMessage, icon: "link") }
            if let error = model.error { notice(error, icon: "exclamationmark.triangle") }
            if let details = model.details, details.online, details.gate != "ready", !model.demo {
                notice("The sync check is unavailable or writes are stopped. The team keeps the last published version.", icon: "exclamationmark.shield")
            }

            Group {
                switch section {
                case .activity:
                    if let details = model.details, details.manager {
                        ManagerView(details: details, isDemo: model.demo, snapshotDate: model.lastLiveSnapshot)
                    } else {
                        AccessView(model: model, space: space)
                    }
                case .review:
                    WorkspaceReviewView(model: model, space: space)
                case .access:
                    AccessView(model: model, space: space)
                }
            }
            .padding(.top, 4)
        }
        .onChange(of: model.details?.manager) { _, isManager in
            if isManager == false && section == .activity { section = .access }
        }
    }

    private func navigation(_ item: Section) -> some View {
        let active = section == item
        return Button {
            section = item
        } label: {
            Text(item.rawValue)
                .font(.system(size: 13, weight: active ? .semibold : .medium))
                .foregroundStyle(active ? Brand.accent : Brand.muted)
                .padding(.horizontal, 14)
                .padding(.vertical, 11)
                .contentShape(Rectangle())
                .background(active ? Brand.accent.opacity(0.08) : .clear,
                            in: UnevenRoundedRectangle(topLeadingRadius: 6, topTrailingRadius: 6))
                .overlay(alignment: .bottom) {
                    if active { Rectangle().fill(Brand.accent).frame(height: 2) }
                }
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(active ? .isSelected : [])
    }

    private func copyInvitation() {
        guard let id = model.selected?.id, !copyingInvite else { return }
        copyingInvite = true
        inviteMessage = nil
        Task {
            defer { copyingInvite = false }
            do {
                let link = try await model.invitation()
                guard model.selected?.id == id else { return }
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(link, forType: .string)
                inviteMessage = "Invitation copied. Send it only to people who need access to this workspace's files."
            } catch {
                guard model.selected?.id == id else { return }
                inviteMessage = "The invitation is unavailable. Check the connection to the host and try again."
            }
        }
    }

    private func notice(_ message: String, icon: String) -> some View {
        Label(message, systemImage: icon)
            .font(.callout).foregroundStyle(Brand.ink).padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Brand.surface, in: RoundedRectangle(cornerRadius: 8))
            .textSelection(.enabled)
    }
}
