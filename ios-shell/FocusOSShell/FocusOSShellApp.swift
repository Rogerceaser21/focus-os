import SwiftUI

@main
struct FocusOSShellApp: App {
    init() {
        // Repair recording files left by a killed app; the web asks for them on "ready".
        NativeRecorder.shared.recoverOnLaunch()
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}

struct ContentView: View {
    @StateObject private var model = ShellModel()

    var body: some View {
        ShellWebView(model: model)
            .ignoresSafeArea() // edge-to-edge: the web app owns the safe areas via env()
            .statusBarHidden(false)
            // Universal links from focusos.tech (the Claude Home Screen widget).
            .onOpenURL { url in model.open(link: url) }
            .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                if let url = activity.webpageURL { model.open(link: url) }
            }
            #if DEBUG
            // Test rig only: `-FOSOpenLink <url>` acts as if iOS handed over that link.
            .onAppear {
                if let raw = UserDefaults.standard.string(forKey: "FOSOpenLink"), let url = URL(string: raw) {
                    model.open(link: url)
                }
            }
            #endif
            .overlay(alignment: .center) {
                if let error = model.loadError {
                    OfflineView(message: error) { model.retry() }
                }
            }
    }
}

/// Shown instead of WKWebView's white error page when the remote origin
/// is unreachable (remote-URL shells have no offline story by design).
struct OfflineView: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "wifi.slash")
                .font(.system(size: 40, weight: .light))
                .foregroundStyle(.secondary)
            Text("Focus OS needs a connection")
                .font(.headline)
            Text(message)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 32)
            Button("Try again", action: retry)
                .buttonStyle(.borderedProminent)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.background)
    }
}
