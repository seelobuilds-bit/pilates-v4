import { Linking, Pressable, StyleSheet, Text, View } from "react-native"
import { phoneLinkTarget } from "@/src/lib/phone-links"
import { mobileTheme, withOpacity } from "@/src/lib/theme"

// A client's phone number with Call and Text buttons that open the phone's own apps.
export function ClientPhoneActions({ phone, name, primaryColor }: { phone: string | null | undefined; name: string; primaryColor: string }) {
  const display = typeof phone === "string" ? phone.trim() : ""
  if (!display) return null
  const target = phoneLinkTarget(display)

  const open = (scheme: "tel" | "sms") => {
    if (!target) return
    void Linking.openURL(`${scheme}:${target}`).catch(() => undefined)
  }

  return (
    <View style={styles.row}>
      <Text style={styles.phoneText} selectable>
        {display}
      </Text>
      {target ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Call ${name}`}
            style={[styles.button, { borderColor: withOpacity(primaryColor, 0.35) }]}
            onPress={() => open("tel")}
          >
            <Text style={[styles.buttonText, { color: primaryColor }]}>Call</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Text ${name}`}
            style={[styles.button, { borderColor: withOpacity(primaryColor, 0.35) }]}
            onPress={() => open("sms")}
          >
            <Text style={[styles.buttonText, { color: primaryColor }]}>Text</Text>
          </Pressable>
        </>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 2,
  },
  phoneText: {
    color: mobileTheme.colors.text,
    fontSize: 13,
    fontWeight: "600",
  },
  button: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  buttonText: {
    fontSize: 12,
    fontWeight: "700",
  },
})
