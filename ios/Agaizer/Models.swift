import Foundation

struct Agent: Codable, Identifiable, Hashable, Sendable {
    let pane: String
    let session: String
    let window: String
    let title: String
    let cwd: String
    let agent: String
    let status: String

    var id: String { pane }
}

struct Approval: Codable, Identifiable, Hashable, Sendable {
    let id: String
    let pane: String?
    let agent: String
    let tool: String
    let detail: String
    let cwd: String
    let createdAt: Int64
}

struct StateResponse: Codable, Sendable {
    let agents: [Agent]
    let approvals: [Approval]
    let name: String?
}

struct ScreenResponse: Codable, Sendable {
    let text: String
}

struct MetricsResponse: Codable, Sendable {
    let system: SystemMetrics?
    let tokens: [TokenMetric]
}

struct SystemMetrics: Codable, Sendable {
    let cpu: Double?
    let gpu: Double?
    let ramUsed: Int64?
    let ramTotal: Int64?
    let swapUsed: Int64?
    let cpuTemp: Double?
    let gpuTemp: Double?
    let fans: [Double?]?
    let power: Double?
}

struct TokenMetric: Codable, Sendable {
    let pane: String?
    let agent: String?
    let tokensPerSecond: Double?
    let prefillPerSecond: Double?
    let contextUsed: Int64?
    let contextWindow: Int64?
    let at: Int64?
}

struct Pairing: Codable, Identifiable, Equatable, Sendable {
    let host: String
    let port: Int
    let token: String
    let fp: String

    init(host: String, port: Int, token: String, fp: String) {
        self.host = host
        self.port = port
        self.token = token
        self.fp = fp.lowercased()
    }

    init?(url: URL) {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.scheme?.lowercased() == "agaizer",
              components.host?.lowercased() == "pair",
              (components.path.isEmpty || components.path == "/") else {
            return nil
        }

        var values: [String: String] = [:]
        for item in components.queryItems ?? [] {
            guard let value = item.value, !value.isEmpty, values[item.name] == nil else {
                return nil
            }
            values[item.name] = value
        }

        guard let host = values["host"], !host.isEmpty,
              let portText = values["port"], let port = Int(portText), (1...65535).contains(port),
              let token = values["token"], !token.isEmpty,
              let fp = values["fp"], fp.utf8.count == 64,
              fp.utf8.allSatisfy({ byte in
                  (48...57).contains(byte) || (65...70).contains(byte) || (97...102).contains(byte)
              }) else {
            return nil
        }

        self.init(host: host, port: port, token: token, fp: fp)
    }

    static func parse(_ link: String) -> Pairing? {
        guard let url = URL(string: link) else { return nil }
        return Pairing(url: url)
    }

    var id: String { fp }
}
