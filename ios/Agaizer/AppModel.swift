import Foundation
import Observation
import SwiftUI

@MainActor
@Observable
final class AppModel {
    let pairing: Pairing
    var state = StateResponse(agents: [], approvals: [], name: nil)
    var connectionError: String?
    var actionError: String?
    var isForeground = false
    var isSending = false
    var selectedPane: String?
    var screenText = ""
    var metrics = MetricsResponse(system: nil, tokens: [])
    var metricsError: String?

    var displayName: String { state.name ?? pairing.host }

    private var client: Client
    private var statePollingTask: Task<Void, Never>?
    private var screenPollingTask: Task<Void, Never>?
    private var metricsPollingTask: Task<Void, Never>?
    private var macTabVisible = false

    init(pairing: Pairing) {
        self.pairing = pairing
        client = Client(pairing: pairing)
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

    func screenChanged() {
        actionError = nil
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
        guard !isSending else { return false }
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
        guard !isSending else { return false }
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
        guard !isSending, connectionError == nil else { return false }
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

    func approvalIsAvailable(id: String) async -> Bool {
        do {
            let response = try await client.state()
            state = response
            connectionError = nil
            return response.approvals.contains { $0.id == id }
        } catch {
            connectionError = error.localizedDescription
            return false
        }
    }

    func folders() async throws -> [String] {
        try await client.folders()
    }

    func launch(agent: String, cwd: String) async throws {
        try await client.launch(agent: agent, cwd: cwd)
    }

    private func startStatePolling() {
        statePollingTask?.cancel()
        guard isForeground else { return }

        statePollingTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, self.isForeground else { return }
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
        guard macTabVisible, isForeground else { return }

        metricsPollingTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, self.macTabVisible, self.isForeground else { return }
                await self.refreshMetrics()
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    private func refreshState() async {
        guard isForeground else { return }
        do {
            let response = try await client.state()
            guard isForeground else { return }
            state = response
            connectionError = nil
        } catch {
            guard isForeground else { return }
            connectionError = error.localizedDescription
        }
    }

    private func refreshScreen(pane: String) async {
        guard isForeground else { return }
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
        guard macTabVisible, isForeground else { return }
        do {
            let response = try await client.metrics()
            guard macTabVisible, isForeground else { return }
            metrics = response
            metricsError = nil
        } catch {
            guard macTabVisible, isForeground else { return }
            metricsError = error.localizedDescription
        }
    }
}
