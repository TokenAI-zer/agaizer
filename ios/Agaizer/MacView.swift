import Foundation
import SwiftUI

struct MacView: View {
    @Bindable var fleet: Fleet
    @Binding var selectedMacID: String

    private var selectedMac: AppModel? {
        fleet.macs.first { $0.pairing.fp == selectedMacID } ?? fleet.macs.first
    }

    var body: some View {
        List {
            if fleet.macs.count > 1 {
                Section {
                    Picker("Mac", selection: $selectedMacID) {
                        ForEach(fleet.macs, id: \.pairing.fp) { mac in
                            Text(mac.displayName)
                                .tag(mac.pairing.fp)
                        }
                    }
                }
            }

            if let model = selectedMac {
                if let error = model.metricsError {
                    Section {
                        Text("Errore metriche: \(error)")
                            .foregroundStyle(.red)
                    }
                }

                Section("Sistema") {
                    if let system = model.metrics.system {
                        gaugeRow("CPU", value: system.cpu)
                        gaugeRow("GPU", value: system.gpu)
                        valueRow("RAM", value: ramText(system.ramUsed, system.ramTotal))
                        valueRow("Swap", value: bytes(system.swapUsed))
                        valueRow("Temperatura CPU", value: temperature(system.cpuTemp))
                        valueRow("Temperatura GPU", value: temperature(system.gpuTemp))
                        valueRow("Ventole", value: fans(system.fans))
                        valueRow("Consumo", value: power(system.power))
                    } else {
                        Text("Dati di sistema non disponibili")
                    }
                }

                Section("Token al secondo") {
                    if model.metrics.tokens.isEmpty {
                        Text("Nessun dato")
                    } else {
                        ForEach(model.metrics.tokens.indices, id: \.self) { index in
                            tokenRow(model, model.metrics.tokens[index])
                        }
                    }
                    Text("Media dell'ultima risposta")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .navigationTitle("Mac")
    }

    private func gaugeRow(_ title: String, value: Double?) -> some View {
        HStack {
            Text(title)
            Spacer()
            if let value {
                Gauge(value: min(max(value, 0), 1), in: 0...1) {
                    EmptyView()
                }
                .frame(width: 100)
                Text(percent(value))
            } else {
                Text("n.d.")
            }
        }
    }

    private func valueRow(_ title: String, value: String) -> some View {
        HStack {
            Text(title)
            Spacer()
            Text(value)
        }
    }

    private func tokenRow(_ model: AppModel, _ token: TokenMetric) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(token.agent ?? "n.d.")
                    .font(.headline)
                Spacer()
                Text(rate(token.tokensPerSecond))
            }
            if let pane = token.pane,
               let agent = model.state.agents.first(where: { $0.pane == pane }),
               !agent.title.isEmpty {
                Text(agent.title)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            Text(timeAgo(token.at))
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private func percent(_ value: Double) -> String {
        String(format: "%.1f %%", value * 100)
    }

    private func bytes(_ value: Int64?) -> String {
        guard let value else { return "n.d." }
        return ByteCountFormatter.string(fromByteCount: value, countStyle: .memory)
    }

    private func ramText(_ used: Int64?, _ total: Int64?) -> String {
        "\(bytes(used)) / \(bytes(total))"
    }

    private func temperature(_ value: Double?) -> String {
        guard let value else { return "n.d." }
        return String(format: "%.1f °C", value)
    }

    private func fans(_ values: [Double?]?) -> String {
        guard let values, !values.isEmpty else { return "n.d." }
        let parts = values.map { value -> String in
            guard let value else { return "n.d." }
            return String(format: "%.0f giri/min", value)
        }
        return parts.joined(separator: ", ")
    }

    private func power(_ value: Double?) -> String {
        guard let value else { return "n.d." }
        return String(format: "%.1f W", value)
    }

    private func rate(_ value: Double?) -> String {
        guard let value else { return "n.d." }
        return String(format: "%.1f token/s", value)
    }

    private func timeAgo(_ at: Int64?) -> String {
        guard let at else { return "n.d." }
        let date = Date(timeIntervalSince1970: TimeInterval(at) / 1000)
        let seconds = max(0, Int(Date().timeIntervalSince(date)))
        if seconds < 60 { return "\(seconds) s fa" }
        let minutes = seconds / 60
        if minutes < 60 { return "\(minutes) min fa" }
        let hours = minutes / 60
        if hours < 24 { return "\(hours) h fa" }
        return "\(hours / 24) g fa"
    }
}
