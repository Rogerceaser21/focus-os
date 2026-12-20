import Foundation

/// Universal links (build 6): the Claude Home Screen widget opens
/// https://focusos.tech/home?record=1 and /home?braindump=1. iOS hands such a
/// link to this app (Associated Domains + the site's apple-app-site-association
/// file), and the app shows the same path inside its own channel.
enum ShellLinks {
    /// Hosts whose links this app opens. Keep in step with the entitlement.
    static let linkHosts: Set<String> = ["focusos.tech", "www.focusos.tech"]

    /// Paths the app accepts from a link. Anything else opens the start page.
    static let allowedPaths: Set<String> = ["/home", "/app"]

    /// Map an incoming link onto the app's own channel.
    /// https://focusos.tech/home?record=1 + https://rogerceaser21.github.io/focus-os/
    /// gives https://rogerceaser21.github.io/focus-os/home?record=1.
    /// Returns nil for a link this app does not handle.
    static func target(for link: URL, base: URL) -> URL? {
        guard let comps = URLComponents(url: link, resolvingAgainstBaseURL: false),
              comps.scheme?.lowercased() == "https",
              let host = comps.host?.lowercased(), linkHosts.contains(host) else { return nil }
        var path = comps.path
        if path.count > 1, path.hasSuffix("/") { path.removeLast() }
        guard var out = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        var basePath = out.path
        if !basePath.hasSuffix("/") { basePath += "/" }
        if allowedPaths.contains(path) {
            out.path = basePath + String(path.dropFirst())
            out.percentEncodedQuery = comps.percentEncodedQuery
        } else {
            out.path = basePath
            out.percentEncodedQuery = nil
        }
        out.fragment = nil
        return out.url
    }

    /// JavaScript that moves an already-loaded single-page app to `url`
    /// without a page reload (React Router follows popstate), so a meeting
    /// that records right now keeps recording. Nil when `url` is not on the
    /// page's own origin and path base.
    static func inPageNavigation(to url: URL, current: URL?, base: URL) -> String? {
        guard let current,
              current.scheme == url.scheme, current.host == url.host, current.port == url.port,
              current.path.hasPrefix(base.path), url.path.hasPrefix(base.path) else { return nil }
        var rel = url.path
        if let q = url.query, !q.isEmpty { rel += "?" + q }
        guard let data = try? JSONSerialization.data(withJSONObject: [rel]),
              let arr = String(data: data, encoding: .utf8) else { return nil }
        return "(function(p){window.history.pushState(null,'',p);window.dispatchEvent(new PopStateEvent('popstate',{state:null}));})(\(arr)[0]);"
    }
}
