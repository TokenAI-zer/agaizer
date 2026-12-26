import Foundation
import SwiftUI

struct SettingsView: View {
    @AppStorage("theme") private var theme = Theme.system
    @AppStorage("requireFaceID") private var requireFaceID = true
    @Bindable var fleet: Fleet
    @Bindable var appLock: AppLock
    @Binding var showAddPairing: Bool

    private var faceIDSetting: Binding<Bool> {
        Binding(
            get: { requireFaceID },
            set: { enabled in
                if enabled {
                    requireFaceID = true
                    appLock.setRequireFaceID(true)
                } else {
                    Task { @MainActor in
                        guard await appLock.authenticate(reason: "Disattiva Richiedi Face ID") else {
                            requireFaceID = true
                            return
                        }
                        requireFaceID = false
                        appLock.setRequireFaceID(false)
                    }
                }
            }
        )
    }

    private var appVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "n.d."
    }

    var body: some View {
        Form {
            Section("Aspetto") {
                Picker("Tema", selection: $theme) {
                    ForEach(Theme.allCases, id: \.self) { Text($0.rawValue) }
                }
            }

            Section("Sicurezza") {
                Toggle("Richiedi Face ID", isOn: faceIDSetting)
                    .disabled(appLock.passcodeNotSet || appLock.isAuthenticating)
                if appLock.passcodeNotSet {
                    Text("Imposta un codice sull'iPhone per usare Face ID")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }

            Section("Mac") {
                ForEach(fleet.macs, id: \.pairing.fp) { mac in
                    NavigationLink {
                        MacSettingsDetailView(fleet: fleet, mac: mac)
                    } label: {
                        MacSettingsRow(mac: mac)
                    }
                }
                Button("Aggiungi un Mac") {
                    showAddPairing = true
                }
            }

            Section("Informazioni") {
                HStack {
                    Text("Versione")
                    Spacer()
                    Text(appVersion)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .navigationTitle("Impostazioni")
    }
}

private struct MacSettingsRow: View {
    @Bindable var mac: AppModel

    var body: some View {
        HStack {
            Circle()
                .fill(mac.connectionError == nil ? Color.green : Color.red)
                .frame(width: 10, height: 10)
                .accessibilityLabel(mac.connectionError == nil ? "Mac raggiungibile" : "Mac non raggiungibile")
            VStack(alignment: .leading, spacing: 2) {
                Text(mac.displayName)
                    .font(.headline)
                Text("\(mac.pairing.host):\(mac.pairing.port)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

private struct MacSettingsDetailView: View {
    @Bindable var fleet: Fleet
    @Bindable var mac: AppModel
    @State private var showForgetConfirmation = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Form {
            Section {
                Text(mac.displayName)
                    .font(.headline)
                Text("\(mac.pairing.host):\(mac.pairing.port)")
                    .foregroundStyle(.secondary)
            }

            if let error = mac.connectionError {
                Section("Errore") {
                    Text(error)
                        .foregroundStyle(.red)
                }
            }

            if let error = fleet.pairingError {
                Section {
                    Text(error)
                        .foregroundStyle(.red)
                }
            }

            Section {
                Button("Dimentica questo Mac", role: .destructive) {
                    showForgetConfirmation = true
                }
            }
        }
        .navigationTitle(mac.displayName)
        .alert("Dimenticare \(mac.displayName)?", isPresented: $showForgetConfirmation) {
            Button("Annulla", role: .cancel) {
                showForgetConfirmation = false
            }
            Button("Dimentica", role: .destructive) {
                fleet.forget(mac)
                showForgetConfirmation = false
                let stillPresent = fleet.macs.contains { $0.pairing.fp == mac.pairing.fp }
                if !stillPresent && !fleet.macs.isEmpty {
                    dismiss()
                }
            }
        } message: {
            Text("Verrà rimosso il token dal Portachiavi di questo dispositivo.")
        }
    }
}
