import Foundation

extension AppDelegate {
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        guard identifier == BackgroundUploads.identifier else { completionHandler(); return }
        BackgroundUploads.shared.eventsFinished = completionHandler
        BackgroundUploads.shared.restore()
    }
}

// Background transfers are owned by iOS, including when WebKit is suspended.
// Only the signed ciphertext and routing metadata are stored in this directory.
final class BackgroundUploads: NSObject, URLSessionTaskDelegate {
    static let shared = BackgroundUploads()
    static let identifier = "app.logoshome.shell.courier"
    var eventsFinished: (() -> Void)?
    private var active = [String: URLSessionTask]()
    private var ready = false
    private var restoring = false
    private let files = FileManager.default
    private var directory: URL {
        files.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("outbox", isDirectory: true)
    }
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        config.sessionSendsLaunchEvents = true
        config.isDiscretionary = false
        config.httpShouldSetCookies = false
        config.timeoutIntervalForResource = 86400
        return URLSession(configuration: config, delegate: self, delegateQueue: .main)
    }()
    private struct Entry: Codable {
        let url: URL
        let session: String
        let proof: String
        let room: String
        var attempts: Int
    }

    func restore() {
        if ready { pump(); return }
        guard !restoring else { return }
        restoring = true
        session.getAllTasks { tasks in
            DispatchQueue.main.async {
                for task in tasks where task.state != .completed {
                    guard let name = task.taskDescription,
                          self.files.fileExists(atPath: self.directory.appendingPathComponent(name).path)
                    else { task.cancel(); continue }
                    self.active[name] = task
                }
                self.ready = true
                self.pump()
            }
        }
    }

    func enqueue(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), UUID(uuidString: id) != nil,
              let raw = call.getString("url"), let url = URL(string: raw),
              url.scheme == "https", url.host != nil, url.user == nil, url.password == nil,
              url.path.hasSuffix("/v1/chat/outbox"),
              let sid = call.getString("session"), let proof = call.getString("proof"),
              let room = call.getString("room"), let body = call.getString("body") else {
            call.reject("Invalid upload")
            return
        }
        let stamp = Int64(Date().timeIntervalSince1970 * 1000)
        let name = "\(stamp).\(id)"
        do {
            var dir = directory
            try files.createDirectory(at: dir, withIntermediateDirectories: true)
            var attrs = URLResourceValues()
            attrs.isExcludedFromBackup = true
            try dir.setResourceValues(attrs)
            let entry = Entry(url: url, session: sid, proof: proof, room: room, attempts: 0)
            try Data(body.utf8).write(to: dir.appendingPathComponent(name + ".body"),
                                     options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            try save(entry, name)
            restore()
            call.resolve()
        } catch { remove(name); call.reject("Scheduling unavailable") }
    }

    private func save(_ entry: Entry, _ name: String) throws {
        try JSONEncoder().encode(entry).write(to: directory.appendingPathComponent(name),
                          options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    private func names() -> [String] {
        let names = (try? files.contentsOfDirectory(atPath: directory.path)) ?? []
        return names.filter { !$0.hasSuffix(".body") }.sorted()
    }
    private func remove(_ name: String) {
        try? files.removeItem(at: directory.appendingPathComponent(name))
        try? files.removeItem(at: directory.appendingPathComponent(name + ".body"))
    }
    func cancel(_ id: String?) {
        for name in names() where id == nil || name.hasSuffix("." + (id ?? "")) {
            active.removeValue(forKey: name)?.cancel()
            remove(name)
        }
        if ready { pump() }
    }

    private func load(_ name: String) -> Entry? {
        guard let data = try? Data(contentsOf: directory.appendingPathComponent(name)) else { return nil }
        return try? JSONDecoder().decode(Entry.self, from: data)
    }
    private func pump() {
        var busy = Set<String>()
        for name in names() {
            guard let entry = load(name), busy.insert(entry.room).inserted else { continue }
            guard active[name] == nil, entry.attempts < 6 else { continue }
            var request = URLRequest(url: entry.url)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(entry.session, forHTTPHeaderField: "X-Outbox-Session")
            request.setValue(entry.proof, forHTTPHeaderField: "X-Outbox-Proof")
            let task = session.uploadTask(with: request, fromFile: directory.appendingPathComponent(name + ".body"))
            if entry.attempts > 0 {
                task.earliestBeginDate = Date().addingTimeInterval(Double(30 << (entry.attempts - 1)))
            }
            task.taskDescription = name
            active[name] = task
            task.resume()
        }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let name = task.taskDescription else { return }
        active[name] = nil
        guard var entry = load(name) else { return }
        let code = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        if error == nil && (200..<300).contains(code) {
            remove(name)
        } else {
            // Leave rejected entries for the original composer's review.
            entry.attempts = error != nil || code == 429 || code >= 500 ? entry.attempts + 1 : 6
            do { try save(entry, name) } catch { return }
        }
        if ready { pump() }
    }
    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        let finish = eventsFinished
        eventsFinished = nil
        finish?()
    }
}
