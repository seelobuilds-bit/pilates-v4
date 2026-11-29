import { Alert, Linking, Text, type StyleProp, type TextStyle } from "react-native"
import { shortLinkSegments } from "@/src/lib/short-links"

/**
 * Message text for the new member look: web addresses show as short labels. A tap opens the
 * link; a long press shows the full address first.
 */
export function MemberLinkedText({ text, style, linkColor }: { text: string; style?: StyleProp<TextStyle>; linkColor: string }) {
  const open = (href: string) => {
    void Linking.openURL(href).catch(() => Alert.alert("Couldn't open that link", href))
  }
  return (
    <Text style={style}>
      {shortLinkSegments(text).map((segment, index) =>
        segment.kind === "text" ? (
          segment.text
        ) : (
          <Text
            key={`${index}-${segment.href}`}
            accessibilityRole="link"
            accessibilityHint="Opens in your browser. Press and hold to see the full address."
            style={{ color: linkColor, textDecorationLine: "underline", fontWeight: "600" }}
            onPress={() => open(segment.href)}
            onLongPress={() =>
              Alert.alert(segment.label, segment.href, [
                { text: "Cancel", style: "cancel" },
                { text: "Open", onPress: () => open(segment.href) },
              ])
            }
          >
            {segment.label}
          </Text>
        )
      )}
    </Text>
  )
}
