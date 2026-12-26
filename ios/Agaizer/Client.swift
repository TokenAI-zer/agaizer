import Foundation
import Security
import CryptoKit

struct ClientError: Error, LocalizedError, Sendable {
    let message: String
    let statusCode: Int?

    init(message: String, statusCode: Int? = nil) {
        self.message = message
        self.statusCode = statusCode
    }

    var errorDescription: String? { message }
}

private struct ErrorPayload: Decodable {
    let error: String
}

private struct TextInput: Encodable {
    let text: String
    let enter: Bool
}

private struct KeyInput: Encodable {
    let key: String
}

private struct DecisionInput: Encodable {
    let decision: String
}

private struct LaunchInput: Encodable {
    let agent: String
    let cwd: String
}

private struct FoldersResponse: Decodable {
    let folders: [String]
}

private final class PinnedSessionDelegate: NSObject, URLSessionDelegate {
    private let fp: String

    init(fp: String) {
        self.fp = fp.lowercased()
    }

    func urlSession(
        _ session: URLSession,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let trust = challenge.protectionSpace.serverTrust,
              let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
              let certificate = chain.first else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }

        let der = SecCertificateCopyData(certificate) as Data
        let digest = SHA256.hash(data: der)
        let actualFP = digest.map { String(format: "%02x", $0) }.joined()
        guard actualFP == fp else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }

        completionHandler(.useCredential, URLCredential(trust: trust))
    }
}

actor Client {
    private let pairing: Pairing
    private let session: URLSession

    init(pairing: Pairing) {
        self.pairing = pairing
        let delegate = PinnedSessionDelegate(fp: pairing.fp)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 10
        session = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
    }

    deinit {
        session.invalidateAndCancel()
    }

    func state() async throws -> StateResponse {
        let data = try await request(path: "/state")
        return try decode(StateResponse.self, from: data)
    }

    func metrics() async throws -> MetricsResponse {
        let data = try await request(path: "/metrics")
        return try decode(MetricsResponse.self, from: data)
    }

    func folders() async throws -> [String] {
        let data = try await request(path: "/folders")
        return try decode(FoldersResponse.self, from: data).folders
    }

    func launch(agent: String, cwd: String) async throws {
        let body = try JSONEncoder().encode(LaunchInput(agent: agent, cwd: cwd))
        _ = try await request(path: "/agents", method: "POST", body: body)
    }

    func screen(pane: String) async throws -> ScreenResponse {
        let data = try await request(path: try panePath(pane, endpoint: "screen"))
        return try decode(ScreenResponse.self, from: data)
    }

    func send(pane: String, text: String) async throws {
        if text.isEmpty {
            try await send(pane: pane, key: "Enter")
            return
        }
        let body = try JSONEncoder().encode(TextInput(text: text, enter: true))
        _ = try await request(path: try panePath(pane, endpoint: "input"), method: "POST", body: body)
    }

    func send(pane: String, key: String) async throws {
        guard ["Enter", "Escape", "Up", "Down", "Tab", "C-c"].contains(key) else {
            throw ClientError(message: "Tasto non ammesso.")
        }
        let body = try JSONEncoder().encode(KeyInput(key: key))
        _ = try await request(path: try panePath(pane, endpoint: "input"), method: "POST", body: body)
    }

    func decide(id: String, allow: Bool) async throws {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        guard let encodedID = id.addingPercentEncoding(withAllowedCharacters: allowed), !encodedID.isEmpty else {
            throw ClientError(message: "ID della richiesta non valido.")
        }
        let body = try JSONEncoder().encode(DecisionInput(decision: allow ? "allow" : "deny"))
        _ = try await request(path: "/approvals/\(encodedID)", method: "POST", body: body)
    }

    private func panePath(_ pane: String, endpoint: String) throws -> String {
        let id = pane.hasPrefix("%") ? String(pane.dropFirst()) : pane
        guard !id.isEmpty, id.utf8.allSatisfy({ (48...57).contains($0) }) else {
            throw ClientError(message: "Pane non valido.")
        }
        return "/panes/\(id)/\(endpoint)"
    }

    private func request(path: String, method: String = "GET", body: Data? = nil) async throws -> Data {
        var components = URLComponents()
        components.scheme = "https"
        components.host = pairing.host
        components.port = pairing.port
        components.path = path
        guard let url = components.url else {
            throw ClientError(message: "URL del server non valida.")
        }

        var urlRequest = URLRequest(url: url)
        urlRequest.httpMethod = method
        urlRequest.setValue("Bearer \(pairing.token)", forHTTPHeaderField: "Authorization")
        if let body {
            urlRequest.httpBody = body
            urlRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }

        do {
            let (data, response) = try await session.data(for: urlRequest)
            guard let httpResponse = response as? HTTPURLResponse else {
                throw ClientError(message: "Risposta del server non valida.")
            }
            guard (200..<300).contains(httpResponse.statusCode) else {
                throw ClientError(
                    message: serverError(data) ?? "Errore HTTP \(httpResponse.statusCode).",
                    statusCode: httpResponse.statusCode
                )
            }
            return data
        } catch let error as ClientError {
            throw error
        } catch {
            throw ClientError(message: error.localizedDescription)
        }
    }

    private func serverError(_ data: Data) -> String? {
        guard let payload = try? JSONDecoder().decode(ErrorPayload.self, from: data),
              !payload.error.isEmpty else {
            return nil
        }
        return payload.error
    }

    private func decode<T: Decodable>(_ type: T.Type, from data: Data) throws -> T {
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            throw ClientError(message: error.localizedDescription)
        }
    }
}
