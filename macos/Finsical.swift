import Cocoa
import UniformTypeIdentifiers
import WebKit

/// Serves the bundled web app (Resources/web/) on the `finsical` scheme so
/// fetch() works uniformly — including the optional bundled pack/ folder.
final class WebHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "finsical"
    private static let mime: [String: String] = [
        "html": "text/html", "js": "text/javascript", "json": "application/json",
        "png": "image/png", "svg": "image/svg+xml", "css": "text/css",
        "wasm": "application/wasm", "bin": "application/octet-stream",
    ]

    /// The bundled file a request path names, or nil when the path
    /// would climb out of the web root. Containment is decided on the
    /// path's own components, never by comparing standardized paths:
    /// standardizing drops a leading /private only when the shorter
    /// path exists, so in an app run from /private/var/folders/... (App
    /// Translocation, when it's opened where it was unzipped) every file
    /// failed the old prefix check against the unstandardized root, and
    /// the tank never loaded. `urlPath` is already percent-decoded.
    static func resolve(_ urlPath: String, in root: URL) -> URL? {
        var path = urlPath
        if path.isEmpty || path.hasSuffix("/") { path += "index.html" }
        let parts = path.split(separator: "/")
        if parts.isEmpty || parts.contains(where: { $0 == ".." }) {
            return nil
        }
        return parts.reduce(root) { $0.appendingPathComponent(String($1)) }
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.scheme == WebHandler.scheme,
              let root = Bundle.main.resourceURL?.appendingPathComponent("web") else {
            task.didFailWithError(URLError(.unsupportedURL))
            return
        }
        // Stay inside the web root.
        guard let file = WebHandler.resolve(url.path, in: root) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        do {
            let data = try Data(contentsOf: file)
            let ext = file.pathExtension.lowercased()
            let mime = WebHandler.mime[ext] ?? "application/octet-stream"
            // Bundled files change between builds — no-store so a cached
            // response can't resurrect an old page after a rebuild. The
            // charset keeps the utf-8 declaration the plain URLResponse
            // used to carry.
            let text = mime.hasPrefix("text/") || mime == "image/svg+xml"
                || mime == "application/json"
            let type = text ? mime + "; charset=utf-8" : mime
            guard let res = HTTPURLResponse(
                url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": type,
                               "Content-Length": String(data.count),
                               "Cache-Control": "no-store"]) else {
                task.didFailWithError(URLError(.badServerResponse))
                return
            }
            task.didReceive(res)
            task.didReceive(data)
            task.didFinish()
        } catch let err as CocoaError where err.code == .fileReadNoSuchFile {
            // A missing file answers 404, as a web server would: fetch()
            // sees the status (the page takes a missing bundled pack as
            // normal) instead of failing with a network error.
            guard let res = HTTPURLResponse(
                url: url, statusCode: 404, httpVersion: "HTTP/1.1",
                headerFields: ["Content-Length": "0",
                               "Cache-Control": "no-store"]) else {
                task.didFailWithError(err)
                return
            }
            task.didReceive(res)
            task.didFinish()
        } catch {
            task.didFailWithError(error)
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// Thin strip at the top edge that drags the window. The traffic-light
/// buttons render above it (titlebar layer), so they stay clickable.
final class DragStrip: NSView {
    /// A press on the inactive tank moves it at once (see TankWebView).
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
        event?.type == .leftMouseDown
    }

    override func mouseDown(with event: NSEvent) {
        window?.performDrag(with: event)
        // Dragging leaves first responder off the webview (bare keys
        // like F/C would go dead) — hand it back to the page.
        window?.makeFirstResponder(superview)
    }
}

/// The tank floats over other apps, so most clicks on it arrive while
/// Finsical is inactive. WebKit would spend that first click on
/// activating the app alone; take a left press so it feeds or taps.
/// Other buttons just activate.
final class TankWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
        event?.type == .leftMouseDown
    }
}

/// The tank's window. AppKit constrains a titled window's frame as it
/// is ordered on screen, pushing the top edge back under the menu bar
/// or onto the display the window mostly covers. At launch that moved
/// a tank the user had parked partly offscreen, so the restore turns
/// the constraint off until the window is up. Drags stay constrained.
final class TankWindow: NSWindow {
    private var keepsFrame = false

    /// Runs `body` with the constraint off, so frames it sets stay put.
    func keepingFrame(_ body: () -> Void) {
        keepsFrame = true
        defer { keepsFrame = false }
        body()
    }

    override func constrainFrameRect(_ frameRect: NSRect,
                                     to screen: NSScreen?) -> NSRect {
        keepsFrame ? frameRect : super.constrainFrameRect(frameRect, to: screen)
    }
}

/// `--smoke-test`: print the verdict as one JSON line for CI (error
/// text can hold quotes, so it is serialized, not interpolated) and exit.
private func smokeExit(_ report: [String: String], _ code: Int32) -> Never {
    // A fixed line keeps the output valid JSON should serialization
    // ever fail; the exit code still carries the verdict.
    let fallback = #"{"smoke":"unserializable report"}"#
    let json = try? JSONSerialization.data(withJSONObject: report,
                                           options: [.sortedKeys])
    print(json.map { String(decoding: $0, as: UTF8.self) } ?? fallback)
    exit(code)
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKUIDelegate,
                         WKNavigationDelegate, WKScriptMessageHandler,
                         NSWindowDelegate, NSMenuItemValidation {
    private var window: TankWindow!
    private var webView: WKWebView!
    /// The tank page's first load: its failure means nothing will show.
    private var tankLoad: WKNavigation?
    /// `--smoke-test`: load the tank, check the page came up, print one
    /// line and exit (0 ok, 1 page broken, 2 load failed, 3 timed out).
    /// CI runs it from /Applications and from /private/tmp.
    private let smokeTest =
        ProcessInfo.processInfo.arguments.contains("--smoke-test")
    /// Saved window frames, under the keys Finsical has always used.
    private let frames = OsmiumFrameStore(prefix: "FinsicalFrame.")
    /// The client windows (Preferences, Tank Overview, Import Add-ons,
    /// Tank Stats) are Osmium UI windows: borderless, drawn entirely by
    /// their pages, whose boxes post window ops to the host's "osmium"
    /// message handler.
    private lazy var host = OsmiumWindowHost(
        frames: frames,
        configuration: { [unowned self] in self.makeWebConfig() },
        prepare: { [unowned self] v in
            v.uiDelegate = self
            v.navigationDelegate = self
        })
    private lazy var prefs = host.add(OsmiumWindowSpec(
        url: page("prefs.html"), title: "Preferences",
        frameKey: "FinsicalPrefs", size: NSSize(width: 565, height: 518)))
    private lazy var overview = host.add(OsmiumWindowSpec(
        url: page("overview.html"), title: "Tank Overview",
        frameKey: "FinsicalOverview", size: NSSize(width: 521, height: 381),
        minSize: NSSize(width: 361, height: 201)))
    private lazy var addons = host.add(OsmiumWindowSpec(
        url: page("addons.html"), title: "Import Add-ons",
        frameKey: "FinsicalAddons", size: NSSize(width: 621, height: 441),
        minSize: NSSize(width: 441, height: 301)))
    /// The stats page clips rather than scrolls (Mac OS 8 windows
    /// without scroll bars), so its minimum keeps every tab's fields,
    /// two care hints and the Keeping controls visible. Its frame key
    /// changed when the readings moved onto tabs: frames saved before
    /// were at least 560 points tall, sized for one long pane.
    private lazy var stats = host.add(OsmiumWindowSpec(
        url: page("stats.html"), title: "Tank Stats",
        frameKey: "FinsicalStatsTabs", size: NSSize(width: 380, height: 330),
        minSize: NSSize(width: 340, height: 330)))

    private func page(_ name: String) -> URL {
        URL(string: "\(WebHandler.scheme)://app/\(name)")!
    }

    private func makeWebConfig() -> WKWebViewConfiguration {
        let config = WKWebViewConfiguration()
        // A launch check must never advance or replace the keeper's tank.
        if smokeTest { config.websiteDataStore = .nonPersistent() }
        // Menu actions run via evaluateJavaScript and do not grant the
        // page a user activation; without this, AudioContext.resume()
        // from Tank ▸ Feed Fish on a fresh window stays rejected.
        // Exempt audio only — video still requires a user gesture.
        config.mediaTypesRequiringUserActionForPlayback = [.video]
        config.setURLSchemeHandler(WebHandler(), forURLScheme: WebHandler.scheme)
        // "finsical" posts are relayed to the sibling webview (bus.ts).
        config.userContentController.add(self, name: "finsical")
        return config
    }

    @objc func openPrefs() { showClient(prefs) }
    @objc func openOverview() { showClient(overview) }
    @objc func openImport() { showClient(addons) }
    @objc func openStats() { showClient(stats) }

    /// Space between the tank and a client window placed beside it.
    private let clientGap: CGFloat = 12

    /// Open a client window where it can be seen. Osmium windows are
    /// normal level, and one can never order above the floating tank,
    /// so it takes the tank's level. It comes to the current Space
    /// (and over a full-screen app) instead of pulling the user back
    /// to the Space it was first opened on. Its first open, with no
    /// saved frame, would center it under the tank: it goes beside the
    /// tank instead. Not hidesOnDeactivate: Import Add-ons must stay up
    /// while Finder is active for file drags, and the bus relay skips
    /// hidden windows.
    private func showClient(_ hw: OsmiumHostedWindow) {
        let fresh = hw.window == nil
            && frames.frame(for: hw.spec.frameKey) == nil
        host.show(hw)
        guard let w = hw.window else { return }
        w.level = window.level
        // Off the normal level a window drops out of Cycle Through
        // Windows (Cmd-`) unless it opts in, as the floating tank does.
        w.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary,
                                .participatesInCycle]
        // A saved frame that leaves only the window's lower half on a
        // screen (parked on a display unplugged since) restores with
        // its title bar off-screen, and a client window drags by the
        // title bar only — so clients get their own rule (below), not
        // the tank's whole-frame one (restoreTankFrame; the case drags
        // from anywhere). host.show above has already expanded a
        // window folded to its title bar, so w.frame is full height.
        if fresh || !AppDelegate.grabbableClient(w.frame),
           let vis = (window.screen ?? NSScreen.main)?.visibleFrame {
            w.setFrameTopLeftPoint(AppDelegate.besideTank(
                window.frame, size: w.frame.size, visible: vis,
                gap: clientGap))
        }
        // Again, so the new level and Space behavior take effect.
        w.makeKeyAndOrderFront(nil)
    }

    /// Top-left corner for a window of `size` beside `tank`, top edges
    /// aligned: to its right when that fits in `visible`, else to its
    /// left, then clamped into `visible` (AppKit doesn't constrain
    /// borderless windows).
    private static func besideTank(_ tank: NSRect, size: NSSize,
                                   visible: NSRect, gap: CGFloat) -> NSPoint {
        var x = tank.maxX + gap
        if x + size.width > visible.maxX { x = tank.minX - gap - size.width }
        x = max(visible.minX, min(x, visible.maxX - size.width))
        let top = min(visible.maxY, max(tank.maxY, visible.minY + size.height))
        return NSPoint(x: x, y: top)
    }

    /// Whether `f` shows a patch big enough to see and grab on some
    /// screen (the case drags from anywhere, but 44 pt is the drag
    /// strip twice over). OsmiumFrameStore.restore accepts any 1 pt
    /// edge overlap, which strands a window parked 99 % off a
    /// now-smaller or unplugged display as an unreachable sliver.
    private static func grabbable(_ f: NSRect) -> Bool {
        NSScreen.screens.contains {
            let i = $0.visibleFrame.intersection(f)
            return i.width >= 64 && i.height >= 44
        }
    }

    /// A client window's title-bar height: the page's 22 px collapsed
    /// window plus the shell's 1 pt shadow (Osmium's shadedH). A
    /// windowshaded window is exactly this tall.
    private static let clientTitleBar: CGFloat = 23

    /// Whether `f` shows a grabbable piece of its title bar on some
    /// screen: the top min(23, height) points must lie fully inside a
    /// screen's visible frame (whole strip height, not a cut sliver)
    /// and be at least 64 pt wide there. Same rule as the Linux
    /// shell's client_grabbable_on_any. Client windows drag by their
    /// title bar, so anything less strands an unmovable window.
    private static func grabbableClient(_ f: NSRect) -> Bool {
        let barH = min(clientTitleBar, f.height)
        let strip = NSRect(x: f.minX, y: f.maxY - barH,
                           width: f.width, height: barH)
        return NSScreen.screens.contains {
            let i = $0.visibleFrame.intersection(strip)
            return i.width >= 64 && i.height >= barH
        }
    }

    /// Apply the saved tank frame, or center.
    private func restoreTankFrame() {
        let key = "FinsicalTank"
        guard let f = frames.frame(for: key), AppDelegate.grabbable(f)
        else { window.center(); return }
        window.setFrame(f, display: false)
    }

    /// The tank window's shape follows the selected machine case.
    /// Applied only when the id changes — state pushes every ~2s.
    private var machineId = ""
    private var machineVbW: CGFloat = 0
    private var machineVbH: CGFloat = 0
    private var machineShape: [(rect: CGRect, radius: CGFloat)] = []
    /// Tank ▸ Pause/Resume — title tracks the tank's paused flag (the
    /// page owns state; the menu is a mirror of `postState` + ⌘P).
    private var pauseMenuItem: NSMenuItem?

    func setPauseMenuItem(_ item: NSMenuItem) {
        pauseMenuItem = item
    }

    private func syncPauseMenu(paused: Bool) {
        pauseMenuItem?.title = paused ? "Resume Simulation" : "Pause Simulation"
    }
    private var machineMaskImage: CGImage?
    /// The drag strip's height constraint — applyMachine shrinks it
    /// for the Bare tank, where a 22 pt strip covers the feed zone.
    private var stripHeight: NSLayoutConstraint?
    /// Smallest tank window, as a fraction of the machine's viewBox
    /// (1 pt per viewBox unit). A quarter lets the tank shrink to a
    /// desk-corner ornament (Plus: 205x265 pt; Bare: 80x50 pt).
    private static let tankMinScale: CGFloat = 0.25
    /// Full-height drag strip, and the slimmer one for the Bare case —
    /// 22 pt would cover most of its feed zone.
    private static let stripHeightFull: CGFloat = 22
    private static let stripHeightBare: CGFloat = 8
    /// The swap resize pins to the top edge, so a taller machine can
    /// push the bottom under the Dock or off the display — keep the
    /// whole window inside the screen's visible frame.
    private func clampToVisible(_ f: NSRect) -> NSRect {
        guard let vis = (window.screen ?? NSScreen.main)?.visibleFrame
        else { return f }
        var r = f
        r.origin.x = r.width >= vis.width ? vis.minX
            : max(vis.minX, min(r.minX, vis.maxX - r.width))
        r.origin.y = r.height >= vis.height ? vis.minY
            : max(vis.minY, min(r.minY, vis.maxY - r.height))
        return r
    }
    private func applyMachine(id: String, w: CGFloat, h: CGFloat,
                              shape: [(CGRect, CGFloat)],
                              maskPath: String?, hole: CGRect?) {
        guard id != machineId, w > 0, h > 0 else { return }
        let old = machineVbW
        let sameSize = w == machineVbW && h == machineVbH
        machineId = id
        // On the Bare tank a 22 pt strip is most of the feed zone —
        // the case edges still drag, so a thin strip is enough.
        stripHeight?.constant = id == "bare" || id.hasPrefix("zen-")
            ? Self.stripHeightBare : Self.stripHeightFull
        machineVbW = w
        machineVbH = h
        machineShape = shape
        // Image cases: the art's own alpha is the silhouette — pixel-
        // exact, including anti-aliased edges. Shape stays as fallback.
        machineMaskImage = loadMaskImage(maskPath, hole: hole)
        webView.layer?.mask = nil  // drop a stale mask's layer type
        syncMask()
        // A Zen toggle changes only the silhouette. Recomputing the
        // height from a rounded width can move the window by two points.
        if sameSize { return }
        window.contentAspectRatio = NSSize(width: w, height: h)
        window.contentMinSize = NSSize(width: w * Self.tankMinScale,
                                       height: h * Self.tankMinScale)
        if old <= 0 {
            // First apply: the launch frame is 320×200-aspect but the
            // machine's isn't — snap the frame to the case outline so
            // the bezel doesn't letterbox inside dead glass until the
            // user happens to resize.
            let f = window.frame
            let nw = f.height * w / h
            window.setFrame(clampToVisible(
                NSRect(x: f.midX - nw / 2, y: f.minY,
                       width: nw, height: f.height)),
                display: true, animate: false)
            return
        }
        // Keep the screen the same size across a case swap — scale the
        // window by the viewBox ratio, pinned to the top edge. The page
        // is full-bleed (fullSizeContentView), so frame == content.
        let f = window.frame
        let nw = f.width * (w / old)
        let nh = nw * h / w
        window.setFrame(clampToVisible(
            NSRect(x: f.minX, y: f.maxY - nh, width: nw, height: nh)),
            display: true, animate: true)
    }

    /// Load a mask image shipped under Resources/web/ — the raster
    /// case art. Returns nil for vector machines or missing assets.
    /// `hole` is the screen aperture in viewBox units: the art cuts it
    /// out transparent, which as a mask would punch a real hole in the
    /// window — the aquarium lives there, so it gets filled back in.
    /// The flood fill below backs the rect up: the measured aperture can
    /// lag the art's translucent rim by a few px, and anything that
    /// can't reach the image edge through clear pixels is interior.
    private func loadMaskImage(_ rel: String?, hole: CGRect?) -> CGImage? {
        guard let rel, !rel.isEmpty, !rel.contains(".."),
              let root = Bundle.main.resourceURL?
                .appendingPathComponent("web"),
              let img = NSImage(
                contentsOf: root.appendingPathComponent(rel))
        else {
            // Otherwise a missing asset degrades to a silent plain
            // rectangle — say so.
            if let rel { NSLog("mask image failed to load: %@", rel) }
            return nil
        }
        guard let base = img.cgImage(forProposedRect: nil, context: nil,
                                     hints: nil) else { return nil }
        guard let ctx = CGContext(
                data: nil, width: base.width, height: base.height,
                bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo:
                  CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return base }
        // Bake the fill into the mask once, at image resolution —
        // cheaper than re-sublayering on every resize. CG image space
        // is y-up; hole arrives top-down.
        let iw = CGFloat(base.width), ih = CGFloat(base.height)
        let kx = iw / machineVbW, ky = ih / machineVbH
        ctx.draw(base, in: CGRect(x: 0, y: 0, width: iw, height: ih))
        ctx.setFillColor(NSColor.black.cgColor) // alpha 1 = masked in
        if let hole {
            ctx.fill(CGRect(x: hole.minX * kx,
                            y: ih - hole.maxY * ky,
                            width: hole.width * kx,
                            height: hole.height * ky))
        }
        // The measured rect can lag the art's real glass rim by a few px,
        // leaving a sliver of see-through window inside the bezel. Back it
        // up: every pixel that cannot reach the image edge through clearly
        // transparent (alpha < 250) pixels is interior — glass, translucent
        // rim, enclosed gaps — and gets masked in. Edge-connected gaps
        // (handle recess, space between feet) stay transparent.
        if let raw = ctx.data {
            let w = base.width, h = base.height, bpr = ctx.bytesPerRow
            let buf = raw.assumingMemoryBound(to: UInt8.self)
            // Alpha sits last in the 32-bit pixel for premultipliedLast
            // at default order and premultipliedFirst at little-endian;
            // the crossed combinations put it first.
            let info = ctx.bitmapInfo.rawValue
            let alphaInfo = CGImageAlphaInfo(
                rawValue: info & CGBitmapInfo.alphaInfoMask.rawValue)
            let first = alphaInfo == .premultipliedFirst
                || alphaInfo == .first
            let little = info & CGBitmapInfo.byteOrderMask.rawValue
                == CGBitmapInfo.byteOrder32Little.rawValue
            let alphaOff = first == little ? 3 : 0
            var seen = [Bool](repeating: false, count: w * h)
            var stack: [Int] = []
            func seed(_ x: Int, _ y: Int) {
                let i = y * w + x
                guard !seen[i],
                      buf[y * bpr + x * 4 + alphaOff] < 250 else { return }
                seen[i] = true
                stack.append(i)
            }
            for x in 0 ..< w { seed(x, 0); seed(x, h - 1) }
            for y in 0 ..< h { seed(0, y); seed(w - 1, y) }
            while let i = stack.popLast() {
                let x = i % w, y = i / w
                if x > 0 { seed(x - 1, y) }
                if x < w - 1 { seed(x + 1, y) }
                if y > 0 { seed(x, y - 1) }
                if y < h - 1 { seed(x, y + 1) }
            }
            for i in 0 ..< w * h where !seen[i] {
                buf[(i / w) * bpr + (i % w) * 4 + alphaOff] = 255
            }
        }
        return ctx.makeImage() ?? base
    }

    /// Clip the window's content to the case silhouette: the raster
    /// case's own alpha when an image mask is set, else a union of
    /// rounded rects in viewBox units as a CAShapeLayer mask on the
    /// webview's layer. Either way, even if the webview's background
    /// ever paints (drawsBackground not honored), only the bezel shape
    /// can show. Scales with the viewBox like the art does.
    private func syncMask() {
        guard machineVbW > 0, let layer = webView.layer else { return }
        // A layer's space follows the view's isFlipped, which AppKit
        // mirrors into isGeometryFlipped for layer-backed views.
        let flipped = layer.isGeometryFlipped
        if let img = machineMaskImage {
            // Raster silhouette: the image's alpha channel is the mask
            // (loadMaskImage already baked the screen aperture back in).
            let mask = layer.mask is CAShapeLayer || layer.mask == nil
                ? CALayer() : layer.mask!
            mask.frame = CGRect(origin: .zero, size: layer.bounds.size)
            mask.isGeometryFlipped = flipped
            mask.contents = img
            mask.contentsGravity = .resize
            layer.mask = mask
            window.invalidateShadow() // the silhouette is the shadow
            return
        }
        let s = webView.frame.width / machineVbW
        guard s > 0, !machineShape.isEmpty else {
            layer.mask = nil
            window.invalidateShadow()
            return
        }
        let path = CGMutablePath()
        for (rect, r) in machineShape {
            let ly = flipped ? rect.minY : machineVbH - rect.maxY
            path.addRoundedRect(
                in: CGRect(x: rect.minX * s, y: ly * s,
                           width: rect.width * s,
                           height: rect.height * s),
                cornerWidth: r * s, cornerHeight: r * s)
        }
        // Reuse the mask layer — syncMask runs every resize tick.
        let mask = layer.mask as? CAShapeLayer ?? CAShapeLayer()
        mask.frame = CGRect(origin: .zero, size: layer.bounds.size)
        // A shape-layer path rasterizes — without this it renders at
        // 1x and jaggies on Retina.
        mask.contentsScale = window.backingScaleFactor
        mask.path = path
        layer.mask = mask
        window.invalidateShadow() // the silhouette is the shadow's shape
    }

    // Every move and resize rewrites the tank's saved frame, so the
    // value on disk is always where the user last left it. (The client
    // windows' frames are the host's.)
    func windowDidMove(_ note: Notification) {
        if note.object as? NSWindow === window {
            frames.save(window.frame, key: "FinsicalTank")
        }
    }

    func windowDidResize(_ note: Notification) {
        guard note.object as? NSWindow === window else { return }
        syncMask()
        frames.save(window.frame, key: "FinsicalTank")
    }

    // Any backing-scale change — a move between displays (committed
    // after the screen-change notification) or a same-display density
    // change — fires this, not always a resize. Re-rasterize the mask.
    func windowDidChangeBackingProperties(_ note: Notification) {
        if note.object as? NSWindow === window { syncMask() }
    }

    /// Bus relay: posts from a client window (Preferences, Tank
    /// Overview, Import Add-ons, Tank Stats) go to the tank page, which
    /// owns all state; the tank's posts fan out to every open client
    /// window (web/bus.ts registers window.__bus).
    func userContentController(_ ucc: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        // The client windows' chrome goes to the Osmium host on its own
        // message handler; only the tank's case drag comes this way.
        if let body = message.body as? [String: Any] {
            // A press on the tank's case moves the tank window.
            if body["op"] as? String == "dragWindow",
               message.webView === webView {
                OsmiumWindowHost.drag(window, firstResponder: webView)
                return
            }
            // WKWebView ignores <a download>: Take a Picture posts the
            // PNG over the bus for a real NSSavePanel instead, and
            // Export Tank the saved-tank JSON.
            if body["op"] as? String == "savePicture",
               message.webView === webView,
               let name = body["name"] as? String,
               let png = body["png"] as? String {
                savePicturePng(png, suggestedName: name)
                return
            }
            if body["op"] as? String == "saveTank",
               message.webView === webView,
               let name = body["name"] as? String,
               let json = body["json"] as? String {
                saveTankJson(json, suggestedName: name)
                return
            }
            // The crash page's Export button. The shell reads the save
            // itself — the crashed page cannot be trusted to run — then
            // offers a real save panel.
            if body["op"] as? String == "exportSavedTank",
               message.webView === webView {
                exportSavedTank()
                return
            }
            // Tank state carries the Tank menu's live toggles and the
            // machine's viewBox aspect. Falls through: clients still
            // need the push.
            if body["op"] as? String == "state",
               message.webView === webView {
                // CRT (off and unavailable without GL), lamp, sound and
                // pause, for the checkmarks and the pause title.
                if let crt = body["crt"] as? [String: Any] {
                    crtOn = crt["on"] as? Bool == true
                    crtAvailable = crt["available"] as? Bool == true
                }
                if let lighting = body["lighting"] as? [String: Any] {
                    lampOn = lighting["lamp"] as? Bool != false
                }
                if let sound = body["sound"] as? [String: Any] {
                    soundMuted = sound["muted"] as? Bool == true
                }
                if let p = body["paused"] as? Bool {
                    syncPauseMenu(paused: p)
                }
                if let af = body["autoFeed"] as? Bool {
                    autoFeedOn = af
                }
                hasOldBackdrop = body["hasOldBackdrop"] as? Bool ?? false
                if let n = body["names"] as? Bool {
                    namesOn = n
                }
                if let a = body["arrange"] as? Bool {
                    arrangeOn = a
                }
                // Retune the frame to the case outline.
                if let mc = body["machine"] as? [String: Any],
                   let mid = mc["id"] as? String,
                   let mw = (mc["w"] as? NSNumber)?.doubleValue,
                   let mh = (mc["h"] as? NSNumber)?.doubleValue {
                    var shape: [(CGRect, CGFloat)] = []
                    if let raw = mc["shape"] as? [[String: Any]] {
                        shape = raw.compactMap { e in
                            guard let x = (e["x"] as? NSNumber)?.doubleValue,
                                  let y = (e["y"] as? NSNumber)?.doubleValue,
                                  let w = (e["w"] as? NSNumber)?.doubleValue,
                                  let h = (e["h"] as? NSNumber)?.doubleValue
                            else { return nil }
                            let r = (e["r"] as? NSNumber)?.doubleValue ?? 0
                            return (CGRect(x: x, y: y, width: w, height: h),
                                    CGFloat(r))
                        }
                    }
                    var hole: CGRect?
                    if let hd = mc["hole"] as? [String: Any],
                       let hx = (hd["x"] as? NSNumber)?.doubleValue,
                       let hy = (hd["y"] as? NSNumber)?.doubleValue,
                       let hw = (hd["w"] as? NSNumber)?.doubleValue,
                       let hh = (hd["h"] as? NSNumber)?.doubleValue {
                        hole = CGRect(x: hx, y: hy,
                                      width: hw, height: hh)
                    }
                    applyMachine(id: mid, w: CGFloat(mw), h: CGFloat(mh),
                                 shape: shape,
                                 maskPath: mc["mask"] as? String, hole: hole)
                }
            }
        }
        guard let data = try? JSONSerialization.data(
                  withJSONObject: message.body),
              let text = String(data: data, encoding: .utf8) else { return }
        // Closed windows keep their webview alive (reopen reuses it)
        // but have no need for pushes — skip them until they're shown.
        let open = host.windows.filter { $0.webView?.window?.isVisible == true }
        let dests: [WKWebView] = message.webView === webView
            ? open.compactMap { $0.webView }
            : [webView]
        if dests.isEmpty { return } // no client windows open
        // __bus is only registered once the page's script ran — surface
        // drops instead of silently losing the message.
        // U+2028/29 are legal raw inside JSON strings but terminate JS
        // source lines — escape them so the splice stays parseable.
        let js = text.replacingOccurrences(of: "\u{2028}", with: "\\u2028")
                     .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
        for dest in dests {
            let name = dest === webView ? "tank"
                : host.hosted(for: dest)?.spec.title ?? "client"
            dest.evaluateJavaScript(
                "window.__bus ? (window.__bus(\(js)), undefined) : 'dropped'") {
                result, error in
                if let error {
                    NSLog("Finsical: bus relay to \(name) failed: \(error.localizedDescription)")
                } else if result as? String == "dropped" {
                    NSLog("Finsical: bus relay to \(name) dropped — destination page not ready")
                }
            }
        }
    }

    /// The tank has no close action, so Cmd-W meant for a client window
    /// can't quit the toy; should it close some other way, quit rather
    /// than leave the app running without its tank.
    func windowWillClose(_ note: Notification) {
        if note.object as? NSWindow === window { NSApp.terminate(nil) }
    }

    /// Run `window.finsical.<name>()` in the tank. The page owns the
    /// action; `onReply` reads the call's return value — the toggles
    /// return their new flag, so a menu checkmark is right at once
    /// instead of waiting for the next state push. A missing bridge or
    /// webview only logs: there is nothing to act on yet.
    private func callTank(_ name: String, onReply: ((Any?) -> Void)? = nil) {
        guard let webView else {
            NSLog("Finsical: \(name) skipped — webView unavailable")
            return
        }
        let js = "window.finsical?.\(name) ? window.finsical.\(name)()" +
                 " : (() => { throw new Error('window.finsical.\(name) missing') })()"
        webView.evaluateJavaScript(js) { result, error in
            if let error {
                NSLog("Finsical: \(name) JS failed: \(error.localizedDescription)")
                return
            }
            onReply?(result)
        }
    }

    @objc func feedFish() { callTank("feedFish") }

    @objc func changeWater() { callTank("changeWater") }

    @objc func toggleCrt() {
        callTank("toggleCrt") { result in
            if let on = result as? Bool { self.crtOn = on }
        }
    }

    /// Largest Export Tank payload the shell writes out: the page
    /// refuses to import more than 5 MB, so this only stops a runaway
    /// post from filling the heap.
    private static let maxTankExportBytes = 8 * 1024 * 1024

    /// Set while a save panel (Take a Picture, Export Tank) is up —
    /// repeated menu clicks must not stack overlapping NSSavePanels.
    private var savePanelOpen = false

    /// Take a Picture's save: decode the base64 PNG the page posted and
    /// offer it to a real save panel (WKWebView ignores <a download>).
    private func savePicturePng(_ base64: String, suggestedName: String) {
        guard let data = Data(base64Encoded: base64),
              data.starts(with: [0x89, 0x50, 0x4E, 0x47]) else {
            NSLog("Finsical: savePicture payload was not PNG data")
            return
        }
        guard !savePanelOpen else {
            NSLog("Finsical: savePicture dropped — a save panel is open")
            return
        }
        let panel = NSSavePanel()
        // The page names the file; strip any path parts anyway.
        panel.nameFieldStringValue =
            (suggestedName as NSString).lastPathComponent
        panel.allowedContentTypes = [.png]
        panel.canCreateDirectories = true
        savePanelOpen = true
        panel.begin { [self] response in
            savePanelOpen = false
            guard response == .OK, let url = panel.url else { return }
            do { try data.write(to: url, options: .atomic) }
            catch {
                NSLog("Finsical: Take a Picture save failed: "
                      + "\(error.localizedDescription)")
            }
        }
    }

    /// Tank ▸ Revert to…: the page opens its autosave sheet over the tank.
    @objc func revertTank() {
        let js = "window.finsical?.revertTank ? window.finsical.revertTank()" +
                 " : (() => { throw new Error('window.finsical.revertTank missing') })()"
        webView?.evaluateJavaScript(js) { _, error in
            if let error { NSLog("Finsical: revertTank JS failed: \(error.localizedDescription)") }
        }
    }


    /// A Finsical tank file (.fins): the app's own type, declared in
    /// Info.plist, so the save panel keeps the extension. JSON is the
    /// fallback for a system that has not registered the declaration.
    private static let tankFileType = UTType("ch.lkmc.Finsical.tank")
        ?? UTType(filenameExtension: "fins") ?? .json

    /// `text` as a JavaScript string literal: JSONSerialization's
    /// quoting, with U+2028/29 escaped as the bus relay escapes them.
    private static func jsStringLiteral(_ text: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [text]),
              let json = String(data: data, encoding: .utf8), json.count >= 2
        else { return "\"\"" }
        return String(json.dropFirst().dropLast())
            .replacingOccurrences(of: "\u{2028}", with: "\\u2028")
            .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
    }

    /// Export Tank's save: offer the page's saved-tank JSON to a real
    /// save panel as a .fins file. A failed write goes back to the page,
    /// which alerts the owner — a console log alone is easy to miss.
    private func saveTankJson(_ json: String, suggestedName: String) {
        guard json.utf8.count <= Self.maxTankExportBytes else {
            NSLog("Finsical: saveTank payload too large: "
                  + "\(json.utf8.count) bytes")
            return
        }
        guard !savePanelOpen else {
            NSLog("Finsical: saveTank dropped — a save panel is open")
            return
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue =
            (suggestedName as NSString).lastPathComponent
        panel.allowedContentTypes = [Self.tankFileType]
        panel.canCreateDirectories = true
        savePanelOpen = true
        panel.begin { [self] response in
            savePanelOpen = false
            guard response == .OK, let url = panel.url else { return }
            do { try Data(json.utf8).write(to: url, options: .atomic) }
            catch {
                NSLog("Finsical: Export Tank save failed: "
                      + "\(error.localizedDescription)")
                let reason = Self.jsStringLiteral(error.localizedDescription)
                webView?.evaluateJavaScript(
                    "window.finsical?.saveFailed ? window.finsical.saveFailed(\(reason))"
                    + " : (() => { throw new Error('window.finsical.saveFailed missing') })()"
                ) { _, jsError in
                    if let jsError {
                        NSLog("Finsical: saveFailed JS failed: "
                              + "\(jsError.localizedDescription)")
                    }
                }
            }
        }
    }

    /// The crash page's "Export the last saved tank": read the save from
    /// localStorage (the page now showing is the shell-served crash page,
    /// which is trustworthy enough to answer this one call) and offer it
    /// as a .fins file.
    private func exportSavedTank() {
        guard let webView else {
            NSLog("Finsical: exportSavedTank skipped — webView unavailable")
            return
        }
        webView.evaluateJavaScript(
            "localStorage.getItem('finsical:tank')") { result, error in
            if let error {
                NSLog("Finsical: exportSavedTank read failed: "
                      + "\(error.localizedDescription)")
                return
            }
            guard let json = result as? String else {
                NSLog("Finsical: no saved tank to export")
                return
            }
            self.saveTankFile(json)
        }
    }

    /// A saved tank as a .fins file via a real save panel. The write is
    /// atomic, so a failed write leaves no partial file.
    private func saveTankFile(_ json: String) {
        guard !savePanelOpen else {
            NSLog("Finsical: saveTankFile dropped — a save panel is open")
            return
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "finsical-tank.fins"
        panel.canCreateDirectories = true
        savePanelOpen = true
        panel.begin { [self] response in
            savePanelOpen = false
            guard response == .OK, let url = panel.url else { return }
            do { try Data(json.utf8).write(to: url, options: .atomic) }
            catch {
                NSAlert(error: error).runModal()
            }
        }
    }

    @objc func takePicture() { callTank("takePicture") }
    @objc func undoBackdrop() { callTank("undoBackdrop") }

    /// Tank ▸ Export Tank…: the page posts the saved-tank JSON over the
    /// bus (saveTank) for the save panel below. Tank ▸ Import Tank…:
    /// the page's own file input, which WKWebView answers with an open
    /// panel.
    @objc func exportTank() {
        let js = "window.finsical?.exportTank ? window.finsical.exportTank()" +
                 " : (() => { throw new Error('window.finsical.exportTank missing') })()"
        webView?.evaluateJavaScript(js) { _, error in
            if let error { NSLog("Finsical: exportTank JS failed: \(error.localizedDescription)") }
        }
    }

    @objc func importTank() {
        let js = "window.finsical?.importTank ? window.finsical.importTank()" +
                 " : (() => { throw new Error('window.finsical.importTank missing') })()"
        webView?.evaluateJavaScript(js) { _, error in
            if let error { NSLog("Finsical: importTank JS failed: \(error.localizedDescription)") }
        }
    }

    @objc func toggleLights() {
        callTank("toggleLights") { result in
            if let on = result as? Bool { self.lampOn = on }
        }
    }

    @objc func toggleMute() {
        callTank("toggleMute") { result in
            if let muted = result as? Bool { self.soundMuted = muted }
        }
    }

    /// Tank ▸ Auto-Feed. The page owns the switch; the bridge answers
    /// with the new state, so the checkmark is right before the next push.
    @objc func toggleAutoFeed() {
        let js = "window.finsical?.toggleAutoFeed ? window.finsical.toggleAutoFeed()" +
                 " : (() => { throw new Error('window.finsical.toggleAutoFeed missing') })()"
        webView?.evaluateJavaScript(js) { result, error in
            if let error {
                NSLog("Finsical: toggleAutoFeed JS failed: \(error.localizedDescription)")
                return
            }
            if let on = result as? Bool { self.autoFeedOn = on }
        }
    }

    @objc func toggleNames() {
        callTank("toggleNames") { result in
            if let on = result as? Bool { self.namesOn = on }
        }
    }

    @objc func toggleArrange() {
        callTank("toggleArrange") { result in
            if let on = result as? Bool { self.arrangeOn = on }
        }
    }

    @objc func togglePause() {
        callTank("togglePause") { result in
            // The reply is the new paused flag — sync the menu now so the
            // label is correct even if the state push races this handler.
            if let paused = result as? Bool {
                self.syncPauseMenu(paused: paused)
            } else {
                NSLog("Finsical: togglePause returned non-boolean result: \(String(describing: result))")
            }
        }
    }

    @objc func supportArchive() {
        if let url = URL(string: "https://archive.org/donate") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc func openHelp() {
        if let url = URL(string: "https://github.com/L-K-M/Finsical#readme") {
            NSWorkspace.shared.open(url)
        }
    }

    /// The standard About panel (name, icon and version come from
    /// Info.plist), with credits for what Finsical builds on.
    @objc func showAbout() {
        let para = NSMutableParagraphStyle()
        para.alignment = .center
        let credits = NSAttributedString(
            string: "Inspired by AquaZone by 9003 Inc., published by Mindscape.\n"
                + "Fish, plants and scenery add-ons from the Internet Archive.\n"
                + "Mac OS 8 windows by the Osmium UI library.",
            attributes: [
                .font: NSFont.systemFont(ofSize: NSFont.smallSystemFontSize),
                .foregroundColor: NSColor.labelColor,
                .paragraphStyle: para,
            ])
        NSApp.orderFrontStandardAboutPanel(options: [.credits: credits])
    }

    /// The tank's live CRT, lamp, sound and feeder state, from its last
    /// state push. Until the first push the CRT item stays disabled.
    private var autoFeedOn = false
    private var crtOn = false
    private var crtAvailable = false
    private var lampOn = true
    private var soundMuted = false
    private var hasOldBackdrop = false
    private var namesOn = false
    private var arrangeOn = false
    /// The tank page finished its first load, so window.finsical exists.
    private var tankReady = false

    /// UserDefaults keys for the tank's Window-menu toggles. Both
    /// default on, which is how the tank behaved before they existed.
    private enum WindowPref {
        static let float = "FinsicalFloat"
        static let allSpaces = "FinsicalAllSpaces"
    }

    @objc func toggleFloat() { togglePref(WindowPref.float) }
    @objc func toggleAllSpaces() { togglePref(WindowPref.allSpaces) }

    private func togglePref(_ key: String) {
        let defaults = UserDefaults.standard
        defaults.set(!defaults.bool(forKey: key), forKey: key)
        applyWindowPrefs()
    }

    /// Float Above Other Windows and Show on All Desktops, applied to
    /// the tank. Open client windows take the tank's level too: one
    /// left floating over a normal tank would cover every other app.
    private func applyWindowPrefs() {
        let defaults = UserDefaults.standard
        window.level = defaults.bool(forKey: WindowPref.float)
            ? .floating : .normal
        // Stay in the Cmd-` window cycle on every Space too — without
        // participatesInCycle the tank alone would drop out of it while
        // its client windows stay in.
        window.collectionBehavior = defaults.bool(forKey: WindowPref.allSpaces)
            ? [.canJoinAllSpaces, .fullScreenAuxiliary, .participatesInCycle]
            : [.managed, .participatesInCycle]
        // Client windows and lifted panels track the tank both ways —
        // an About left floating after Float turns off would cover
        // every other app.
        for w in NSApp.windows where w !== window && w.sheetParent == nil {
            w.level = window.level
        }
    }

    /// Checkmarks for the toggles. CRT Effect is disabled where the
    /// tank has no WebGL; the bridge-backed Tank items are disabled until
    /// the tank page has loaded (window.finsical must exist for them).
    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        let defaults = UserDefaults.standard
        switch menuItem.action {
        case #selector(toggleCrt):
            menuItem.state = crtOn ? .on : .off
            return tankReady && crtAvailable
        case #selector(toggleLights):
            menuItem.state = lampOn ? .on : .off
            return tankReady
        case #selector(toggleMute):
            menuItem.state = soundMuted ? .on : .off
            return tankReady
        case #selector(toggleAutoFeed):
            menuItem.state = autoFeedOn ? .on : .off
            return tankReady
        case #selector(undoBackdrop):
            return tankReady && hasOldBackdrop
        case #selector(toggleNames):
            menuItem.state = namesOn ? .on : .off
            return tankReady
        case #selector(toggleArrange):
            menuItem.state = arrangeOn ? .on : .off
            return tankReady
        case #selector(toggleFloat):
            menuItem.state = defaults.bool(forKey: WindowPref.float)
                ? .on : .off
        case #selector(toggleAllSpaces):
            menuItem.state = defaults.bool(forKey: WindowPref.allSpaces)
                ? .on : .off
        case #selector(feedFish), #selector(changeWater),
             #selector(takePicture), #selector(togglePause),
             #selector(exportTank), #selector(importTank), #selector(revertTank):
            return tankReady
        default:
            break
        }
        return true
    }

    /// Keep the aquarium on screen: hand any top-level http(s) navigation
    /// to the default browser instead of replacing the app's content.
    /// The handler's type matches WKNavigationDelegate's exactly: in
    /// Swift 6 a near miss is only a warning, and WebKit would never
    /// call this method.
    func webView(_ webView: WKWebView,
                 decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable
                     (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame?.isMainFrame == true,
           let url = action.request.url,
           url.scheme == "http" || url.scheme == "https" {
            if !NSWorkspace.shared.open(url) {
                NSLog("Finsical: failed to hand off URL to browser: %@",
                      url.absoluteString)
            }
            decisionHandler(.cancel)
            return
        }
        // A dropped file or a stray blob:/data: anchor targets the main
        // frame: WebKit's default is to load it, and the borderless Mac
        // OS 8 window has no drawn way back — the webview stays broken
        // until relaunch. Only the app's own pages may replace the frame.
        // A real click is different: external links (the bundled pages
        // use _blank, but a same-frame target or a mailto: would land
        // here) belong in the default browser, not a dead click — the
        // scheme allowlist keeps a file:/data: click just as dead.
        // Drops and programmatic loads arrive as .other and stay
        // blocked.
        if action.targetFrame?.isMainFrame == true,
           action.request.url?.scheme?.lowercased()
               != WebHandler.scheme {
            if action.navigationType == .linkActivated,
               let url = action.request.url,
               ["http", "https", "mailto"]
                   .contains(url.scheme?.lowercased() ?? "") {
                NSWorkspace.shared.open(url)
            }
            // The URL is untrusted input: as NSLog's argument, not
            // part of its format string, a % specifier in it stays text.
            NSLog("Finsical: blocked main-frame navigation to %@",
                  action.request.url?.absoluteString ?? "nil")
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    /// The tank page couldn't load at all. The window is transparent, so
    /// without this the app would show a menu bar and nothing else.
    /// Other failures (a client page, a link handed to the browser, which
    /// cancels its navigation) only log.
    func webView(_ webView: WKWebView,
                 didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: any Error) {
        tankLoadFailed(navigation, error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!,
                 withError error: any Error) {
        tankLoadFailed(navigation, error)
    }

    private func tankLoadFailed(_ navigation: WKNavigation?,
                                _ error: any Error) {
        NSLog("Finsical: page load failed: \(error.localizedDescription)")
        guard let navigation, navigation === tankLoad else { return }
        // Quitting (or anything that stops the load) cancels it too;
        // that is not a failure to report.
        let ns = error as NSError
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled {
            return
        }
        if smokeTest {
            smokeExit(["smoke": "load failed",
                       "error": error.localizedDescription], 2)
        }
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = "Finsical couldn't open its tank."
        var info = error.localizedDescription
        if Bundle.main.bundlePath.contains("/AppTranslocation/") {
            info += "\n\nMove Finsical to your Applications folder and open it again."
        }
        alert.informativeText = info
        alert.addButton(withTitle: "Quit")
        alert.runModal()
        NSApp.terminate(nil)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        if webView === self.webView { tankReady = false }
    }

    /// `--smoke-test`: the tank page finished loading; check that its
    /// script ran (the native menu's entry points exist) and the case
    /// art went in, then exit with the verdict.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // The tank page ran its script, so window.finsical exists and the
        // Tank menu's bridge-backed items can act (validateMenuItem).
        // A tank page that loaded fine resets the crash-page count.
        if webView === self.webView, webView.url?.lastPathComponent == "index.html" {
            tankReady = true
            crashPagesShown = 0
        }
        guard smokeTest, navigation === tankLoad else { return }
        let js = "typeof window.finsical?.feedFish === 'function' && " +
                 "!!document.querySelector('#shell > *')"
        webView.evaluateJavaScript(js) { result, error in
            let ok = (result as? Bool) == true
            var report = ["smoke": ok ? "ok" : "page broken",
                          "path": Bundle.main.bundlePath]
            if let error { report["error"] = error.localizedDescription }
            smokeExit(report, ok ? 0 : 1)
        }
    }

    /// WebContent crash times within the last minute, per webview —
    /// a page that deterministically kills its renderer would
    /// otherwise loop spawn-crash-reload forever in an always-on-top
    /// window, and a global count would let one crasher starve every
    /// other window's reload.
    private var recentWebCrashes: [ObjectIdentifier: [Date]] = [:]
    /// Crash pages shown since the tank page last loaded fine; from the
    /// second in a row it offers to start with an empty tank.
    private var crashPagesShown = 0
    /// Rolling window, retry cap, and settling delay for WebContent
    /// crash recovery.
    private static let crashRetryWindow: TimeInterval = 60
    private static let crashRetryLimit = 3
    private static let crashRetryDelay: TimeInterval = 0.5

    /// A WebContent crash leaves a floating, always-on-top window that
    /// paints nothing and answers nothing. Reload the affected webview —
    /// the tank page restores its save; a client window reloads its
    /// page — but cap the retries: past a few crashes a minute the page
    /// is a deterministic crasher and the window stays blank rather
    /// than burning CPU on process spawns.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === self.webView { tankReady = false }
        let now = Date()
        let key = ObjectIdentifier(webView)
        let crashes = (recentWebCrashes[key] ?? [])
            .filter { now.timeIntervalSince($0) <= Self.crashRetryWindow }
            + [now]
        recentWebCrashes[key] = crashes
        NSLog("Finsical: WebContent process terminated "
              + "(\(crashes.count) in the last minute)")
        guard crashes.count <= Self.crashRetryLimit else {
            // Past the cap the tank window would stay blank; show the
            // crash page instead — a plain sentence, Try Again, and
            // Export the last saved tank (which needs no tank page).
            // failures=N lets the page offer "Start with an Empty Tank"
            // from the second crash page on: the save itself may be the
            // crasher.
            if webView === self.webView {
                crashPagesShown += 1
                var comps = URLComponents(url: page("crashed.html"),
                                          resolvingAgainstBaseURL: false)!
                comps.queryItems = [URLQueryItem(name: "failures",
                                                 value: String(crashPagesShown))]
                webView.load(URLRequest(url: comps.url!))
            }
            return
        }
        // A beat of delay — reloading synchronously inside the
        // termination callback can wedge the fresh process.
        DispatchQueue.main.asyncAfter(deadline: .now()
                + Self.crashRetryDelay) { [weak webView] in
            webView?.reload()
        }
    }

    /// target=_blank links (the donate link) have no host view; open them
    /// in the default browser instead.
    func webView(_ webView: WKWebView,
                 createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "http" || url.scheme == "https" {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    func applicationDidFinishLaunching(_ note: Notification) {
        webView = TankWebView(frame: .init(x: 0, y: 0, width: 640, height: 400),
                              configuration: makeWebConfig())
        webView.uiDelegate = self
        webView.navigationDelegate = self
        // The webview must not paint behind the page — a transparent
        // html background means the machine case drawn in-page is the
        // only visible surface. Two levers: underPageBackgroundColor is
        // the public API (WKWebView fills transparent page regions with
        // it — defaults white, which is exactly the corner artifact);
        // drawsBackground is the longstanding SPI that stops any
        // backing paint entirely. Apply both; the respond-check guards
        // the KVC throw if the key ever vanishes.
        webView.underPageBackgroundColor = .clear
        if webView.responds(to: NSSelectorFromString("setDrawsBackground:")) {
            webView.setValue(false, forKey: "drawsBackground")
        }
        // Layer-backed so syncCornerRadius can clip the case silhouette.
        webView.wantsLayer = true

        window = TankWindow(
            contentRect: webView.frame,
            // Not .closable: Cmd-W on the tank would quit the app.
            styleMask: [.titled, .miniaturizable, .resizable,
                        .fullSizeContentView],
            backing: .buffered, defer: false)
        window.title = "Finsical"
        window.titleVisibility = .hidden          // no title text
        window.titlebarAppearsTransparent = true  // no grey bar — tank fills it
        // The visible frame is the machine bezel inside the page. A
        // transparent, non-opaque window lets its rounded corners and
        // silhouette float free; the shadow follows the painted shape.
        window.isOpaque = false
        window.backgroundColor = .clear
        UserDefaults.standard.register(defaults: [
            WindowPref.float: true, WindowPref.allSpaces: true,
        ])
        applyWindowPrefs() // on top and on every Space by default
        // A normal-level window can never order above the floating
        // tank, so the About panel (and any later non-modal panel)
        // would open behind the case and look lost. Any window that
        // becomes key below the tank's level takes it — sheets are
        // excluded (they ride their parent's level).
        NotificationCenter.default.addObserver(
            forName: NSWindow.didBecomeKeyNotification,
            object: nil, queue: .main) { [weak self] note in
            // The observer closure is @Sendable; hop to the main actor
            // to touch AppKit windows. Carry the notified window across
            // — re-reading keyWindow inside the task can miss it or hit
            // a window that became key since. Both closures hold self
            // weakly: Swift 6.4 rejects a weak capture in the task
            // under an implicit strong one here (ImplicitStrongCapture).
            guard let w = note.object as? NSWindow else { return }
            Task { @MainActor [weak self] in
                guard let self, w !== self.window, w.sheetParent == nil,
                      w.level.rawValue < self.window.level.rawValue
                else { return }
                w.level = self.window.level
            }
        }
        window.contentAspectRatio = NSSize(width: 320, height: 200)
        window.contentView = webView
        window.delegate = self
        // Termination outlives the close now: applicationShouldTerminate
        // still needs the webview alive long enough to run the page's
        // last save.
        window.isReleasedWhenClosed = false
        window.initialFirstResponder = webView // bare keys (F/C) hit the page
        // No traffic lights on the tank — the buttons are pointless for a
        // floating window, and everything lives in the menu. The behaviors
        // stay: ⌘M still minimizes, edges still resize, menu zoom works.
        // There is no close action to keep (see the styleMask).
        window.standardWindowButton(.closeButton)?.isHidden = true
        window.standardWindowButton(.miniaturizeButton)?.isHidden = true
        window.standardWindowButton(.zoomButton)?.isHidden = true

        let strip = DragStrip()
        strip.translatesAutoresizingMaskIntoConstraints = false
        webView.addSubview(strip)
        let stripH = strip.heightAnchor.constraint(
            equalToConstant: Self.stripHeightFull)
        NSLayoutConstraint.activate([
            strip.topAnchor.constraint(equalTo: webView.topAnchor),
            strip.leadingAnchor.constraint(equalTo: webView.leadingAnchor),
            strip.trailingAnchor.constraint(equalTo: webView.trailingAnchor),
            stripH,
        ])
        stripHeight = stripH // applyMachine shrinks it for Bare

        // Exactly where the user left it, even partly offscreen — but
        // a sliver (a 1 pt edge overlap) is a lost window: require a
        // grabbable patch on some screen, else center.
        window.keepingFrame {
            restoreTankFrame()
            window.makeKeyAndOrderFront(nil)
        }

        tankLoad = webView.load(URLRequest(url: page("index.html")))
        if smokeTest {
            DispatchQueue.main.asyncAfter(deadline: .now() + 30) {
                smokeExit(["smoke": "timed out"], 3)
            }
        }
    }

    /// Cmd-Q or a window close used to tear the webview's content
    /// process down mid-flight — and WKWebView teardown never fires
    /// pagehide or visibilitychange, so everything since the tank's
    /// last interval save was lost. Buy the page a beat: run its save
    /// by hand, then allow the quit; a wedged page gets at most a
    /// grace period rather than holding the quit hostage.
    func applicationShouldTerminate(_ app: NSApplication)
        -> NSApplication.TerminateReply {
        // No webview yet (quit before the tank loaded) — nothing to
        // save, so don't make the quit wait on a timer.
        guard let webView else { return .terminateNow }
        guard !quitStarted else { return .terminateLater }
        quitStarted = true
        webView.evaluateJavaScript("window.finsical?.save?.()") {
            [weak self] _, _ in self?.replyToQuit()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            [weak self] in self?.replyToQuit()
        }
        return .terminateLater
    }

    private var quitStarted = false
    private var quitReplied = false
    /// reply(toApplicationShouldTerminate:) may only be sent once —
    /// the JS completion and the grace timer race, so first wins.
    private func replyToQuit() {
        guard !quitReplied else { return }
        quitReplied = true
        NSApp.reply(toApplicationShouldTerminate: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
}

// Several source files (this one and Osmium UI's window host), so the
// entry point is an @main type rather than top-level code. AppKit runs
// it on the main thread, where everything it sets up belongs.
@main
@MainActor
enum FinsicalApp {
    static func main() {
        let app = NSApplication.shared
        // No Show Tab Bar or tab items in the Window menu: every window
        // here is a fixed Mac OS 8 window, never a tab.
        NSWindow.allowsAutomaticWindowTabbing = false
        let delegate = AppDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        let mainMenu = NSMenu()
        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About Finsical",
                        action: #selector(AppDelegate.showAbout),
                        keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Preferences…",
                        action: #selector(AppDelegate.openPrefs),
                        keyEquivalent: ",")
        appMenu.addItem(.separator())
        let servicesItem = appMenu.addItem(withTitle: "Services",
                                           action: nil, keyEquivalent: "")
        let servicesMenu = NSMenu(title: "Services")
        servicesItem.submenu = servicesMenu
        app.servicesMenu = servicesMenu
        appMenu.addItem(.separator())
        // Hiding matters for a window that floats above every app.
        appMenu.addItem(withTitle: "Hide Finsical",
                        action: #selector(NSApplication.hide(_:)),
                        keyEquivalent: "h")
        let hideOthers = appMenu.addItem(
            withTitle: "Hide Others",
            action: #selector(NSApplication.hideOtherApplications(_:)),
            keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.option, .command]
        appMenu.addItem(withTitle: "Show All",
                        action: #selector(NSApplication.unhideAllApplications(_:)),
                        keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Finsical",
                        action: #selector(NSApplication.terminate(_:)),
                        keyEquivalent: "q")
        appItem.submenu = appMenu
        let tankItem = NSMenuItem()
        mainMenu.addItem(tankItem)
        let tankMenu = NSMenu(title: "Tank")
        tankMenu.addItem(withTitle: "Tank Overview",
                         action: #selector(AppDelegate.openOverview),
                         keyEquivalent: "o")
        tankMenu.addItem(withTitle: "Tank Stats",
                         action: #selector(AppDelegate.openStats),
                         keyEquivalent: "S") // ⇧⌘S — ⌘S is the Save convention
        tankMenu.addItem(withTitle: "Import Add-ons…",
                         action: #selector(AppDelegate.openImport),
                         keyEquivalent: "i")
        tankMenu.addItem(withTitle: "Feed Fish",
                         action: #selector(AppDelegate.feedFish),
                         keyEquivalent: "f")
        // No key equivalent: ⌘A is Select All.
        tankMenu.addItem(withTitle: "Auto-Feed",
                         action: #selector(AppDelegate.toggleAutoFeed),
                         keyEquivalent: "")
        tankMenu.addItem(withTitle: "Change Water",
                         action: #selector(AppDelegate.changeWater),
                         keyEquivalent: "")
        tankMenu.addItem(withTitle: "CRT Effect",
                         action: #selector(AppDelegate.toggleCrt),
                         keyEquivalent: "r")
        tankMenu.addItem(withTitle: "Lamp On",
                         action: #selector(AppDelegate.toggleLights),
                         keyEquivalent: "l")
        // No key equivalent: ⌘N is New. The tank takes a bare N.
        tankMenu.addItem(withTitle: "Fish Names",
                         action: #selector(AppDelegate.toggleNames),
                         keyEquivalent: "")
        tankMenu.addItem(withTitle: "Arrange Decorations",
                         action: #selector(AppDelegate.toggleArrange),
                         keyEquivalent: "")
        let muteItem = tankMenu.addItem(withTitle: "Mute Sound",
                                        action: #selector(AppDelegate.toggleMute),
                                        keyEquivalent: "s")
        muteItem.keyEquivalentModifierMask = [.command, .option] // ⌥⌘S; ⇧⌘S is Tank Stats
        let pause = tankMenu.addItem(withTitle: "Pause Simulation",
                                 action: #selector(AppDelegate.togglePause),
                                 keyEquivalent: "p") // ⌘P — no Print menu here
        delegate.setPauseMenuItem(pause)
        tankMenu.addItem(withTitle: "Take a Picture",
                         action: #selector(AppDelegate.takePicture),
                         keyEquivalent: "")
        tankMenu.addItem(withTitle: "Use the Old Backdrop",
                         action: #selector(AppDelegate.undoBackdrop),
                         keyEquivalent: "")
        tankMenu.addItem(withTitle: "Export Tank…",
                         action: #selector(AppDelegate.exportTank),
                         keyEquivalent: "")
        tankMenu.addItem(withTitle: "Import Tank…",
                         action: #selector(AppDelegate.importTank),
                         keyEquivalent: "")
        tankMenu.addItem(withTitle: "Revert to…",
                         action: #selector(AppDelegate.revertTank),
                         keyEquivalent: "")
        tankMenu.addItem(.separator())
        tankMenu.addItem(withTitle: "Support the Internet Archive",
                         action: #selector(AppDelegate.supportArchive),
                         keyEquivalent: "")
        tankItem.submenu = tankMenu
        let editItem = NSMenuItem()
        mainMenu.addItem(editItem)
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        let windowItem = NSMenuItem()
        mainMenu.addItem(windowItem)
        let windowMenu = NSMenu(title: "Window")
        // nil target → responder chain → key window. The borderless
        // client windows answer through OsmiumWindow's overrides, which
        // keep the windowShouldClose veto path. The tank isn't .closable,
        // so on the tank Close is disabled and Cmd-W beeps instead of
        // quitting the app (windowWillClose).
        windowMenu.addItem(withTitle: "Close",
                           action: #selector(NSWindow.performClose(_:)),
                           keyEquivalent: "w")
        windowMenu.addItem(withTitle: "Minimize",
                           action: #selector(NSWindow.performMiniaturize(_:)),
                           keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom",
                           action: #selector(NSWindow.performZoom(_:)),
                           keyEquivalent: "")
        windowItem.submenu = windowMenu
        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: "Float Above Other Windows",
                           action: #selector(AppDelegate.toggleFloat),
                           keyEquivalent: "")
        windowMenu.addItem(withTitle: "Show on All Desktops",
                           action: #selector(AppDelegate.toggleAllSpaces),
                           keyEquivalent: "")
        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: "Bring All to Front",
                           action: #selector(NSApplication.arrangeInFront(_:)),
                           keyEquivalent: "")
        app.windowsMenu = windowMenu
        let helpItem = NSMenuItem()
        mainMenu.addItem(helpItem)
        let helpMenu = NSMenu(title: "Help")
        helpMenu.addItem(withTitle: "Finsical Help",
                         action: #selector(AppDelegate.openHelp),
                         keyEquivalent: "?")
        helpItem.submenu = helpMenu
        app.helpMenu = helpMenu // also adds the menu search field
        app.mainMenu = mainMenu
        app.activate(ignoringOtherApps: true)
        // NSApplication holds its delegate weakly.
        withExtendedLifetime(delegate) { app.run() }
    }
}
