import Foundation
import SwiftUI

struct MacView: View {
    @Bindable var fleet: Fleet
    @Binding var selectedMacID: String
    @AppStorage("language") private var language = AppLanguage.english

    private var selectedMac: AppModel? {
        fleet.macs.first { $0.pairing.fp == selectedMacID } ?? fleet.macs.first
    }

    var body: some View {
        let _ = language // redraws when the language changes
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
                        Text(L("Metrics error: \(error)"))
                            .foregroundStyle(.red)
                    }
                }

                Section(L("System")) {
                    if let system = model.metrics.system {
                        gaugeRow("CPU", value: system.cpu)
                        gaugeRow("GPU", value: system.gpu)
                        valueRow("RAM", value: ramText(system.ramUsed, system.ramTotal))
                        valueRow("Swap", value: bytes(system.swapUsed))
                        valueRow(L("CPU temperature"), value: temperature(system.cpuTemp))
                        valueRow(L("GPU temperature"), value: temperature(system.gpuTemp))
                        valueRow(L("Fans"), value: fans(system.fans))
                        valueRow(L("Power consumption"), value: power(system.power))
                    } else {
                        Text(L("System data unavailable"))
                    }
                }

                Section(content: {
                    if model.metrics.tokens.isEmpty {
                        Text(L("No data"))
                    } else {
                        ForEach(model.metrics.tokens.indices, id: \.self) { index in
                            tokenRow(model, model.metrics.tokens[index])
                        }
                    }
                }, header: {
                    Text(L("Agent statistics"))
                }, footer: {
                    Text(L("Values from the last response"))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                })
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
                Text(L("n/a"))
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
            Text(token.agent ?? L("n/a"))
                .font(.headline)
            if let pane = token.pane,
               let agent = model.state.agents.first(where: { $0.pane == pane }),
               !agent.title.isEmpty {
                Text(agent.title)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            valueRow("Decode", value: decodeRate(token.tokensPerSecond))
            valueRow("Prefill", value: prefillRate(token.prefillPerSecond))
            contextRow(token)
            Text(timeAgo(token.at))
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private func contextRow(_ token: TokenMetric) -> some View {
        HStack {
            Text(L("Context"))
            Spacer()
            if let used = token.contextUsed {
                if let window = token.contextWindow, window > 0 {
                    let ratio = Double(used) / Double(window)
                    Gauge(value: min(max(ratio, 0), 1), in: 0...1) {
                        EmptyView()
                    }
                    .frame(width: 100)
                    .tint(ratio >= 0.95 ? .red : ratio >= 0.80 ? .orange : .blue)
                    Text(contextText(used, window: window, ratio: ratio))
                } else {
                    Text(compact(used))
                }
            } else {
                Text(L("n/a"))
            }
        }
    }

    private func contextText(_ used: Int64, window: Int64, ratio: Double) -> String {
        String(format: "%.0f %% · %@ / %@", ratio * 100, compact(used), compact(window))
    }

    private func compact(_ value: Int64) -> String {
        let number = Double(value)
        if number >= 1_000_000 {
            return String(format: "%.3gM", number / 1_000_000)
        }
        if number >= 1_000 {
            return String(format: "%.3gk", number / 1_000)
        }
        return String(value)
    }

    private func percent(_ value: Double) -> String {
        String(format: "%.1f %%", value * 100)
    }

    private func bytes(_ value: Int64?) -> String {
        guard let value else { return L("n/a") }
        return ByteCountFormatter.string(fromByteCount: value, countStyle: .memory)
    }

    private func ramText(_ used: Int64?, _ total: Int64?) -> String {
        "\(bytes(used)) / \(bytes(total))"
    }

    private func temperature(_ value: Double?) -> String {
        guard let value else { return L("n/a") }
        return String(format: "%.1f °C", value)
    }

    private func fans(_ values: [Double?]?) -> String {
        guard let values, !values.isEmpty else { return L("n/a") }
        let parts = values.map { value -> String in
            guard let value else { return L("n/a") }
            return String(format: L("%.0f rpm"), value)
        }
        return parts.joined(separator: ", ")
    }

    private func power(_ value: Double?) -> String {
        guard let value else { return L("n/a") }
        return String(format: "%.1f W", value)
    }

    private func decodeRate(_ value: Double?) -> String {
        guard let value else { return L("n/a") }
        return String(format: L("%.1f token/s"), value)
    }

    private func prefillRate(_ value: Double?) -> String {
        guard let value else { return L("n/a") }
        return String(format: L("%.0f token/s"), value)
    }

    private func timeAgo(_ at: Int64?) -> String {
        guard let at else { return L("n/a") }
        let date = Date(timeIntervalSince1970: TimeInterval(at) / 1000)
        let seconds = max(0, Int(Date().timeIntervalSince(date)))
        if seconds < 60 { return L("\(seconds) s ago") }
        let minutes = seconds / 60
        if minutes < 60 { return L("\(minutes) min ago") }
        let hours = minutes / 60
        if hours < 24 { return L("\(hours) h ago") }
        return L("\(hours / 24) d ago")
    }
}
