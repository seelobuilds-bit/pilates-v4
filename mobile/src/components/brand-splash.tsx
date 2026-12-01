import { useEffect, useRef, useState } from "react"
import { Animated, Easing, StyleSheet, Text, View } from "react-native"
import { Image } from "expo-image"
import { LinearGradient } from "expo-linear-gradient"
import { mobileConfig } from "@/src/lib/config"
import { getStudioAppDisplayName, getStudioBrandingFoundation } from "@/src/lib/theme"
import { rgba, useMemberTheme } from "./member/member-theme"

/**
 * The studio's own loading screen: its logo (or name) on a soft wash of its colour, with three
 * gently pulsing dots. Used while the app starts and while signing out.
 */
export function BrandSplash({ caption }: { caption?: string }) {
  const theme = useMemberTheme()
  const branding = getStudioBrandingFoundation()?.branding
  const logoUrl = branding?.logoUrl || null
  const name = getStudioAppDisplayName(mobileConfig.studioName)
  const [logoFailed, setLogoFailed] = useState(false)
  const rise = useRef(new Animated.Value(0)).current
  const pulse = useRef(new Animated.Value(0)).current

  useEffect(() => {
    Animated.timing(rise, { toValue: 1, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start()
    const loop = Animated.loop(Animated.timing(pulse, { toValue: 1, duration: 1200, easing: Easing.linear, useNativeDriver: true }))
    loop.start()
    return () => loop.stop()
  }, [pulse, rise])

  return <View accessibilityRole="progressbar" accessibilityLabel={caption || `Opening ${name}`} style={[StyleSheet.absoluteFill, { backgroundColor: theme.canvas }]}>
    <LinearGradient colors={[rgba(theme.brand, 0.22), rgba(theme.brand, 0.06), theme.canvas]} locations={[0, 0.55, 1]} style={StyleSheet.absoluteFill} />
    <Animated.View style={[styles.center, { opacity: rise, transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }]}>
      {logoUrl && !logoFailed
        ? <Image source={{ uri: logoUrl }} contentFit="contain" style={styles.logo} accessible={false} onError={() => setLogoFailed(true)} transition={0} />
        : <Text numberOfLines={2} style={[styles.name, { color: theme.text }]}>{name}</Text>}
      <View style={styles.dots}>
        {[0, 1, 2].map((index) => {
          const start = index / 3
          const opacity = pulse.interpolate({
            inputRange: [0, start, Math.min(1, start + 0.2), Math.min(1, start + 0.45), 1],
            outputRange: [0.25, 0.25, 1, 0.25, 0.25],
            extrapolate: "clamp",
          })
          return <Animated.View key={index} style={[styles.dot, { backgroundColor: theme.deep, opacity }]} />
        })}
      </View>
      {!!caption && <Text style={[styles.caption, { color: theme.muted }]}>{caption}</Text>}
    </Animated.View>
  </View>
}

/** A splash that fades out instead of vanishing. */
export function FadingBrandSplash({ visible, caption }: { visible: boolean; caption?: string }) {
  const opacity = useRef(new Animated.Value(visible ? 1 : 0)).current
  const [mounted, setMounted] = useState(visible)
  useEffect(() => {
    if (visible) {
      setMounted(true)
      Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: true }).start()
    } else {
      Animated.timing(opacity, { toValue: 0, duration: 320, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(({ finished }) => {
        if (finished) setMounted(false)
      })
    }
  }, [opacity, visible])
  if (!mounted) return null
  return <Animated.View pointerEvents={visible ? "auto" : "none"} style={[StyleSheet.absoluteFill, { opacity, zIndex: 100, elevation: 100 }]}>
    <BrandSplash caption={caption} />
  </Animated.View>
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 40, gap: 26 },
  logo: { width: 220, height: 96 },
  name: { fontSize: 34, fontWeight: "800", letterSpacing: -1.2, textAlign: "center" },
  dots: { flexDirection: "row", gap: 9 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  caption: { fontSize: 15, fontWeight: "600", marginTop: -8 },
})
