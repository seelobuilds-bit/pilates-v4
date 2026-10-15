import Foundation

public struct MobileClientPersonalNotes: Decodable, Equatable, Sendable {
    public let healthIssues: String?
    public let classNotes: String?

    public func value(for field: ClientPersonalNoteField) -> String {
        switch field {
        case .healthIssues: return healthIssues ?? ""
        case .classNotes: return classNotes ?? ""
        }
    }
}

public enum ClientPersonalNoteField: String, CaseIterable, Identifiable, Sendable {
    case classNotes, healthIssues
    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .classNotes: return "Notes for Teachers"
        case .healthIssues: return "Health Issues"
        }
    }
}

#if canImport(SwiftUI)
import SwiftUI

struct ClientPersonalNotesSection: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    @State private var notes: MobileClientPersonalNotes?
    @State private var editing: ClientPersonalNoteField?
    @State private var draft = ""
    @State private var loading = true
    @State private var saving = false
    @State private var errorMessage: String?
    @State private var saved = false

    var body: some View {
        NativeSection(title: "Your notes", theme: theme) {
            VStack(alignment: .leading, spacing: 16) {
                Text("These notes are visible to your studio and teachers before class. You can update or remove them anytime.")
                    .font(.caption)
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                if loading { ProgressView("Loading notes…") }
                if let notes, !loading {
                    ForEach(ClientPersonalNoteField.allCases) { field in
                        VStack(alignment: .leading, spacing: 10) {
                            HStack {
                                Text(field.title).font(.headline)
                                Spacer()
                                if editing != field {
                                    Button {
                                        editing = field
                                        draft = notes.value(for: field)
                                        errorMessage = nil
                                        saved = false
                                    } label: {
                                        Label("Edit", systemImage: "pencil")
                                            .padding(.vertical, 10)
                                    }
                                    .disabled(editing != nil)
                                    .accessibilityLabel("Edit \(field.title)")
                                    .accessibilityIdentifier("profile.notes.edit.\(field.rawValue)")
                                }
                            }
                            if editing == field {
                                TextEditor(text: $draft)
                                    .frame(minHeight: 110)
                                    .scrollContentBackground(.hidden)
                                    .padding(8)
                                    .background(Color(studioHex: theme.canvasColorHex))
                                    .clipShape(RoundedRectangle(cornerRadius: 12))
                                    .accessibilityLabel(field.title)
                                    .disabled(saving)
                                if draft.utf16.count > 5000 {
                                    Text("Each note must be 5000 characters or fewer.").font(.caption).foregroundStyle(.red)
                                }
                                HStack(spacing: 20) {
                                    Button(saving ? "Saving…" : "Save") { Task { await save(field: field) } }
                                        .disabled(saving || draft.utf16.count > 5000)
                                    Button("Cancel") { editing = nil; errorMessage = nil }
                                        .disabled(saving)
                                }
                                .padding(.vertical, 10)
                            } else {
                                Text(notes.value(for: field).isEmpty ? "Not provided" : notes.value(for: field))
                                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .padding(16)
                        .background(Color(studioHex: theme.surfaceColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 18))
                    }
                }
                if let errorMessage { Text(errorMessage).font(.caption).foregroundStyle(.red) }
                if !loading, notes == nil {
                    Button("Retry") { Task { await load() } }
                }
                if saved { Text("Notes saved.").font(.caption) }
            }
            .tint(Color(studioHex: theme.primaryColorHex))
        }
        .task { await load() }
    }

    @MainActor private func load() async {
        loading = true
        errorMessage = nil
        defer { loading = false }
        do {
            notes = try await NativeFeatureClient().fetchClientPersonalNotes(baseURL: context.baseURL, bearerToken: context.token)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    @MainActor private func save(field: ClientPersonalNoteField) async {
        guard !saving else { return }
        saving = true
        errorMessage = nil
        defer { saving = false }
        do {
            notes = try await NativeFeatureClient().updateClientPersonalNote(baseURL: context.baseURL, bearerToken: context.token, field: field, value: draft)
            editing = nil
            saved = true
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

#if DEBUG
/// Renders the actual editor against a loopback fixture server for screenshot QA.
public struct NativePersonalNotesPreviewScreen: View {
    private let theme: StudioTheme
    public init(theme: StudioTheme) { self.theme = theme }
    public var body: some View {
        NavigationStack {
            ScrollView {
                ClientPersonalNotesSection(
                    context: NativeAuthenticatedContext(baseURL: URL(string: "http://127.0.0.1:3031")!, token: "screenshot-fixture"),
                    theme: theme
                )
                .padding(20)
            }
            .background(Color(studioHex: theme.canvasColorHex))
            .navigationTitle("My profile")
        }
    }
}
#endif
#endif
