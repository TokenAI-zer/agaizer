import Foundation
import Security

enum Keychain {
    private static let service = "local.agaizer.pairing"
    private static let account = "pairing"

    private static var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
    }

    static func save(_ pairing: Pairing) throws {
        let data = try JSONEncoder().encode(pairing)
        var query = baseQuery
        query[kSecValueData as String] = data
        query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly

        let addStatus = SecItemAdd(query as CFDictionary, nil)
        if addStatus == errSecDuplicateItem {
            let attributes = [kSecValueData as String: data] as CFDictionary
            let status = SecItemUpdate(baseQuery as CFDictionary, attributes)
            guard status == errSecSuccess else {
                throw KeychainError.status(status)
            }
        } else {
            guard addStatus == errSecSuccess else {
                throw KeychainError.status(addStatus)
            }
        }
    }

    static func read() throws -> Pairing? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else {
            throw KeychainError.status(status)
        }
        guard let data = result as? Data else {
            throw KeychainError.invalidData
        }
        return try JSONDecoder().decode(Pairing.self, from: data)
    }

    static func delete() throws {
        let status = SecItemDelete(baseQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KeychainError.status(status)
        }
    }
}

enum KeychainError: Error, LocalizedError, Sendable {
    case status(OSStatus)
    case invalidData

    var errorDescription: String? {
        switch self {
        case .status(let status):
            return "Portachiavi: errore \(status)."
        case .invalidData:
            return "Dati di abbinamento nel Portachiavi non validi."
        }
    }
}
