import { Ionicons } from "@expo/vector-icons"
import { useCallback, useEffect, useState } from "react"
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native"
import { mobileApi } from "@/src/lib/api"
import { getStudioPrimaryColor, mobileTheme } from "@/src/lib/theme"
import type { MobileClientPersonalNotes } from "@/src/types/mobile"

const fields = [
  { key: "classNotes", label: "Notes for Teachers" },
  { key: "healthIssues", label: "Health Issues" },
] as const

export function ClientPersonalNotes({ token }: { token: string }) {
  const [notes, setNotes] = useState<MobileClientPersonalNotes | null>(null)
  const [editing, setEditing] = useState<keyof MobileClientPersonalNotes | null>(null)
  const [draft, setDraft] = useState("")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const primaryColor = getStudioPrimaryColor()

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setNotes(await mobileApi.clientPersonalNotes(token))
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not load your notes. Please try again.")
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => { void load() }, [load])

  async function save() {
    if (!editing || saving) return
    setSaving(true)
    setError(null)
    try {
      setNotes(await mobileApi.updateClientPersonalNotes(token, { [editing]: draft }))
      setEditing(null)
      setSaved(true)
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save your notes. Please try again.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Your notes</Text>
      <Text style={styles.text}>These notes are visible to your studio and teachers before class. You can update or remove them anytime.</Text>
      {loading ? <ActivityIndicator color={primaryColor} accessibilityLabel="Loading notes" /> : null}
      {!loading && notes ? fields.map(({ key, label }) => (
        <View key={key} style={styles.field}>
          <View style={styles.header}>
            <Text style={styles.title}>{label}</Text>
            {editing !== key ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${label}`} disabled={editing !== null} style={styles.edit} onPress={() => {
                setEditing(key); setDraft(notes[key] || ""); setError(null); setSaved(false)
              }}>
                <Ionicons name="pencil-outline" size={18} color={primaryColor} />
                <Text style={{ color: primaryColor }}>Edit</Text>
              </Pressable>
            ) : null}
          </View>
          {editing === key ? (
            <>
              <TextInput accessibilityLabel={label} value={draft} onChangeText={setDraft} multiline maxLength={5000} autoFocus editable={!saving} style={styles.input} placeholder="Enter your notes" placeholderTextColor={mobileTheme.colors.textSubtle} />
              <View style={styles.actions}>
                <Pressable accessibilityRole="button" style={[styles.button, { backgroundColor: primaryColor }]} disabled={saving} onPress={() => void save()}>
                  <Text style={styles.buttonText}>{saving ? "Saving..." : "Save"}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" style={styles.edit} disabled={saving} onPress={() => { setEditing(null); setError(null) }}>
                  <Text style={styles.text}>Cancel</Text>
                </Pressable>
              </View>
            </>
          ) : <Text style={styles.text}>{notes[key] || "Not provided"}</Text>}
        </View>
      )) : null}
      {error ? <Text accessibilityRole="alert" style={{ color: "#b91c1c" }}>{error}</Text> : null}
      {!loading && !notes ? <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.edit}><Text style={{ color: primaryColor }}>Retry</Text></Pressable> : null}
      {saved ? <Text accessibilityLiveRegion="polite" style={styles.text}>Notes saved.</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { padding: 12, gap: 12, borderRadius: mobileTheme.radius.lg, borderWidth: 1, borderColor: mobileTheme.colors.border, backgroundColor: mobileTheme.colors.surface },
  title: { color: mobileTheme.colors.text, fontWeight: "700", flexShrink: 1 },
  text: { color: mobileTheme.colors.textMuted },
  field: { gap: 8 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  edit: { flexDirection: "row", alignItems: "center", padding: 12, gap: 6 },
  input: { minHeight: 110, borderWidth: 1, borderColor: mobileTheme.colors.border, borderRadius: 10, padding: 12, textAlignVertical: "top", color: mobileTheme.colors.text },
  actions: { flexDirection: "row", gap: 12, alignItems: "center" },
  button: { borderRadius: 10, paddingHorizontal: 20, paddingVertical: 12 },
  buttonText: { color: "white", fontWeight: "700" },
})
