import SwiftUI
import UIKit

enum Theme: String, CaseIterable {
    case system = "Sistema", light = "Chiaro", dark = "Scuro"

    var title: String {
        switch self {
        case .system: return L("System")
        case .light: return L("Light")
        case .dark: return L("Dark")
        }
    }

    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

private struct ApprovalReference: Identifiable, Hashable {
    let fp: String
    let approval: Approval
    let macName: String

    var id: String { "\(fp):\(approval.id)" }
}

private struct AgentReference: Identifiable, Hashable {
    let fp: String
    let agent: Agent

    var id: String { "\(fp):\(agent.pane)" }
}

struct ContentView: View {
    @AppStorage("theme") private var theme = Theme.system
    @AppStorage("language") private var language = AppLanguage.english
    @Bindable var fleet: Fleet
    @Bindable var appLock: AppLock
    @Environment(\.scenePhase) private var scenePhase
    @State private var selectedTab = 0
    @State private var selectedMacID = ""
    @State private var showPairingSheet = false

    private var selectedMac: AppModel? {
        fleet.macs.first { $0.pairing.fp == selectedMacID } ?? fleet.macs.first
    }

    var body: some View {
        let _ = language // redraws when the language changes
        Group {
            if fleet.macs.isEmpty {
                NavigationStack {
                    PairingView(fleet: fleet)
                        .navigationTitle("AGAIZER")
                }
            } else {
                TabView(selection: $selectedTab) {
                    NavigationStack {
                        AgentListView(fleet: fleet, appLock: appLock, showAddPairing: $showPairingSheet)
                            .navigationTitle("AGAIZER")
                    }
                    .tabItem { Label(L("Agents"), systemImage: "terminal") }
                    .tag(0)
                    NavigationStack {
                        MacView(fleet: fleet, selectedMacID: $selectedMacID)
                    }
                    .tabItem { Label("Mac", systemImage: "desktopcomputer") }
                    .tag(1)
                    NavigationStack {
                        SettingsView(fleet: fleet, appLock: appLock, showAddPairing: $showPairingSheet)
                    }
                    .tabItem { Label(L("Settings"), systemImage: "gearshape") }
                    .tag(2)
                }
            }
        }
        .preferredColorScheme(theme.colorScheme)
        .sheet(isPresented: $showPairingSheet, onDismiss: {
            // Chiuso con un gesto: senza azzerare, lo stesso link non riaprirebbe il foglio.
            fleet.pendingPairing = nil
            fleet.pairingError = nil
        }) {
            NavigationStack {
                PairingView(fleet: fleet)
                    .navigationTitle("AGAIZER")
            }
        }
        .onAppear {
            appLock.attach()
            appLock.scenePhaseChanged(scenePhase)
            ensureSelectedMac()
            fleet.setForeground(scenePhase == .active)
            updateMacVisibility()
            showPendingPairingIfPossible()
        }
        .onChange(of: scenePhase) { _, phase in
            appLock.scenePhaseChanged(phase)
            fleet.setForeground(phase == .active)
            showPendingPairingIfPossible()
        }
        .onChange(of: appLock.isLocked) { _, _ in
            showPendingPairingIfPossible()
        }
        .onChange(of: selectedTab) { _, _ in
            updateMacVisibility()
        }
        .onChange(of: selectedMacID) { _, _ in
            updateMacVisibility()
        }
        .onChange(of: fleet.pendingPairing) { _, pairing in
            if pairing == nil {
                showPairingSheet = false
            } else {
                showPendingPairingIfPossible()
            }
        }
        .onChange(of: fleet.macs.isEmpty) { _, isEmpty in
            if isEmpty {
                selectedTab = 0
                selectedMacID = ""
            } else {
                ensureSelectedMac()
            }
            updateMacVisibility()
        }
        .onChange(of: fleet.macs.map { ObjectIdentifier($0) }) { _, _ in
            ensureSelectedMac()
            updateMacVisibility()
        }
        .opacity(appLock.isCovered ? 0 : 1)
        .accessibilityHidden(appLock.isCovered)
        .overlay {
            if appLock.isCovered {
                LockCoverView(appLock: appLock)
            }
        }
    }

    private func showPendingPairingIfPossible() {
        guard !appLock.isLocked,
              scenePhase == .active,
              fleet.pendingPairing != nil,
              !fleet.macs.isEmpty else { return }
        showPairingSheet = true
    }

    private func ensureSelectedMac() {
        selectedMacID = selectedMac?.pairing.fp ?? ""
    }

    private func updateMacVisibility() {
        let visibleID = selectedTab == 1 ? selectedMac?.pairing.fp : nil
        for mac in fleet.macs {
            mac.setMacTabVisible(visibleID == mac.pairing.fp)
        }
    }
}

struct PairingView: View {
    @Bindable var fleet: Fleet
    @AppStorage("language") private var language = AppLanguage.english
    @State private var link = ""

    var body: some View {
        let _ = language // redraws when the language changes
        if let pairing = fleet.pendingPairing {
            PairingConfirmationView(fleet: fleet, pairing: pairing)
        } else {
            VStack(spacing: 16) {
                Image(systemName: "link.circle")
                    .font(.system(size: 48))
                Text(L("Pair the phone with the Mac"))
                    .font(.title2)
                    .multilineTextAlignment(.center)
                TextField(L("Paste agaizer://pair?... here"), text: $link, axis: .vertical)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .textFieldStyle(.roundedBorder)
                HStack {
                    Button(L("Paste")) {
                        if let pasted = UIPasteboard.general.string {
                            link = pasted
                        }
                    }
                    Button(L("Continue")) {
                        fleet.beginPairing(link)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(link.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                if let error = fleet.pairingError {
                    Text(error)
                        .foregroundStyle(.red)
                        .multilineTextAlignment(.center)
                }
            }
            .padding()
        }
    }
}

struct PairingConfirmationView: View {
    @Bindable var fleet: Fleet
    let pairing: Pairing
    @AppStorage("language") private var language = AppLanguage.english

    var body: some View {
        let _ = language // redraws when the language changes
        VStack(spacing: 20) {
            Image(systemName: "lock.circle")
                .font(.system(size: 48))
            Text(L("Confirm pairing"))
                .font(.title2)
            Text(L("Connect to \(pairing.host):\(pairing.port)?"))
                .multilineTextAlignment(.center)
            Text(L("The token will be saved in this device's Keychain."))
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            if let error = fleet.pairingError {
                Text(error)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
            }
            Button(L("Cancel"), role: .cancel) {
                fleet.pendingPairing = nil
            }
            Button(L("Pair")) {
                fleet.confirmPairing(pairing)
            }
            .buttonStyle(.borderedProminent)
        }
        .padding()
    }
}

struct AgentListView: View {
    @Bindable var fleet: Fleet
    @Bindable var appLock: AppLock
    @AppStorage("language") private var language = AppLanguage.english
    @Binding var showAddPairing: Bool
    @State private var showNewAgent = false

    private var showMacName: Bool { fleet.macs.count > 1 }

    private var requests: [ApprovalReference] {
        fleet.macs.flatMap { mac in
            mac.state.approvals.map {
                ApprovalReference(fp: mac.pairing.fp, approval: $0, macName: mac.displayName)
            }
        }
    }

    var body: some View {
        let _ = language // redraws when the language changes
        List {
            if let error = fleet.pairingError {
                Section {
                    Text(error)
                        .foregroundStyle(.red)
                }
            }

            Section(L("Requests")) {
                if requests.isEmpty {
                    Text(L("No requests"))
                } else {
                    ForEach(requests, id: \.id) { reference in
                        NavigationLink(value: reference) {
                            ApprovalRow(
                                approval: reference.approval,
                                macName: showMacName ? reference.macName : nil
                            )
                        }
                    }
                }
            }

            ForEach(fleet.macs, id: \.pairing.fp) { mac in
                Section(fleet.macs.count > 1 ? L("Agents · \(mac.displayName)") : L("Agents")) {
                    if let error = mac.connectionError {
                        Text(L("Data may be out of date"))
                            .font(.headline)
                        ConnectionErrorView(message: error)
                    }
                    if let error = mac.actionError {
                        Text(error)
                            .foregroundStyle(.red)
                    }
                    if mac.state.agents.isEmpty {
                        Text(L("No agents"))
                    } else {
                        ForEach(
                            mac.state.agents.map { AgentReference(fp: mac.pairing.fp, agent: $0) },
                            id: \.id
                        ) { reference in
                            NavigationLink(value: reference) {
                                AgentRow(agent: reference.agent)
                            }
                        }
                    }
                }
            }
        }
        .toolbar {
            Menu {
                Button(L("New agent")) {
                    showNewAgent = true
                }
                Button(L("Add a Mac")) {
                    showAddPairing = true
                }
            } label: {
                Image(systemName: "plus")
                    .accessibilityLabel(L("Add"))
            }
        }
        .sheet(isPresented: $showNewAgent) {
            NewAgentView(fleet: fleet)
        }
        .onAppear {
            for mac in fleet.macs {
                mac.screenChanged()
            }
        }
        .navigationDestination(for: ApprovalReference.self) { reference in
            if let model = fleet.macs.first(where: { $0.pairing.fp == reference.fp }) {
                ApprovalDetailView(
                    model: model,
                    approval: reference.approval,
                    showMacName: showMacName,
                    appLock: appLock
                )
            } else {
                Text(L("Mac no longer present"))
            }
        }
        .navigationDestination(for: AgentReference.self) { reference in
            if let model = fleet.macs.first(where: { $0.pairing.fp == reference.fp }) {
                AgentDetailView(model: model, agent: reference.agent)
            } else {
                Text(L("Mac no longer present"))
            }
        }
    }
}

struct ApprovalRow: View {
    let approval: Approval
    let macName: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(approval.agent)
                    .font(.headline)
                Spacer()
                Text(approval.tool)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            if let macName {
                Text(macName)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Text(approval.detail)
                .lineLimit(2)
            Text(approval.cwd)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }
}

struct AgentRow: View {
    let agent: Agent
    @AppStorage("language") private var language = AppLanguage.english

    var body: some View {
        let _ = language // redraws when the language changes
        HStack(spacing: 10) {
            Circle()
                .fill(statusColor(agent.status))
                .frame(width: 10, height: 10)
            VStack(alignment: .leading, spacing: 2) {
                Text(agent.title.isEmpty ? agent.agent : agent.title)
                    .font(.headline)
                Text("\(agent.agent) · \(agent.session) · \(agent.cwd)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer()
            Text(statusText(agent.status))
                .font(.caption)
                .foregroundStyle(statusColor(agent.status))
                .multilineTextAlignment(.trailing)
        }
    }
}

struct ApprovalDetailView: View {
    let model: AppModel
    let approval: Approval
    let showMacName: Bool
    @Bindable var appLock: AppLock
    @AppStorage("language") private var language = AppLanguage.english
    @Environment(\.dismiss) private var dismiss

    private var isDecidedOrExpired: Bool {
        !model.state.approvals.contains { $0.id == approval.id }
    }

    var body: some View {
        let _ = language // redraws when the language changes
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let error = model.connectionError {
                    ConnectionErrorView(message: error)
                }
                if let error = model.actionError {
                    Text(error)
                        .foregroundStyle(.red)
                }
                Text(L("Request from \(approval.agent)"))
                    .font(.headline)
                Text(L("Tool: \(approval.tool)"))
                if showMacName {
                    Text(L("Mac: \(model.displayName)"))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                Text(L("Command"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Text(approval.detail)
                    .font(.system(.body, design: .monospaced))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
                Text(L("Folder"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Text(approval.cwd)
                    .textSelection(.enabled)
                if isDecidedOrExpired {
                    Text(L("Already decided or expired"))
                        .font(.headline)
                        .foregroundStyle(.orange)
                }
                HStack(spacing: 12) {
                    Button(L("Approve")) {
                        Task { @MainActor in
                            let recentlyAuthenticated = appLock.lastSuccessfulAuthentication.map {
                                Date().timeIntervalSince($0) < 60
                            } ?? false
                            if appLock.requireFaceID && !appLock.passcodeNotSet && !recentlyAuthenticated {
                                guard await appLock.authenticate(reason: L("Approve the request")) else { return }
                            }
                            guard await model.approvalIsAvailable(id: approval.id) else { return }
                            if await model.decide(id: approval.id, allow: true) {
                                dismiss()
                            }
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(model.isSending || appLock.isAuthenticating || model.connectionError != nil || isDecidedOrExpired)
                    Button(L("Deny"), role: .destructive) {
                        Task { @MainActor in
                            if await model.decide(id: approval.id, allow: false) {
                                dismiss()
                            }
                        }
                    }
                    .disabled(model.isSending || appLock.isAuthenticating || model.connectionError != nil || isDecidedOrExpired)
                }
            }
            .padding()
        }
        .navigationTitle(L("Request"))
        .onAppear {
            model.screenChanged()
        }
        .onDisappear {
            model.screenChanged()
        }
    }
}

struct AgentDetailView: View {
    @Bindable var model: AppModel
    let agent: Agent
    @AppStorage("language") private var language = AppLanguage.english
    @State private var inputText = ""

    var body: some View {
        let _ = language // redraws when the language changes
        VStack(spacing: 12) {
            if let error = model.connectionError {
                ConnectionErrorView(message: error)
            }
            if let error = model.actionError {
                Text(error)
                    .foregroundStyle(.red)
            }
            ScrollView([.horizontal, .vertical]) {
                Text(model.screenText.isEmpty ? L("Screen empty or loading…") : model.screenText)
                    .font(.system(size: 11, design: .monospaced))
                    .fixedSize()
                    .textSelection(.enabled)
                    .padding(8)
            }
            .defaultScrollAnchor(.bottomLeading)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 8))
            TextField(L("Command to send"), text: $inputText, axis: .vertical)
                .textFieldStyle(.roundedBorder)
                .disabled(model.isSending)
                .onSubmit {
                    sendText()
                }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    keyButton("Esc", key: "Escape")
                    keyButton(L("Up"), key: "Up")
                    keyButton(L("Down"), key: "Down")
                    keyButton("Tab", key: "Tab")
                    Button(L("Enter")) {
                        sendText()
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(model.isSending)
                    keyButton("Ctrl-C", key: "C-c")
                }
            }
        }
        .padding()
        .navigationTitle(agent.title.isEmpty ? agent.agent : agent.title)
        // Con il titolo grande, lo scorrimento ancorato in basso manda l'impaginazione in ciclo infinito.
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            model.selectAgent(agent)
        }
        .onDisappear {
            model.deselectAgent(agent)
        }
    }

    private func sendText() {
        guard !model.isSending else { return }
        Task { @MainActor in
            if await model.sendText(pane: agent.pane, text: inputText) {
                inputText = ""
            }
        }
    }

    private func sendKey(_ key: String) {
        guard !model.isSending else { return }
        Task { @MainActor in
            _ = await model.sendKey(pane: agent.pane, key: key)
        }
    }

    private func keyButton(_ title: String, key: String) -> some View {
        Button(title) {
            sendKey(key)
        }
        .disabled(model.isSending)
    }
}

struct ConnectionErrorView: View {
    let message: String
    @AppStorage("language") private var language = AppLanguage.english

    var body: some View {
        let _ = language // redraws when the language changes
        VStack(alignment: .leading, spacing: 8) {
            Label(L("Connection error"), systemImage: "exclamationmark.triangle")
                .foregroundStyle(.red)
                .font(.headline)
            Text(message)
            Text(L("If you can't connect, check the VPN and that the Mac is on and reachable."))
                .foregroundStyle(.secondary)
        }
        .font(.footnote)
        .padding()
        .background(.yellow.opacity(0.15), in: RoundedRectangle(cornerRadius: 8))
    }
}

private func statusText(_ status: String) -> String {
    switch status {
    case "waiting": return L("Waiting for approval")
    case "working": return L("Working")
    case "idle": return L("Idle")
    default: return L("Unknown")
    }
}

private func statusColor(_ status: String) -> Color {
    switch status {
    case "waiting": return .orange
    case "working": return .blue
    case "idle": return .green
    default: return .gray
    }
}
