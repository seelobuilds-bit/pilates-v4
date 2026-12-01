import { useMemo } from "react"
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { breezeLinkTarget, parseBreezeMarkdown, type BreezeBlock, type BreezeInline } from "./breeze-logic"
import { haptic, rgba, type StaffTheme } from "./staff-theme"

type OpenLink = (url: string) => void

const BODY = { fontSize: 16, lineHeight: 23, fontWeight: "500" as const }

/** Breeze's answer: paragraphs, headings, lists, tables, bold, code and dashboard links. */
export function BreezeAnswerText({ text, theme, baseUrl, onOpenLink }: { text: string; theme: StaffTheme; baseUrl: string; onOpenLink: OpenLink }) {
  const blocks = useMemo(() => parseBreezeMarkdown(text), [text])
  return <View style={{ gap: 10 }}>
    {blocks.map((block, index) => <Block key={index} block={block} theme={theme} baseUrl={baseUrl} onOpenLink={onOpenLink} />)}
  </View>
}

function Block({ block, theme, baseUrl, onOpenLink }: { block: BreezeBlock; theme: StaffTheme; baseUrl: string; onOpenLink: OpenLink }) {
  if (block.type === "heading") {
    return <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 17, lineHeight: 23, fontWeight: "800", letterSpacing: -0.3 }}>
      <Inlines parts={block.inlines} theme={theme} />
    </Text>
  }
  if (block.type === "list") {
    return <View style={{ gap: 6 }}>
      {block.items.map((item, index) => <View key={index} style={{ flexDirection: "row", gap: 8 }}>
        <Text style={[BODY, { color: theme.deep, fontWeight: "800", minWidth: block.ordered ? 20 : 12 }]}>{block.ordered ? `${index + 1}.` : "•"}</Text>
        <View style={{ flex: 1 }}><Paragraph parts={item} theme={theme} baseUrl={baseUrl} onOpenLink={onOpenLink} /></View>
      </View>)}
    </View>
  }
  if (block.type === "table") return <Table head={block.head} rows={block.rows} theme={theme} />
  return <Paragraph parts={block.inlines} theme={theme} baseUrl={baseUrl} onOpenLink={onOpenLink} />
}

/**
 * Text with its links. The "talk to the CURRENT team" link becomes a pill under the text;
 * other dashboard links stay in the line and open the website page in the app's browser.
 */
function Paragraph({ parts, theme, baseUrl, onOpenLink }: { parts: BreezeInline[]; theme: StaffTheme; baseUrl: string; onOpenLink: OpenLink }) {
  const team = parts.filter((part) => part.type === "link" && breezeLinkTarget(part.href, baseUrl)?.kind === "team")
  const inline = parts.filter((part) => !team.includes(part))
  const hasText = inline.some((part) => part.text.trim().length > 0)
  return <View style={{ gap: 8 }}>
    {hasText && <Text style={[BODY, { color: theme.text }]}><Inlines parts={inline} theme={theme} baseUrl={baseUrl} onOpenLink={onOpenLink} /></Text>}
    {team.map((part, index) => {
      const target = breezeLinkTarget((part as { href: string }).href, baseUrl)
      return <Pressable key={index} accessibilityRole="link" accessibilityLabel="Message the CURRENT team"
        onPress={() => { haptic.tap(); if (target) onOpenLink(target.url) }}
        style={({ pressed }) => [styles.teamPill, { backgroundColor: theme.brand, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
        <Ionicons name="chatbubbles" size={17} color={theme.onBrand} />
        <Text style={{ color: theme.onBrand, fontSize: 15, fontWeight: "800" }}>Message the CURRENT team</Text>
      </Pressable>
    })}
  </View>
}

function Inlines({ parts, theme, baseUrl, onOpenLink }: { parts: BreezeInline[]; theme: StaffTheme; baseUrl?: string; onOpenLink?: OpenLink }) {
  return <>
    {parts.map((part, index) => {
      if (part.type === "bold") return <Text key={index} style={{ fontWeight: "800" }}>{part.text}</Text>
      if (part.type === "code") return <Text key={index} style={{ fontFamily: "monospace", backgroundColor: rgba(theme.text, 0.06), fontSize: 14 }}>{` ${part.text} `}</Text>
      if (part.type === "link") {
        const target = baseUrl ? breezeLinkTarget(part.href, baseUrl) : null
        if (!target || !onOpenLink) return <Text key={index}>{part.text}</Text>
        return <Text key={index} accessibilityRole="link" suppressHighlighting={false} onPress={() => { haptic.tap(); onOpenLink(target.url) }}
          style={{ color: theme.deep, fontWeight: "700", textDecorationLine: "underline" }}>{part.text}</Text>
      }
      return <Text key={index}>{part.text}</Text>
    })}
  </>
}

/** A grid that scrolls sideways when it is wider than the bubble. */
function Table({ head, rows, theme }: { head: BreezeInline[][]; rows: BreezeInline[][][]; theme: StaffTheme }) {
  const columns = Math.max(head.length, ...rows.map((row) => row.length))
  // One width per column (from its longest cell) so the columns line up row to row.
  const widths = Array.from({ length: columns }, (_, index) => {
    const longest = Math.max(...[head, ...rows].map((row) => (row[index] || []).map((part) => part.text).join("").length))
    return Math.max(84, Math.min(220, longest * 8 + 22))
  })
  const cell = (parts: BreezeInline[] | undefined, key: number, header: boolean) => <View key={key} style={[styles.cell, { borderColor: theme.line, width: widths[key] }]}>
    <Text style={{ color: theme.text, fontSize: 14, lineHeight: 19, fontWeight: header ? "800" : "500" }}><Inlines parts={parts || []} theme={theme} /></Text>
  </View>
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 4 }}
    style={[styles.table, { borderColor: theme.line }]}>
    <View>
      <View style={{ flexDirection: "row", backgroundColor: theme.soft }}>{Array.from({ length: columns }, (_, index) => cell(head[index], index, true))}</View>
      {rows.map((row, rowIndex) => <View key={rowIndex} style={{ flexDirection: "row", backgroundColor: rowIndex % 2 ? rgba(theme.text, 0.025) : "transparent" }}>
        {Array.from({ length: columns }, (_, index) => cell(row[index], index, false))}
      </View>)}
    </View>
  </ScrollView>
}

const styles = StyleSheet.create({
  teamPill: { flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", minHeight: 44, paddingHorizontal: 18, borderRadius: 22 },
  table: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, flexGrow: 0 },
  cell: { paddingVertical: 8, paddingHorizontal: 10, borderRightWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
})
