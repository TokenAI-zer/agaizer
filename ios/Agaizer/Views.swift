import SwiftUI
import UIKit

enum Theme: String, CaseIterable {
    case system = "Sistema", light = "Chiaro", dark = "Scuro"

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
                    .tabItem { Label("Agenti", systemImage: "terminal") }
                    .tag(0)
                    NavigationStack {
                        MacView(fleet: fleet, selectedMacID: $selectedMacID)
                    }
                    .tabItem { Label("Mac", systemImage: "desktopcomputer") }
                    .tag(1)
                    NavigationStack {
                        SettingsView(fleet: fleet, appLock: appLock, showAddPairing: $showPairingSheet)
                    }
                    .tabItem { Label("Impostazioni", systemImage: "gearshape") }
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
    @State private var link = ""

    var body: some View {
        if let pairing = fleet.pendingPairing {
            PairingConfirmationView(fleet: fleet, pairing: pairing)
        } else {
            VStack(spacing: 16) {
                Image(systemName: "link.circle")
                    .font(.system(size: 48))
                Text("Abbina il telefono al Mac")
                    .font(.title2)
                    .multilineTextAlignment(.center)
                TextField("Incolla qui agaizer://pair?...", text: $link, axis: .vertical)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .textFieldStyle(.roundedBorder)
                HStack {
                    Button("Incolla") {
                        if let pasted = UIPasteboard.general.string {
                            link = pasted
                        }
                    }
                    Button("Continua") {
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

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "lock.circle")
                .font(.system(size: 48))
            Text("Conferma abbinamento")
                .font(.title2)
            Text("Connettersi a \(pairing.host):\(pairing.port)?")
                .multilineTextAlignment(.center)
            Text("Il token sarà salvato nel Portachiavi di questo dispositivo.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            if let error = fleet.pairingError {
                Text(error)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
            }
            Button("Annulla", role: .cancel) {
                fleet.pendingPairing = nil
            }
            Button("Abbina") {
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
        List {
            if let error = fleet.pairingError {
                Section {
                    Text(error)
                        .foregroundStyle(.red)
                }
            }

            Section("Richieste") {
                if requests.isEmpty {
                    Text("Nessuna richiesta")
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
                Section(fleet.macs.count > 1 ? "Agenti · \(mac.displayName)" : "Agenti") {
                    if let error = mac.connectionError {
                        Text("Dati non aggiornati")
                            .font(.headline)
                        ConnectionErrorView(message: error)
                    }
                    if let error = mac.actionError {
                        Text(error)
                            .foregroundStyle(.red)
                    }
                    if mac.state.agents.isEmpty {
                        Text("Nessun agente")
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
                Button("Nuovo agente") {
                    showNewAgent = true
                }
                Button("Aggiungi un Mac") {
                    showAddPairing = true
                }
            } label: {
                Image(systemName: "plus")
                    .accessibilityLabel("Aggiungi")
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
                Text("Mac non più presente")
            }
        }
        .navigationDestination(for: AgentReference.self) { reference in
            if let model = fleet.macs.first(where: { $0.pairing.fp == reference.fp }) {
                AgentDetailView(model: model, agent: reference.agent)
            } else {
                Text("Mac non più presente")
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

    var body: some View {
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
    @Environment(\.dismiss) private var dismiss

    private var isDecidedOrExpired: Bool {
        !model.state.approvals.contains { $0.id == approval.id }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let error = model.connectionError {
                    ConnectionErrorView(message: error)
                }
                if let error = model.actionError {
                    Text(error)
                        .foregroundStyle(.red)
                }
                Text("Richiesta di \(approval.agent)")
                    .font(.headline)
                Text("Strumento: \(approval.tool)")
                if showMacName {
                    Text("Mac: \(model.displayName)")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                Text("Comando")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Text(approval.detail)
                    .font(.system(.body, design: .monospaced))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
                Text("Cartella")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Text(approval.cwd)
                    .textSelection(.enabled)
                if isDecidedOrExpired {
                    Text("Già decisa o scaduta")
                        .font(.headline)
                        .foregroundStyle(.orange)
                }
                HStack(spacing: 12) {
                    Button("Approva") {
                        Task { @MainActor in
                            let recentlyAuthenticated = appLock.lastSuccessfulAuthentication.map {
                                Date().timeIntervalSince($0) < 60
                            } ?? false
                            if appLock.requireFaceID && !appLock.passcodeNotSet && !recentlyAuthenticated {
                                guard await appLock.authenticate(reason: "Approva la richiesta") else { return }
                            }
                            guard await model.approvalIsAvailable(id: approval.id) else { return }
                            if await model.decide(id: approval.id, allow: true) {
                                dismiss()
                            }
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(model.isSending || appLock.isAuthenticating || model.connectionError != nil || isDecidedOrExpired)
                    Button("Nega", role: .destructive) {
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
        .navigationTitle("Richiesta")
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
    @State private var inputText = ""

    var body: some View {
        VStack(spacing: 12) {
            if let error = model.connectionError {
                ConnectionErrorView(message: error)
            }
            if let error = model.actionError {
                Text(error)
                    .foregroundStyle(.red)
            }
            ScrollView([.horizontal, .vertical]) {
                Text(model.screenText.isEmpty ? "Schermo vuoto o in caricamento…" : model.screenText)
                    .font(.system(size: 11, design: .monospaced))
                    .fixedSize()
                    .textSelection(.enabled)
                    .padding(8)
            }
            .defaultScrollAnchor(.bottomLeading)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 8))
            TextField("Comando da inviare", text: $inputText, axis: .vertical)
                .textFieldStyle(.roundedBorder)
                .disabled(model.isSending)
                .onSubmit {
                    sendText()
                }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    keyButton("Esc", key: "Escape")
                    keyButton("Su", key: "Up")
                    keyButton("Giù", key: "Down")
                    keyButton("Tab", key: "Tab")
                    Button("Invio") {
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

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Errore di connessione", systemImage: "exclamationmark.triangle")
                .foregroundStyle(.red)
                .font(.headline)
            Text(message)
            Text("Se non riesci a connetterti, controlla la VPN e che il Mac sia acceso e raggiungibile.")
                .foregroundStyle(.secondary)
        }
        .font(.footnote)
        .padding()
        .background(.yellow.opacity(0.15), in: RoundedRectangle(cornerRadius: 8))
    }
}

private func statusText(_ status: String) -> String {
    switch status {
    case "waiting": return "In attesa di approvazione"
    case "working": return "Lavoro in corso"
    case "idle": return "Inattivo"
    default: return "Sconosciuto"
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
