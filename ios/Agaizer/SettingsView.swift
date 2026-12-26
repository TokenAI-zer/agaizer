import Foundation
import SwiftUI

struct SettingsView: View {
    @AppStorage("theme") private var theme = Theme.system
    @AppStorage("language") private var language = AppLanguage.english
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
                        guard await appLock.authenticate(reason: L("Turn off Require Face ID")) else {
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
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? L("n/a")
    }

    var body: some View {
        Form {
            Section(L("Appearance")) {
                Picker(L("Theme"), selection: $theme) {
                    ForEach(Theme.allCases, id: \.self) { Text($0.title) }
                }
                .id(language) // the menu keeps the old label of the selected value
                Picker(L("Language"), selection: $language) {
                    ForEach(AppLanguage.allCases, id: \.self) { Text($0.displayName) }
                }
            }

            Section(L("Security")) {
                Toggle(L("Require Face ID"), isOn: faceIDSetting)
                    .disabled(appLock.passcodeNotSet || appLock.isAuthenticating)
                if appLock.passcodeNotSet {
                    Text(L("Set a passcode on the iPhone to use Face ID"))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }

            Section(L("Mac")) {
                ForEach(fleet.macs, id: \.pairing.fp) { mac in
                    NavigationLink {
                        MacSettingsDetailView(fleet: fleet, mac: mac)
                    } label: {
                        MacSettingsRow(mac: mac)
                    }
                }
                Button(L("Add a Mac")) {
                    showAddPairing = true
                }
            }

            Section(content: {
                HStack {
                    Text(L("Version"))
                    Spacer()
                    Text(appVersion)
                        .foregroundStyle(.secondary)
                }
            }, header: {
                Text(L("About"))
            }, footer: {
                Text(L("Made by \("TokenAI-zer")"))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .center)
            })
        }
        .navigationTitle(L("Settings"))
    }
}

private struct MacSettingsRow: View {
    @Bindable var mac: AppModel
    @AppStorage("language") private var language = AppLanguage.english

    var body: some View {
        let _ = language // redraws when the language changes
        HStack {
            Circle()
                .fill(mac.connectionError == nil ? Color.green : Color.red)
                .frame(width: 10, height: 10)
                .accessibilityLabel(mac.connectionError == nil ? L("Mac reachable") : L("Mac unreachable"))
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
    @AppStorage("language") private var language = AppLanguage.english
    @Bindable var mac: AppModel
    @State private var showForgetConfirmation = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let _ = language // redraws when the language changes
        Form {
            Section {
                Text(mac.displayName)
                    .font(.headline)
                Text("\(mac.pairing.host):\(mac.pairing.port)")
                    .foregroundStyle(.secondary)
            }

            if let error = mac.connectionError {
                Section(L("Error")) {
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
                Button(L("Forget this Mac"), role: .destructive) {
                    showForgetConfirmation = true
                }
            }
        }
        .navigationTitle(mac.displayName)
        .alert(L("Forget \(mac.displayName)?"), isPresented: $showForgetConfirmation) {
            Button(L("Cancel"), role: .cancel) {
                showForgetConfirmation = false
            }
            Button(L("Forget"), role: .destructive) {
                fleet.forget(mac)
                showForgetConfirmation = false
                let stillPresent = fleet.macs.contains { $0.pairing.fp == mac.pairing.fp }
                if !stillPresent && !fleet.macs.isEmpty {
                    dismiss()
                }
            }
        } message: {
            Text(L("The token will be removed from this device's Keychain."))
        }
    }
}
