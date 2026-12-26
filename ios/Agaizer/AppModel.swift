import Foundation
import Observation
import SwiftUI

@MainActor
@Observable
final class AppModel {
    var pairing: Pairing?
    var state = StateResponse(agents: [], approvals: [])
    var connectionError: String?
    var actionError: String?
    var pairingError: String?
    var pendingPairing: Pairing?
    var isForeground = false
    var isSending = false
    var selectedPane: String?
    var screenText = ""
    var metrics = MetricsResponse(system: nil, tokens: [])
    var metricsError: String?

    private var client: Client?
    private var statePollingTask: Task<Void, Never>?
    private var screenPollingTask: Task<Void, Never>?
    private var metricsPollingTask: Task<Void, Never>?
    private var macTabVisible = false

    init() {
        do {
            if let saved = try Keychain.read() {
                pairing = saved
                client = Client(pairing: saved)
            }
        } catch {
            actionError = error.localizedDescription
        }
    }

    func openURL(_ url: URL) {
        guard let pairing = Pairing(url: url) else {
            pairingError = "Link di abbinamento non valido."
            return
        }
        showConfirmation(pairing)
    }

    func beginPairing(_ link: String) {
        let cleanedLink = link.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let pairing = Pairing.parse(cleanedLink) else {
            pairingError = "Link di abbinamento non valido."
            return
        }
        showConfirmation(pairing)
    }

    private func showConfirmation(_ pairing: Pairing) {
        pairingError = nil
        actionError = nil
        pendingPairing = pairing
    }

    func confirmPairing(_ pairing: Pairing) {
        actionError = nil
        do {
            try Keychain.save(pairing)
            self.pairing = pairing
            client = Client(pairing: pairing)
            state = StateResponse(agents: [], approvals: [])
            selectedPane = nil
            screenText = ""
            metrics = MetricsResponse(system: nil, tokens: [])
            metricsError = nil
            connectionError = nil
            actionError = nil
            pendingPairing = nil
            metricsPollingTask?.cancel()
            metricsPollingTask = nil
            if isForeground {
                startStatePolling()
                if macTabVisible {
                    startMetricsPolling()
                }
            }
        } catch {
            actionError = error.localizedDescription
            pendingPairing = nil
        }
    }

    func disconnect() {
        actionError = nil
        do {
            try Keychain.delete()
        } catch {
            actionError = error.localizedDescription
            return
        }

        pairing = nil
        client = nil
        state = StateResponse(agents: [], approvals: [])
        selectedPane = nil
        screenText = ""
        metrics = MetricsResponse(system: nil, tokens: [])
        metricsError = nil
        connectionError = nil
        actionError = nil
        pendingPairing = nil
        macTabVisible = false
        statePollingTask?.cancel()
        statePollingTask = nil
        screenPollingTask?.cancel()
        screenPollingTask = nil
        metricsPollingTask?.cancel()
        metricsPollingTask = nil
    }

    func screenChanged() {
        actionError = nil
    }

    func setForeground(_ foreground: Bool) {
        guard isForeground != foreground else { return }
        isForeground = foreground

        if foreground {
            startStatePolling()
            if selectedPane != nil {
                startScreenPolling()
            }
            if macTabVisible {
                startMetricsPolling()
            }
        } else {
            statePollingTask?.cancel()
            statePollingTask = nil
            screenPollingTask?.cancel()
            screenPollingTask = nil
            metricsPollingTask?.cancel()
            metricsPollingTask = nil
        }
    }

    func setMacTabVisible(_ visible: Bool) {
        guard macTabVisible != visible else { return }
        macTabVisible = visible
        actionError = nil
        if visible && isForeground {
            startMetricsPolling()
        } else {
            metricsPollingTask?.cancel()
            metricsPollingTask = nil
        }
    }

    func selectAgent(_ agent: Agent) {
        selectedPane = agent.pane
        screenText = ""
        actionError = nil
        if isForeground {
            startScreenPolling()
        }
    }

    func deselectAgent(_ agent: Agent) {
        guard selectedPane == agent.pane else { return }
        selectedPane = nil
        screenText = ""
        actionError = nil
        screenPollingTask?.cancel()
        screenPollingTask = nil
    }

    func sendText(pane: String, text: String) async -> Bool {
        guard !isSending, let client else { return false }
        isSending = true
        actionError = nil
        defer { isSending = false }

        do {
            try await client.send(pane: pane, text: text)
            return true
        } catch {
            actionError = error.localizedDescription
            return false
        }
    }

    func sendKey(pane: String, key: String) async -> Bool {
        guard !isSending, let client else { return false }
        isSending = true
        actionError = nil
        defer { isSending = false }

        do {
            try await client.send(pane: pane, key: key)
            return true
        } catch {
            actionError = error.localizedDescription
            return false
        }
    }

    func decide(id: String, allow: Bool) async -> Bool {
        guard !isSending, let client, connectionError == nil else { return false }
        isSending = true
        actionError = nil
        defer { isSending = false }

        do {
            try await client.decide(id: id, allow: allow)
            await refreshState()
            return true
        } catch {
            actionError = error.localizedDescription
            return false
        }
    }

    private func startStatePolling() {
        statePollingTask?.cancel()
        guard pairing != nil else { return }

        statePollingTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, self.isForeground, self.pairing != nil else { return }
                await self.refreshState()
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    private func startScreenPolling() {
        screenPollingTask?.cancel()
        guard let pane = selectedPane else { return }

        screenPollingTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, self.isForeground, self.selectedPane == pane else { return }
                await self.refreshScreen(pane: pane)
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    private func startMetricsPolling() {
        metricsPollingTask?.cancel()
        guard macTabVisible, isForeground, pairing != nil else { return }

        metricsPollingTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, self.macTabVisible, self.isForeground, self.pairing != nil else { return }
                await self.refreshMetrics()
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    private func refreshState() async {
        guard isForeground, let client else { return }
        do {
            let response = try await client.state()
            guard isForeground, pairing != nil else { return }
            state = response
            connectionError = nil
        } catch {
            guard isForeground else { return }
            connectionError = error.localizedDescription
        }
    }

    private func refreshScreen(pane: String) async {
        guard isForeground, let client else { return }
        do {
            let response = try await client.screen(pane: pane)
            guard isForeground, selectedPane == pane else { return }
            screenText = response.text
            connectionError = nil
        } catch {
            guard isForeground, selectedPane == pane else { return }
            connectionError = error.localizedDescription
        }
    }

    private func refreshMetrics() async {
        guard macTabVisible, isForeground, pairing != nil, let client else { return }
        do {
            let response = try await client.metrics()
            guard macTabVisible, isForeground, pairing != nil else { return }
            metrics = response
            metricsError = nil
        } catch {
            guard macTabVisible, isForeground, pairing != nil else { return }
            metricsError = error.localizedDescription
        }
    }
}
