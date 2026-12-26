import Foundation
import Observation

@MainActor
@Observable
final class Fleet {
    var macs: [AppModel] = []
    var pendingPairing: Pairing?
    var pairingError: String?

    private var isForeground = false

    init() {
        do {
            if let saved = try Keychain.read() {
                macs = saved.map { AppModel(pairing: $0) }
            }
        } catch {
            pairingError = error.localizedDescription
        }
    }

    func openURL(_ url: URL) {
        if let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
           components.scheme?.lowercased() == "agaizer",
           components.host?.lowercased() == "open",
           components.path.isEmpty || components.path == "/" {
            return
        }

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

    func confirmPairing(_ pairing: Pairing) {
        pairingError = nil
        let replacement = AppModel(pairing: pairing)
        var updated = macs
        if let index = updated.firstIndex(where: { $0.pairing.fp == pairing.fp }) {
            updated[index] = replacement
        } else {
            updated.append(replacement)
        }

        do {
            try Keychain.save(updated.map(\.pairing))
        } catch {
            pairingError = error.localizedDescription
            return
        }

        if let index = macs.firstIndex(where: { $0.pairing.fp == pairing.fp }) {
            let old = macs[index]
            old.setForeground(false)
            old.setMacTabVisible(false)
        }
        macs = updated
        pendingPairing = nil
        if isForeground {
            replacement.setForeground(true)
        }
    }

    func forget(_ mac: AppModel) {
        guard let index = macs.firstIndex(where: { $0.pairing.fp == mac.pairing.fp }) else { return }
        var updated = macs
        updated.remove(at: index)

        do {
            try Keychain.save(updated.map(\.pairing))
        } catch {
            pairingError = error.localizedDescription
            return
        }

        let removed = macs[index]
        removed.setForeground(false)
        removed.setMacTabVisible(false)
        macs = updated
        pairingError = nil
    }

    func setForeground(_ foreground: Bool) {
        guard isForeground != foreground else { return }
        isForeground = foreground
        for mac in macs {
            mac.setForeground(foreground)
        }
    }

    private func showConfirmation(_ pairing: Pairing) {
        pairingError = nil
        pendingPairing = pairing
    }
}
