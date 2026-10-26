import { useMemo } from "react"
import { StyleSheet, View } from "react-native"
import { WebView, type WebViewMessageEvent } from "react-native-webview"
import type { MobileVaultPlayback } from "@/src/types/mobile"

export type VaultPlayerReport = { position: number; furthest: number; duration: number | null }

// The page inside the player. "Furthest" starts where the member's earlier watching reached and only
// moves with normal playback from there, so skipping ahead doesn't count as watching; reports go out
// every few seconds while playing, on pause and at the end.
function playerHtml(url: string, resumeSeconds: number, watchedSeconds: number, reportEverySeconds: number) {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;height:100%;background:#000}video{width:100%;height:100%;background:#000}</style></head>
<body><video id="v" src=${JSON.stringify(url)} controls playsinline webkit-playsinline preload="metadata" controlsList="nodownload"></video>
<script>(function(){
var v=document.getElementById("v"),furthest=${Math.max(0, Number(watchedSeconds) || 0)},last=0,lastSent=0,lastF=-1,lastP=-1,resume=${Number(resumeSeconds) || 0},every=${Number(reportEverySeconds) * 1000};
function dur(){return isFinite(v.duration)&&v.duration>0?v.duration:null}
function send(force){var p=v.currentTime||0;if(!force&&Math.abs(furthest-lastF)<1&&Math.abs(p-lastP)<2)return;lastF=furthest;lastP=p;lastSent=Date.now();
window.ReactNativeWebView.postMessage(JSON.stringify({type:"progress",position:p,furthest:furthest,duration:dur()}))}
v.addEventListener("loadedmetadata",function(){var d=dur();if(resume>5&&(!d||resume<d-5))v.currentTime=resume;last=v.currentTime});
v.addEventListener("timeupdate",function(){var n=v.currentTime,s=n-last;if(s>=0&&s<=3&&!v.seeking&&last<=furthest+3)furthest=Math.max(furthest,n);last=n;if(!v.paused&&Date.now()-lastSent>=every)send(false)});
v.addEventListener("seeked",function(){last=v.currentTime});
v.addEventListener("pause",function(){send(false)});
v.addEventListener("ended",function(){var d=dur();if(d&&d-furthest<=3)furthest=d;send(true)});
})();</script></body></html>`
}

/** Plays one vault video inside the app. Uploaded videos report how far the member got; YouTube and Vimeo can't. */
export function VaultVideoPlayer({
  playback,
  resumeSeconds,
  watchedSeconds,
  reportEverySeconds,
  onReport,
}: {
  playback: MobileVaultPlayback
  resumeSeconds: number
  watchedSeconds: number
  reportEverySeconds: number
  onReport: (report: VaultPlayerReport) => void
}) {
  const source = useMemo(
    () =>
      playback.kind === "embed"
        ? { uri: playback.url }
        : { html: playerHtml(playback.url, resumeSeconds, watchedSeconds, reportEverySeconds), baseUrl: "https://www.thecurrent.app" },
    // The starting points only matter when a video first loads; later progress must not reload the player.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playback.kind, playback.url, reportEverySeconds]
  )

  function handleMessage(event: WebViewMessageEvent) {
    try {
      const message = JSON.parse(event.nativeEvent.data) as { type?: string; position?: number; furthest?: number; duration?: number | null }
      if (message.type !== "progress") return
      onReport({ position: Number(message.position) || 0, furthest: Number(message.furthest) || 0, duration: message.duration ?? null })
    } catch {
      // Ignore anything that isn't a progress report.
    }
  }

  return (
    <View style={styles.frame}>
      <WebView
        key={playback.url}
        source={source}
        style={styles.web}
        onMessage={handleMessage}
        allowsInlineMediaPlayback
        allowsFullscreenVideo
        mediaPlaybackRequiresUserAction
        javaScriptEnabled
        originWhitelist={["*"]}
        setSupportMultipleWindows={false}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  frame: { width: "100%", aspectRatio: 16 / 9, borderRadius: 16, overflow: "hidden", backgroundColor: "#000" },
  web: { flex: 1, backgroundColor: "#000" },
})
