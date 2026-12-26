import Foundation
import SwiftUI

private enum NewAgentKind: String, CaseIterable {
    case claude = "claude"
    case codex = "codex"
    case opencode = "opencode"
    case pi = "pi"

    var title: String {
        switch self {
        case .claude: return "Claude"
        case .codex: return "Codex"
        case .opencode: return "opencode"
        case .pi: return "pi"
        }
    }
}

struct NewAgentView: View {
    @Bindable var fleet: Fleet
    @Environment(\.dismiss) private var dismiss
    @AppStorage("lastAgent") private var agent = NewAgentKind.claude
    @State private var selectedMacID = ""
    @State private var cwd = ""
    @State private var folders: [String] = []
    @State private var foldersGeneration = 0
    @State private var launchGeneration = 0
    @State private var isLaunching = false
    @State private var foldersError: String?
    @State private var launchError: String?

    private var selectedMac: AppModel? {
        fleet.macs.first { $0.pairing.fp == selectedMacID } ?? fleet.macs.first
    }

    private var macSelection: Binding<String> {
        Binding(
            get: { selectedMac?.pairing.fp ?? "" },
            set: { selectedMacID = $0 }
        )
    }

    private var filteredFolders: [String] {
        guard !cwd.isEmpty else { return folders }
        return folders.filter { $0.localizedCaseInsensitiveContains(cwd) }
    }

    private var errorMessage: String? {
        launchError ?? foldersError
    }

    var body: some View {
        NavigationStack {
            Form {
                if let errorMessage {
                    Section {
                        Text(errorMessage)
                            .foregroundStyle(.red)
                    }
                }

                if fleet.macs.count > 1 {
                    Section {
                        Picker("Mac", selection: macSelection) {
                            ForEach(fleet.macs, id: \.pairing.fp) { mac in
                                Text(mac.displayName)
                                    .tag(mac.pairing.fp)
                            }
                        }
                    }
                }

                Section("Agente") {
                    Picker("Agente", selection: $agent) {
                        ForEach(NewAgentKind.allCases, id: \.self) { kind in
                            Text(kind.title)
                                .tag(kind)
                        }
                    }
                }

                Section("Cartella") {
                    TextField("Percorso della cartella", text: $cwd)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()

                    ForEach(filteredFolders, id: \.self) { folder in
                        Button {
                            cwd = folder
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(folderName(folder))
                                Text(folder)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Nuovo agente")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Annulla") {
                        dismiss()
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Avvia") {
                        startLaunch()
                    }
                    .disabled(cwd.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || isLaunching)
                }
            }
        }
        .task(id: selectedMac?.pairing.fp) {
            await loadFolders()
        }
    }

    private func loadFolders() async {
        foldersGeneration += 1
        launchGeneration += 1
        let request = foldersGeneration
        isLaunching = false
        folders = []
        foldersError = nil
        launchError = nil

        guard let model = selectedMac else { return }
        let fp = model.pairing.fp

        do {
            let received = try await model.folders()
            guard !Task.isCancelled,
                  request == foldersGeneration,
                  selectedMac?.pairing.fp == fp else { return }
            folders = received
        } catch {
            guard !Task.isCancelled,
                  request == foldersGeneration,
                  selectedMac?.pairing.fp == fp else { return }
            foldersError = errorText(error)
        }
    }

    private func startLaunch() {
        guard let model = selectedMac,
              !isLaunching,
              !cwd.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }

        launchGeneration += 1
        let request = launchGeneration
        let fp = model.pairing.fp
        let requestedAgent = agent.rawValue
        let requestedCwd = cwd.trimmingCharacters(in: .whitespacesAndNewlines)
        isLaunching = true
        launchError = nil

        Task { @MainActor in
            do {
                try await model.launch(agent: requestedAgent, cwd: requestedCwd)
                guard !Task.isCancelled,
                      request == launchGeneration,
                      selectedMac?.pairing.fp == fp else { return }
                isLaunching = false
                dismiss()
            } catch {
                guard !Task.isCancelled,
                      request == launchGeneration,
                      selectedMac?.pairing.fp == fp else { return }
                isLaunching = false
                launchError = errorText(error)
            }
        }
    }

    private func errorText(_ error: Error) -> String {
        if let clientError = error as? ClientError, clientError.statusCode == 404 {
            return "Aggiorna Agaizer su questo Mac per avviare agenti dal telefono."
        }
        return error.localizedDescription
    }

    private func folderName(_ path: String) -> String {
        let name = URL(fileURLWithPath: path).lastPathComponent
        return name.isEmpty ? path : name
    }
}
