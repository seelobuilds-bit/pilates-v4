import { useEffect, useMemo, useRef, useState } from "react"
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from "react-native"
import { Image } from "expo-image"
import { LinearGradient } from "expo-linear-gradient"
import { orbDataUri, orbShades } from "./breeze-logic"

/** Reduce Motion on the phone: the orb stays still. */
function useReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    let live = true
    AccessibilityInfo.isReduceMotionEnabled().then((value) => { if (live) setReduced(value) }).catch(() => undefined)
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced)
    return () => { live = false; subscription.remove() }
  }, [])
  return reduced
}

/**
 * Breeze's face (the web's option C): a glossy ball in the studio's colour wrapped in a ribbon of wind,
 * with two calm eyes. It floats gently, blinks every few seconds, and glows while Breeze is thinking.
 * The ball and ribbon are the web's own drawing; the eyes sit on top so they can blink.
 */
export function BreezeOrb({ size, color, thinking = false, still = false }: { size: number; color: string; thinking?: boolean; still?: boolean }) {
  const reduced = useReducedMotion()
  const moving = !still && !reduced
  const uri = useMemo(() => orbDataUri(color), [color])
  const shades = useMemo(() => orbShades(color), [color])
  const [drawFailed, setDrawFailed] = useState(false)
  // The eyes wait for the ball, so they never float on their own while it is drawn.
  const [drawn, setDrawn] = useState(false)
  const eyesOn = drawn || drawFailed
  const float = useRef(new Animated.Value(0)).current
  const blink = useRef(new Animated.Value(1)).current
  const glow = useRef(new Animated.Value(0)).current

  useEffect(() => {
    if (!moving) { float.setValue(0); return }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(float, { toValue: 1, duration: 1500, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(float, { toValue: 0, duration: 1500, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]))
    loop.start()
    return () => loop.stop()
  }, [float, moving])

  useEffect(() => {
    if (!moving) return
    let timer: ReturnType<typeof setTimeout>
    const next = () => {
      timer = setTimeout(() => {
        Animated.sequence([
          Animated.timing(blink, { toValue: 0.12, duration: 70, useNativeDriver: true }),
          Animated.timing(blink, { toValue: 1, duration: 120, useNativeDriver: true }),
        ]).start(next)
      }, 4000 + Math.random() * 2000)
    }
    next()
    return () => clearTimeout(timer)
  }, [blink, moving])

  useEffect(() => {
    if (!thinking) { glow.setValue(0); return }
    const loop = Animated.loop(Animated.timing(glow, { toValue: 1, duration: 1300, easing: Easing.out(Easing.quad), useNativeDriver: true }))
    loop.start()
    return () => { loop.stop(); glow.setValue(0) }
  }, [glow, thinking])

  const unit = size / 96
  const ball = 68 * unit
  const eye = { width: 6.4 * unit, height: 12.5 * unit, borderRadius: 3.2 * unit }
  const translateY = float.interpolate({ inputRange: [0, 1], outputRange: [0, -Math.max(1.5, size * 0.035)] })

  return <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
    {thinking && <Animated.View pointerEvents="none" style={{
      position: "absolute", left: 14 * unit, top: 12 * unit, width: ball, height: ball, borderRadius: ball / 2, backgroundColor: shades.mid,
      opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] }),
      transform: [{ scale: glow.interpolate({ inputRange: [0, 1], outputRange: [1, 1.45] }) }],
    }} />}
    <Animated.View style={{ width: size, height: size, transform: [{ translateY }] }}>
      {drawFailed
        ? <View style={{ position: "absolute", left: 14 * unit, top: 12 * unit, width: ball, height: ball, borderRadius: ball / 2, overflow: "hidden" }}>
          <LinearGradient colors={[shades.light, shades.mid, shades.dark]} locations={[0, 0.6, 1]} start={{ x: 0.2, y: 0.1 }} end={{ x: 0.85, y: 0.95 }} style={StyleSheet.absoluteFill} />
          <View style={{ position: "absolute", left: 10 * unit, top: 8 * unit, width: 26 * unit, height: 14 * unit, borderRadius: 13 * unit, backgroundColor: "rgba(255,255,255,0.28)", transform: [{ rotate: "-28deg" }] }} />
        </View>
        : <Image source={{ uri }} style={{ width: size, height: size }} contentFit="contain" cachePolicy="memory" onLoad={() => setDrawn(true)} onError={() => setDrawFailed(true)} />}
      {eyesOn && <Animated.View style={[eye, styles.eye, { left: 35.5 * unit, top: 38 * unit, transform: [{ scaleY: blink }] }]} />}
      {eyesOn && <Animated.View style={[eye, styles.eye, { left: 54 * unit, top: 38 * unit, transform: [{ scaleY: blink }] }]} />}
    </Animated.View>
  </View>
}

const styles = StyleSheet.create({
  eye: { position: "absolute", backgroundColor: "#FFFFFF" },
})
