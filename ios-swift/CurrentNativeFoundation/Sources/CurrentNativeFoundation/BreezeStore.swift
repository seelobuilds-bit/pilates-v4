import Foundation

// Breeze, the studio owner's assistant, in the owner's app. It talks to /api/mobile/breeze, which
// runs the web panel's own Breeze routes as this owner: same switch, studio wall and Approve rules.

// MARK: Wire shapes

struct BreezeFile: Codable, Equatable, Hashable, Sendable {
    let title: String
    let subtitle: String
    let url: String
}

struct BreezeStepOutcome: Codable, Equatable, Hashable, Sendable {
    let label: String
    let ok: Bool
    let message: String?
}

struct BreezeStep: Codable, Equatable, Hashable, Sendable {
    let label: String
    let risk: String?
    let details: [String]?
}

/// A card Breeze prepared for the owner's Approve: a change in the studio, or a draft campaign.
struct BreezeCard: Codable, Equatable, Hashable, Identifiable, Sendable {
    let id: String
    let kind: String
    // studio_action
    var title: String?
    var summary: String?
    var risk: String?
    var steps: [BreezeStep]?
    var outcomes: [BreezeStepOutcome]?
    // campaign_draft
    var groupName: String?
    var rules: [String]?
    var matching: Int?
    var canEmail: Int?
    var campaignName: String?
    var subject: String?
    var body: String?
    // Where it stands: done, partly, failed, dismissed, approved.
    var state: String?

    var isCampaign: Bool { kind == "campaign_draft" }
    var isMoney: Bool { risk == "money" }
    var isDecided: Bool { state != nil }
}

struct BreezeTurn: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let question: String
    var answer: String
    var status: String
    var files: [BreezeFile]
    var actions: [BreezeCard]

    var isRunning: Bool { status == "RUNNING" }
}

struct BreezeConversationSummary: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let title: String
    let updatedAt: String
    let questions: Int
    let running: Bool
}

private struct BreezeStatusResponse: Decodable { let on: Bool?; let ready: Bool? }
private struct BreezeConversationsResponse: Decodable { let conversations: [BreezeConversationSummary] }
private struct BreezeTurnsResponse: Decodable { let turns: [BreezeTurn] }
private struct BreezeErrorResponse: Decodable { let error: String? }
private struct BreezeDecisionResponse: Decodable {
    let ok: Bool?
    let state: String?
    let outcomes: [BreezeStepOutcome]?
    let error: String?
}

/// One line of a streamed answer.
enum BreezeEvent: Equatable {
    case run(String)
    case status(String)
    case delta(String)
    case file(BreezeFile)
    case action(BreezeCard)
    case done(String)
    case error(String)

    static func parse(_ line: String) -> BreezeEvent? {
        guard let data = line.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let kind = object["t"] as? String else { return nil }
        switch kind {
        case "run": return (object["id"] as? String).map(BreezeEvent.run)
        case "status": return (object["text"] as? String).map(BreezeEvent.status)
        case "delta": return (object["text"] as? String).map(BreezeEvent.delta)
        case "done": return .done(object["status"] as? String ?? "DONE")
        case "error": return .error(object["text"] as? String ?? "Something went wrong. Please try again.")
        case "file":
            guard let file = object["file"], let raw = try? JSONSerialization.data(withJSONObject: file) else { return nil }
            return (try? JSONDecoder().decode(BreezeFile.self, from: raw)).map(BreezeEvent.file)
        case "action":
            guard let card = object["action"], let raw = try? JSONSerialization.data(withJSONObject: card) else { return nil }
            return (try? JSONDecoder().decode(BreezeCard.self, from: raw)).map(BreezeEvent.action)
        default: return nil
        }
    }
}

enum BreezeError: LocalizedError {
    case message(String)
    var errorDescription: String? {
        switch self {
        case let .message(text): return text
        }
    }
}

// MARK: Client

struct BreezeClient: Sendable {
    let baseURL: URL
    let token: String
    var session: URLSession = .shared

    private func request(_ path: String, method: String = "GET", body: [String: Any]? = nil) -> URLRequest {
        var request = URLRequest(url: baseURL.appendingPathComponent(path))
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        return request
    }

    private func checked(_ data: Data, _ response: URLResponse) throws -> Data {
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let message = (try? JSONDecoder().decode(BreezeErrorResponse.self, from: data))?.error
            throw BreezeError.message(message ?? "Breeze couldn't be reached. Please try again.")
        }
        return data
    }

    /// True when the studio has Breeze switched on for this owner. Anything else hides Breeze.
    func isOn() async -> Bool {
        guard let (data, response) = try? await session.data(for: request("api/mobile/breeze")),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let status = try? JSONDecoder().decode(BreezeStatusResponse.self, from: data) else { return false }
        return status.on == true
    }

    func conversations() async throws -> [BreezeConversationSummary] {
        let (data, response) = try await session.data(for: request("api/mobile/breeze/conversations"))
        return try JSONDecoder().decode(BreezeConversationsResponse.self, from: checked(data, response)).conversations
    }

    func turns(conversationId: String) async throws -> [BreezeTurn] {
        let (data, response) = try await session.data(for: request("api/mobile/breeze/conversations/\(conversationId)"))
        return try JSONDecoder().decode(BreezeTurnsResponse.self, from: checked(data, response)).turns
    }

    func decide(cardId: String, approve: Bool, moneyConfirmed: Bool) async throws -> (state: String?, outcomes: [BreezeStepOutcome]?) {
        var body: [String: Any] = ["decision": approve ? "approve" : "dismiss"]
        if moneyConfirmed { body["moneyConfirmed"] = true }
        let (data, response) = try await session.data(for: request("api/mobile/breeze/actions/\(cardId)", method: "POST", body: body))
        let decoded = try JSONDecoder().decode(BreezeDecisionResponse.self, from: checked(data, response))
        return (decoded.state ?? (approve ? "approved" : "dismissed"), decoded.outcomes)
    }

    /// Flags one of Breeze's answers for the CURRENT team to look at.
    func report(runId: String, reason: String, note: String?) async throws {
        var body: [String: Any] = ["runId": runId, "reason": reason]
        if let note, !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["note"] = String(note.prefix(1000)) }
        let (data, response) = try await session.data(for: request("api/mobile/breeze/report", method: "POST", body: body))
        _ = try checked(data, response)
    }

    /// Downloads a report Breeze made into a temporary PDF file for the viewer.
    func downloadReport(_ file: BreezeFile) async throws -> URL {
        let path = file.url.hasPrefix("/") ? String(file.url.dropFirst()) : file.url
        guard path.hasPrefix("api/mobile/breeze/reports/") else { throw BreezeError.message("That report can't be opened here.") }
        var request = URLRequest(url: URL(string: path, relativeTo: baseURL)?.absoluteURL ?? baseURL)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 120
        let (data, response) = try await session.data(for: request)
        _ = try checked(data, response)
        let name = file.title.replacingOccurrences(of: "[^A-Za-z0-9 _-]", with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("breeze-reports", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let target = folder.appendingPathComponent("\(name.isEmpty ? "Breeze report" : name).pdf")
        try? FileManager.default.removeItem(at: target)
        try data.write(to: target, options: .atomic)
        return target
    }

    /// Asks one question and hands back each line of the answer as it arrives.
    func ask(question: String, conversationId: String) -> AsyncThrowingStream<BreezeEvent, Error> {
        var request = request("api/mobile/breeze/chat", method: "POST", body: ["question": question, "conversationId": conversationId])
        request.timeoutInterval = 300
        request.setValue("application/x-ndjson", forHTTPHeaderField: "Accept")
        let session = session
        let sent = request
        return AsyncThrowingStream { continuation in
            let task = Task { @Sendable in
                do {
                    let (bytes, response) = try await session.bytes(for: sent)
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                    if !(200..<300).contains(status) {
                        var data = Data()
                        for try await byte in bytes { data.append(byte) }
                        let message = (try? JSONDecoder().decode(BreezeErrorResponse.self, from: data))?.error
                        continuation.yield(.error(message ?? "Breeze couldn't be reached. Please try again."))
                        continuation.finish()
                        return
                    }
                    for try await line in bytes.lines {
                        if let event = BreezeEvent.parse(line) { continuation.yield(event) }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}

// MARK: Chat store

@MainActor
final class BreezeChatStore: ObservableObject {
    @Published private(set) var conversationId: String
    @Published private(set) var turns: [BreezeTurn] = []
    @Published private(set) var statusText: String?
    @Published private(set) var isAsking = false
    @Published private(set) var isLoading = false
    @Published private(set) var chats: [BreezeConversationSummary] = []
    @Published var errorMessage: String?
    @Published private(set) var deciding: Set<String> = []

    let client: BreezeClient
    /// The job id of each answer still shown under its temporary id (for Report).
    private var runIds: [String: String] = [:]
    @Published private(set) var reported: Set<String> = []
    private var askTask: Task<Void, Never>?
    private var pollTask: Task<Void, Never>?

    init(client: BreezeClient, conversationId: String? = nil) {
        self.client = client
        self.conversationId = conversationId ?? Self.newConversationId()
    }

    static func newConversationId() -> String { UUID().uuidString.lowercased() }

    var isEmpty: Bool { turns.isEmpty }

    func startNewChat() {
        askTask?.cancel()
        pollTask?.cancel()
        conversationId = Self.newConversationId()
        turns = []
        statusText = nil
        isAsking = false
        errorMessage = nil
    }

    func refreshChats() async {
        if let list = try? await client.conversations() { chats = list }
    }

    func open(conversationId id: String) async {
        askTask?.cancel()
        pollTask?.cancel()
        conversationId = id
        turns = []
        statusText = nil
        isAsking = false
        await reload()
    }

    /// Fetches the chat from the server (the job may have finished while the app was away).
    func reload() async {
        isLoading = turns.isEmpty
        defer { isLoading = false }
        let id = conversationId
        do {
            let fresh = try await client.turns(conversationId: id)
            guard id == conversationId, !isAsking else { return }
            turns = fresh
            errorMessage = nil
            if fresh.contains(where: \.isRunning) { startPolling() }
        } catch {
            if id == conversationId { errorMessage = error.localizedDescription }
        }
    }

    private func startPolling() {
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                guard let self, !Task.isCancelled else { return }
                guard let fresh = try? await self.client.turns(conversationId: self.conversationId), !self.isAsking else { continue }
                self.turns = fresh
                if !fresh.contains(where: \.isRunning) { return }
            }
        }
    }

    func ask(_ raw: String) {
        let question = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !question.isEmpty, !isAsking else { return }
        pollTask?.cancel()
        let localId = "local-\(UUID().uuidString)"
        turns.append(BreezeTurn(id: localId, question: String(question.prefix(2000)), answer: "", status: "RUNNING", files: [], actions: []))
        isAsking = true
        statusText = nil
        errorMessage = nil
        let id = conversationId
        askTask = Task { [weak self] in
            guard let self else { return }
            do {
                for try await event in self.client.ask(question: String(question.prefix(2000)), conversationId: id) {
                    guard id == self.conversationId else { return }
                    self.apply(event, to: localId)
                }
            } catch {
                guard id == self.conversationId, !Task.isCancelled else { return }
                // The job carries on without us: pick the answer up from the record.
                self.isAsking = false
                self.statusText = nil
                await self.reload()
                return
            }
            guard id == self.conversationId else { return }
            self.isAsking = false
            self.statusText = nil
            self.finish(localId)
            Task { await self.refreshChats() }
        }
    }

    private func apply(_ event: BreezeEvent, to localId: String) {
        guard let index = turns.firstIndex(where: { $0.id == localId }) else { return }
        switch event {
        case let .run(id): runIds[localId] = id
        case let .status(text): statusText = text
        case let .delta(text):
            statusText = nil
            turns[index].answer += text
        case let .file(file): turns[index].files.append(file)
        case let .action(card):
            if card.isCampaign { turns[index].actions.removeAll { $0.isCampaign } }
            turns[index].actions.append(card)
        case let .done(status): turns[index].status = status == "RUNNING" ? "DONE" : status
        case let .error(text):
            turns[index].status = "FAILED"
            if turns[index].answer.isEmpty { turns[index].answer = text }
        }
    }

    private func finish(_ localId: String) {
        guard let index = turns.firstIndex(where: { $0.id == localId }) else { return }
        if turns[index].status == "RUNNING" { turns[index].status = "DONE" }
        if turns[index].answer.isEmpty, turns[index].files.isEmpty, turns[index].actions.isEmpty {
            turns[index].answer = "Sorry, I lost my train of thought. Could you ask me that again?"
        }
    }

    /// The job id behind an answer, once the server has given one.
    func runId(for turn: BreezeTurn) -> String? {
        turn.id.hasPrefix("local-") ? runIds[turn.id] : turn.id
    }

    func report(_ turn: BreezeTurn, reason: String, note: String?) async -> Bool {
        guard let runId = runId(for: turn) else { return false }
        do {
            try await client.report(runId: runId, reason: reason, note: note)
            reported.insert(turn.id)
            return true
        } catch {
            errorMessage = error.localizedDescription
            return false
        }
    }

    func decide(_ card: BreezeCard, approve: Bool, moneyConfirmed: Bool) async {
        guard !deciding.contains(card.id) else { return }
        deciding.insert(card.id)
        defer { deciding.remove(card.id) }
        do {
            let result = try await client.decide(cardId: card.id, approve: approve, moneyConfirmed: moneyConfirmed)
            update(card.id) { card in
                card.state = result.state
                if let outcomes = result.outcomes { card.outcomes = outcomes }
            }
            if approve { MemberHaptics.success() }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func update(_ cardId: String, _ change: (inout BreezeCard) -> Void) {
        for turnIndex in turns.indices {
            if let cardIndex = turns[turnIndex].actions.firstIndex(where: { $0.id == cardId }) {
                change(&turns[turnIndex].actions[cardIndex])
            }
        }
    }
}

// MARK: Answer text

/// The small piece of markdown Breeze writes, as blocks the chat draws itself.
enum BreezeBlock: Equatable {
    case paragraph(String)
    case heading(String)
    case list(ordered: Bool, items: [String])
    case table(head: [String], rows: [[String]])
}

enum BreezeMarkdown {
    static let teamLink = "/studio/talk-to-current"

    static func blocks(_ source: String) -> [BreezeBlock] {
        var blocks: [BreezeBlock] = []
        var paragraph: [String] = []
        var listItems: [String] = []
        var listOrdered = false
        var tableLines: [String] = []

        func flushParagraph() {
            if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: " "))) }
            paragraph = []
        }
        func flushList() {
            if !listItems.isEmpty { blocks.append(.list(ordered: listOrdered, items: listItems)) }
            listItems = []
        }
        func cells(_ line: String) -> [String] {
            var trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("|") { trimmed.removeFirst() }
            if trimmed.hasSuffix("|") { trimmed.removeLast() }
            return trimmed.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
        }
        func flushTable() {
            guard !tableLines.isEmpty else { return }
            let rows = tableLines.filter { line in
                !line.replacingOccurrences(of: "|", with: "").trimmingCharacters(in: .whitespaces).allSatisfy { "-: ".contains($0) }
            }.map(cells)
            if let head = rows.first { blocks.append(.table(head: head, rows: Array(rows.dropFirst()))) }
            tableLines = []
        }

        for rawLine in source.components(separatedBy: "\n") {
            let line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("|") {
                flushParagraph(); flushList()
                tableLines.append(line)
                continue
            }
            flushTable()
            if line.isEmpty {
                flushParagraph(); flushList()
                continue
            }
            if line.hasPrefix("#") {
                flushParagraph(); flushList()
                blocks.append(.heading(line.drop(while: { $0 == "#" }).trimmingCharacters(in: .whitespaces)))
                continue
            }
            if line.hasPrefix("- ") || line.hasPrefix("* ") || line.hasPrefix("• ") {
                flushParagraph()
                if !listItems.isEmpty, listOrdered { flushList() }
                listOrdered = false
                listItems.append(String(line.dropFirst(2)))
                continue
            }
            if let range = line.range(of: "^\\d{1,3}[.)] ", options: .regularExpression) {
                flushParagraph()
                if !listItems.isEmpty, !listOrdered { flushList() }
                listOrdered = true
                listItems.append(String(line[range.upperBound...]))
                continue
            }
            flushList()
            paragraph.append(line)
        }
        flushParagraph(); flushList(); flushTable()
        return blocks
    }

    /// Bold, code and links as an AttributedString. Links inside the studio dashboard open on the
    /// website; anything else is shown as plain words.
    static func inline(_ source: String, baseURL: URL) -> AttributedString {
        var result = AttributedString()
        let pattern = try? NSRegularExpression(pattern: "\\*\\*([^*]+)\\*\\*|\\[([^\\]]+)\\]\\(([^)\\s]+)\\)|`([^`]+)`")
        let ns = source as NSString
        var last = 0
        for match in pattern?.matches(in: source, range: NSRange(location: 0, length: ns.length)) ?? [] {
            if match.range.location > last {
                result += AttributedString(ns.substring(with: NSRange(location: last, length: match.range.location - last)))
            }
            if match.range(at: 1).location != NSNotFound {
                var bold = AttributedString(ns.substring(with: match.range(at: 1)))
                bold.inlinePresentationIntent = .stronglyEmphasized
                result += bold
            } else if match.range(at: 2).location != NSNotFound {
                let text = ns.substring(with: match.range(at: 2))
                let href = ns.substring(with: match.range(at: 3))
                var link = AttributedString(text)
                if href.hasPrefix("/studio"), let url = URL(string: href, relativeTo: baseURL)?.absoluteURL {
                    link.link = url
                    link.inlinePresentationIntent = .stronglyEmphasized
                    link.underlineStyle = .single
                }
                result += link
            } else if match.range(at: 4).location != NSNotFound {
                result += AttributedString(ns.substring(with: match.range(at: 4)))
            }
            last = match.range.location + match.range.length
        }
        if last < ns.length { result += AttributedString(ns.substring(from: last)) }
        return result
    }

    /// Breeze's "message the CURRENT team" link, drawn as a button.
    static func teamLinkText(in source: String) -> String? {
        guard let pattern = try? NSRegularExpression(pattern: "\\[([^\\]]+)\\]\\(\(NSRegularExpression.escapedPattern(for: teamLink))\\)"),
              let match = pattern.firstMatch(in: source, range: NSRange(location: 0, length: (source as NSString).length)) else { return nil }
        return (source as NSString).substring(with: match.range(at: 1))
    }
}

// MARK: Permission

/// Breeze sends the owner's question and studio information to Anthropic. The owner says yes on
/// this phone before the first question (App Review 5.1.2(i)); "Stop Breeze using AI" takes it back.
enum BreezeConsent {
    static let privacyPolicyURL = URL(string: "https://www.thecurrent.app/privacy-policy")!

    static func key(studio: String, user: String) -> String { "breeze.aiConsent.\(studio).\(user)" }

    static func isGiven(studio: String, user: String, defaults: UserDefaults = .standard) -> Bool {
        defaults.bool(forKey: key(studio: studio, user: user))
    }

    static func set(_ given: Bool, studio: String, user: String, defaults: UserDefaults = .standard) {
        if given { defaults.set(true, forKey: key(studio: studio, user: user)) } else { defaults.removeObject(forKey: key(studio: studio, user: user)) }
    }
}
