// The image picker (owners' "Add a receipt") adds the CAMERA permission, and Google Play then treats
// a camera as REQUIRED, hiding the app from devices without one (tablets, Chromebooks). This config
// plugin says the camera is optional, so every member can still install the app.
const { withAndroidManifest } = require("expo/config-plugins")

const OPTIONAL_CAMERA_FEATURES = ["android.hardware.camera", "android.hardware.camera.autofocus"]

/** Add (or correct) <uses-feature android:name="…" android:required="false" /> for each camera feature. */
function addOptionalCameraFeatures(androidManifest) {
  const manifest = androidManifest.manifest
  manifest["uses-feature"] = Array.isArray(manifest["uses-feature"]) ? manifest["uses-feature"] : []
  for (const name of OPTIONAL_CAMERA_FEATURES) {
    const existing = manifest["uses-feature"].find((feature) => feature?.$?.["android:name"] === name)
    if (existing) {
      existing.$["android:required"] = "false"
    } else {
      manifest["uses-feature"].push({ $: { "android:name": name, "android:required": "false" } })
    }
  }
  return androidManifest
}

function withOptionalCamera(config) {
  return withAndroidManifest(config, (modConfig) => {
    modConfig.modResults = addOptionalCameraFeatures(modConfig.modResults)
    return modConfig
  })
}

module.exports = withOptionalCamera
module.exports.addOptionalCameraFeatures = addOptionalCameraFeatures
module.exports.OPTIONAL_CAMERA_FEATURES = OPTIONAL_CAMERA_FEATURES
