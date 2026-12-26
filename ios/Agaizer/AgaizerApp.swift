import SwiftUI

@main
struct AgaizerApp: App {
    @State private var fleet = Fleet()
    @State private var appLock = AppLock()

    var body: some Scene {
        WindowGroup {
            ContentView(fleet: fleet, appLock: appLock)
                .onOpenURL { url in
                    fleet.openURL(url)
                }
        }
    }
}
