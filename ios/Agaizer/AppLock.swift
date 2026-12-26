import Foundation
import LocalAuthentication
import Observation
import SwiftUI
import UIKit

@MainActor
@Observable
final class AppLock {
    var isLocked = true
    var passcodeNotSet = false
    var isAuthenticating = false
    private(set) var lastSuccessfulAuthentication: Date?

    private var scenePhase: ScenePhase = .inactive
    private var needsAutomaticAuthentication = true
    private var hasAvailabilityError = false
    private var coverWindow: UIWindow?
    private var coverWindowWasVisible = false

    /// Coperta da bloccata e fuori dal primo piano. La richiesta per Approva rende l'app inattiva ma non la copre.
    var isCovered: Bool {
        isLocked || (scenePhase != .active && !isAuthenticating)
    }

    var requireFaceID: Bool {
        UserDefaults.standard.object(forKey: "requireFaceID") as? Bool ?? true
    }

    init() {
        let context = LAContext()
        var error: NSError?
        if !context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) {
            if error?.code == LAError.passcodeNotSet.rawValue {
                passcodeNotSet = true
                isLocked = false
                needsAutomaticAuthentication = false
            } else {
                hasAvailabilityError = true
            }
        }
    }

    func attach() {
        guard coverWindow == nil else {
            updateCover()
            return
        }
        guard let scene = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene })
            .first else { return }

        let window = UIWindow(windowScene: scene)
        window.windowLevel = UIWindow.Level(rawValue: UIWindow.Level.alert.rawValue + 1)
        window.backgroundColor = .systemBackground
        window.rootViewController = UIHostingController(rootView: LockCoverView(appLock: self))
        window.isHidden = true
        coverWindow = window
        updateCover()
    }

    func scenePhaseChanged(_ phase: ScenePhase) {
        scenePhase = phase
        attach()

        switch phase {
        case .background:
            if passcodeNotSet {
                isLocked = false
                needsAutomaticAuthentication = false
            } else {
                isLocked = true
                needsAutomaticAuthentication = true
            }
        case .inactive:
            break
        case .active:
            if passcodeNotSet || (!requireFaceID && !hasAvailabilityError) {
                isLocked = false
                needsAutomaticAuthentication = false
            }
            updateCover()
            startAutomaticAuthenticationIfNeeded()
            return
        @unknown default:
            break
        }
        updateCover()
    }

    func setRequireFaceID(_ enabled: Bool) {
        if enabled {
            if passcodeNotSet {
                isLocked = false
                needsAutomaticAuthentication = false
            } else {
                isLocked = true
                needsAutomaticAuthentication = true
            }
        } else if !hasAvailabilityError {
            isLocked = false
            needsAutomaticAuthentication = false
        }
        updateCover()
        if enabled && scenePhase == .active {
            startAutomaticAuthenticationIfNeeded()
        }
    }

    func authenticate(reason: String) async -> Bool {
        guard !isAuthenticating else { return false }
        isAuthenticating = true
        updateCover()
        defer {
            isAuthenticating = false
            updateCover()
        }

        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            if error?.code == LAError.passcodeNotSet.rawValue {
                passcodeNotSet = true
                hasAvailabilityError = false
                isLocked = false
                needsAutomaticAuthentication = false
                return true
            }
            hasAvailabilityError = true
            isLocked = true
            needsAutomaticAuthentication = false
            return false
        }

        do {
            let succeeded = try await context.evaluatePolicy(
                .deviceOwnerAuthentication,
                localizedReason: reason
            )
            guard succeeded else {
                if scenePhase == .background {
                    isLocked = true
                    needsAutomaticAuthentication = true
                }
                return false
            }

            passcodeNotSet = false
            hasAvailabilityError = false
            lastSuccessfulAuthentication = Date()
            if scenePhase == .background {
                isLocked = true
                needsAutomaticAuthentication = true
                return false
            }
            isLocked = false
            needsAutomaticAuthentication = false
            return true
        } catch {
            if scenePhase == .background {
                isLocked = true
                needsAutomaticAuthentication = true
            }
            return false
        }
    }

    private func startAutomaticAuthenticationIfNeeded() {
        guard scenePhase == .active,
              isLocked,
              needsAutomaticAuthentication,
              !isAuthenticating,
              requireFaceID,
              !passcodeNotSet,
              !hasAvailabilityError else { return }

        needsAutomaticAuthentication = false
        Task { @MainActor in
            _ = await authenticate(reason: L("Unlock Agaizer"))
            if scenePhase == .active, isLocked, needsAutomaticAuthentication {
                startAutomaticAuthenticationIfNeeded()
            }
        }
    }

    private func updateCover() {
        guard let window = coverWindow else { return }
        let shouldShow = isCovered
        let wasHidden = window.isHidden
        window.isHidden = !shouldShow

        if shouldShow {
            if wasHidden {
                window.makeKeyAndVisible()
            }
            coverWindowWasVisible = true
        } else if scenePhase == .active {
            if coverWindowWasVisible,
               let contentWindow = window.windowScene?.windows.first(where: { $0 !== window }) {
                contentWindow.makeKey()
            }
            coverWindowWasVisible = false
        }

        for otherWindow in window.windowScene?.windows ?? [] where otherWindow !== window {
            otherWindow.accessibilityViewIsModal = shouldShow
        }
    }
}

struct LockCoverView: View {
    weak var appLock: AppLock?
    @AppStorage("theme") private var theme = Theme.system
    @AppStorage("language") private var language = AppLanguage.english

    var body: some View {
        let _ = language // redraws when the language changes
        VStack(spacing: 20) {
            Image(systemName: "lock.fill")
                .font(.system(size: 52))
            Text(L("Agaizer is locked"))
                .font(.title2)
                .multilineTextAlignment(.center)
            Button(L("Unlock")) {
                guard let appLock else { return }
                Task { @MainActor in
                    _ = await appLock.authenticate(reason: L("Unlock Agaizer"))
                }
            }
            .buttonStyle(.borderedProminent)
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
        .edgesIgnoringSafeArea(.all)
        .preferredColorScheme(theme.colorScheme)
    }
}
