import { useEffect, useMemo, useState } from "react"
import { ActivityIndicator, BackHandler, Modal, Pressable, StyleSheet, Text, View } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { Directory, File, Paths } from "expo-file-system"
import { WebView } from "react-native-webview"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { mobileConfig } from "@/src/lib/config"
import { reportFileName, type BreezeFile } from "./breeze-logic"
import { haptic, rgba, staffShadow, type StaffTheme } from "./staff-theme"

type Loaded = { file: Awaited<ReturnType<typeof File.downloadFileAsync>>; base64: string }

// pdf.js draws the pages inside the app (Android has no built-in PDF view for an app's own files).
const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174"

function viewerHtml(base64: string, canvas: string) {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=4, user-scalable=yes">
<style>html,body{margin:0;background:${canvas};}#pages{padding:10px 8px 40px;display:flex;flex-direction:column;gap:10px;align-items:center}
canvas{background:#fff;border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.12);max-width:100%}</style>
<script src="${PDFJS}/pdf.min.js"></script></head><body><div id="pages"></div><script>
(function(){
  function say(t){ try { window.ReactNativeWebView.postMessage(t) } catch (e) {} }
  try {
    var raw = atob("${base64}"); var bytes = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    pdfjsLib.GlobalWorkerOptions.workerSrc = "${PDFJS}/pdf.worker.min.js";
    pdfjsLib.getDocument({ data: bytes }).promise.then(function (pdf) {
      var holder = document.getElementById("pages"); var chain = Promise.resolve();
      for (var n = 1; n <= pdf.numPages; n++) (function (number) {
        chain = chain.then(function () { return pdf.getPage(number) }).then(function (page) {
          var width = document.documentElement.clientWidth - 16;
          var base = page.getViewport({ scale: 1 }); var scale = width / base.width; var ratio = window.devicePixelRatio || 1;
          var viewport = page.getViewport({ scale: scale * ratio });
          var canvas = document.createElement("canvas"); canvas.width = viewport.width; canvas.height = viewport.height;
          canvas.style.width = (viewport.width / ratio) + "px"; canvas.style.height = (viewport.height / ratio) + "px";
          holder.appendChild(canvas);
          return page.render({ canvasContext: canvas.getContext("2d"), viewport: viewport }).promise.then(function () { if (number === 1) say("ready") });
        });
      })(n);
      return chain;
    }).catch(function () { say("failed") });
  } catch (e) { say("failed") }
})();
</script></body></html>`
}

/**
 * A Breeze report, full screen: fetched with the owner's login into the app's own space, drawn here,
 * with "Save to phone" (the owner picks a folder, e.g. Downloads) to keep it or send it on.
 */
export function BreezeReportViewer({ file, token, theme, onClose }: { file: BreezeFile | null; token: string; theme: StaffTheme; onClose: () => void }) {
  const insets = useSafeAreaInsets()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [problem, setProblem] = useState("")
  const [shown, setShown] = useState(false)
  const [drawFailed, setDrawFailed] = useState(false)
  const [saveNote, setSaveNote] = useState("")

  useEffect(() => {
    setLoaded(null); setProblem(""); setShown(false); setDrawFailed(false); setSaveNote("")
    if (!file) return
    let live = true
    ;(async () => {
      try {
        const name = `breeze-${file.url.replace(/[^a-z0-9]+/gi, "-").slice(-60)}.pdf`
        const target = new File(Paths.cache, name)
        const saved = await File.downloadFileAsync(`${mobileConfig.apiBaseUrl}${file.url}`, target, { headers: { Authorization: `Bearer ${token}` }, idempotent: true })
        const base64 = await saved.base64()
        // Every PDF starts "%PDF" ("JVBER" in base64); anything else is an error page.
        if (!base64.startsWith("JVBER")) throw new Error("not a pdf")
        if (live) setLoaded({ file: saved, base64 })
      } catch {
        if (live) setProblem("I couldn't open that report. Please try again in a moment.")
      }
    })()
    return () => { live = false }
  }, [file, token])

  useEffect(() => {
    if (!file) return
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => { onClose(); return true })
    return () => subscription.remove()
  }, [file, onClose])

  const html = useMemo(() => (loaded ? viewerHtml(loaded.base64, theme.canvas) : null), [loaded, theme.canvas])

  const save = async () => {
    if (!loaded || !file) return
    haptic.tap()
    try {
      const folder = await Directory.pickDirectoryAsync()
      const copy = folder.createFile(reportFileName(file), "application/pdf")
      copy.write(await loaded.file.bytes())
      haptic.success()
      setSaveNote("Saved. You'll find it in your Files app.")
    } catch {
      setSaveNote("")
    }
  }

  return <Modal visible={!!file} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
    <View style={{ flex: 1, backgroundColor: theme.canvas, paddingTop: insets.top }}>
      <View style={[styles.top, { borderBottomColor: theme.line }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close the report" hitSlop={8} onPress={() => { haptic.tap(); onClose() }}
          style={({ pressed }) => [styles.round, staffShadow.card, { backgroundColor: theme.surface, transform: [{ scale: pressed ? 0.94 : 1 }] }]}>
          <Ionicons name="close" size={22} color={theme.text} />
        </Pressable>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ color: theme.text, fontSize: 17, fontWeight: "800" }}>{file?.title || "Report"}</Text>
          {!!file?.subtitle && <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13, fontWeight: "600" }}>{file.subtitle}</Text>}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Save to phone" disabled={!loaded} onPress={() => void save()}
          style={({ pressed }) => [styles.save, { backgroundColor: theme.brand, opacity: loaded ? 1 : 0.45, transform: [{ scale: pressed ? 0.96 : 1 }] }]}>
          <Ionicons name="download-outline" size={18} color={theme.onBrand} />
          <Text style={{ color: theme.onBrand, fontSize: 14, fontWeight: "800" }}>Save</Text>
        </Pressable>
      </View>
      {!!saveNote && <Text style={[styles.note, { color: theme.deep, backgroundColor: theme.soft }]}>{saveNote}</Text>}
      <View style={{ flex: 1 }}>
        {html && !drawFailed && <WebView
          originWhitelist={["*"]}
          source={{ html, baseUrl: "https://cdnjs.cloudflare.com/" }}
          style={{ flex: 1, backgroundColor: theme.canvas }}
          onMessage={(event) => { if (event.nativeEvent.data === "ready") setShown(true); else if (event.nativeEvent.data === "failed") setDrawFailed(true) }}
          onError={() => setDrawFailed(true)}
          setBuiltInZoomControls
          setDisplayZoomControls={false}
          javaScriptEnabled
          incognito
        />}
        {(problem || drawFailed || !shown) && <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: theme.canvas }]}>
          {problem
            ? <Text style={[styles.message, { color: theme.danger }]}>{problem}</Text>
            : drawFailed
              ? <Text style={[styles.message, { color: theme.text }]}>I couldn&apos;t show the report here. Tap Save to keep it on your phone and open it from there.</Text>
              : <>
                <ActivityIndicator color={theme.deep} />
                <Text style={[styles.message, { color: theme.muted }]}>Getting your report…</Text>
              </>}
        </View>}
      </View>
      <View style={{ height: insets.bottom, backgroundColor: rgba(theme.canvas, 0.98) }} />
    </View>
  </Modal>
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  save: { flexDirection: "row", alignItems: "center", gap: 6, height: 44, paddingHorizontal: 16, borderRadius: 22 },
  note: { fontSize: 14, fontWeight: "700", paddingVertical: 10, paddingHorizontal: 16 },
  center: { alignItems: "center", justifyContent: "center", gap: 12, padding: 28 },
  message: { fontSize: 15, fontWeight: "600", textAlign: "center", lineHeight: 21 },
})
