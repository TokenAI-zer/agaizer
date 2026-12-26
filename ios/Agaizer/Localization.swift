import Foundation

enum AppLanguage: String, CaseIterable {
    case english = "en"
    case french = "fr"
    case spanish = "es"
    case italian = "it"
    case german = "de"

    static var current: AppLanguage {
        guard let rawValue = UserDefaults.standard.string(forKey: "language"),
              let language = AppLanguage(rawValue: rawValue) else {
            return .english
        }
        return language
    }

    static var bundle: Bundle {
        let path = Bundle.main.path(forResource: current.rawValue, ofType: "lproj")
        return path.flatMap(Bundle.init) ?? .main
    }

    var displayName: String {
        switch self {
        case .english: return "English"
        case .french: return "Français"
        case .spanish: return "Español"
        case .italian: return "Italiano"
        case .german: return "Deutsch"
        }
    }
}

func L(_ key: String.LocalizationValue) -> String {
    String(localized: key, bundle: AppLanguage.bundle)
}
