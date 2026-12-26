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

struct ContentView: View {
    @AppStorage("theme") private var theme = Theme.system
    @Bindable var model: AppModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var selectedTab = 0

    var body: some View {
        Group {
            if model.pairing == nil {
                NavigationStack {
                    PairingView(model: model)
                        .navigationTitle("AGAIZER")
                }
            } else {
                TabView(selection: $selectedTab) {
                    NavigationStack {
                        AgentListView(model: model)
                            .navigationTitle("AGAIZER")
                    }
                    .tabItem { Label("Agenti", systemImage: "terminal") }
                    .tag(0)
                    NavigationStack {
                        MacView(model: model)
                    }
                    .tabItem { Label("Mac", systemImage: "desktopcomputer") }
                    .tag(1)
                }
                .onChange(of: selectedTab) { _, newValue in
                    model.setMacTabVisible(newValue == 1)
                }
            }
        }
        .preferredColorScheme(theme.colorScheme)
        .sheet(item: $model.pendingPairing) { pairing in
            PairingConfirmationView(model: model, pairing: pairing)
        }
        .onAppear {
            model.setForeground(scenePhase == .active)
            model.setMacTabVisible(model.pairing != nil && selectedTab == 1)
        }
        .onChange(of: scenePhase) { _, phase in
            model.setForeground(phase == .active)
        }
        .onChange(of: model.pairing == nil) { _, isNil in
            if isNil {
                selectedTab = 0
                model.setMacTabVisible(false)
            }
        }
    }
}

struct PairingView: View {
    let model: AppModel
    @State private var link = ""

    var body: some View {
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
                    model.beginPairing(link)
                }
                .buttonStyle(.borderedProminent)
                .disabled(link.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            if let error = model.pairingError {
                Text(error)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
            }
            if let error = model.actionError {
                Text(error)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
            }
        }
        .padding()
    }
}

struct PairingConfirmationView: View {
    @Bindable var model: AppModel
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
            Button("Annulla", role: .cancel) {
                model.pendingPairing = nil
            }
            Button("Abbina") {
                model.confirmPairing(pairing)
            }
            .buttonStyle(.borderedProminent)
        }
        .padding()
    }
}

struct AgentListView: View {
    @AppStorage("theme") private var theme = Theme.system
    let model: AppModel
    @State private var showForgetConfirmation = false

    var body: some View {
        List {
            if let error = model.actionError {
                Section {
                    Text(error)
                        .foregroundStyle(.red)
                }
            }

            if let error = model.connectionError {
                Section {
                    Text("Dati non aggiornati")
                        .font(.headline)
                    ConnectionErrorView(message: error)
                }
            }

            Section("Richieste") {
                if model.state.approvals.isEmpty {
                    Text("Nessuna richiesta")
                } else {
                    ForEach(model.state.approvals) { approval in
                        NavigationLink(value: approval) {
                            ApprovalRow(approval: approval)
                        }
                    }
                }
            }

            Section("Agenti") {
                if model.state.agents.isEmpty {
                    Text("Nessun agente")
                } else {
                    ForEach(model.state.agents) { agent in
                        NavigationLink(value: agent) {
                            AgentRow(agent: agent)
                        }
                    }
                }
            }

            Section {
                Button("Dimentica abbinamento", role: .destructive) {
                    showForgetConfirmation = true
                }
            }
        }
        .toolbar {
            Menu("Tema", systemImage: "circle.lefthalf.filled") {
                Picker("Tema", selection: $theme) {
                    ForEach(Theme.allCases, id: \.self) { Text($0.rawValue) }
                }
            }
        }
        .alert("Dimenticare l'abbinamento?", isPresented: $showForgetConfirmation) {
            Button("Annulla", role: .cancel) {}
            Button("Dimentica", role: .destructive) {
                model.disconnect()
            }
        } message: {
            Text("Verrà rimosso il token dal Portachiavi di questo dispositivo.")
        }
        .onAppear {
            model.screenChanged()
        }
        .navigationDestination(for: Approval.self) { approval in
            ApprovalDetailView(model: model, approval: approval)
        }
        .navigationDestination(for: Agent.self) { agent in
            AgentDetailView(model: model, agent: agent)
        }
    }
}

struct ApprovalRow: View {
    let approval: Approval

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
                            if await model.decide(id: approval.id, allow: true) {
                                dismiss()
                            }
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(model.isSending || model.connectionError != nil || isDecidedOrExpired)
                    Button("Nega", role: .destructive) {
                        Task { @MainActor in
                            if await model.decide(id: approval.id, allow: false) {
                                dismiss()
                            }
                        }
                    }
                    .disabled(model.isSending || model.connectionError != nil || isDecidedOrExpired)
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
