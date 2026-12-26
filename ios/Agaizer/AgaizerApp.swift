import SwiftUI

@main
struct AgaizerApp: App {
    @State private var fleet = Fleet()

    var body: some Scene {
        WindowGroup {
            ContentView(fleet: fleet)
                .onOpenURL { url in
                    fleet.openURL(url)
                }
        }
    }
}
