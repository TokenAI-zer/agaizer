import SwiftUI

@main
struct AgaizerApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            ContentView(model: model)
                .onOpenURL { url in
                    model.openURL(url)
                }
        }
    }
}
