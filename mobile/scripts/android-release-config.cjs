const { releases } = require('../android-release-catalog.json')

function resolveAndroidRelease(env = process.env) {
  const studio = env.ANDROID_STUDIO
  // "none" lets a non-release EAS profile switch off a studio inherited from the build host
  // (eas.json refuses empty strings).
  if (!studio || studio === 'none') return null
  const release = releases[studio]
  if (!release) throw new Error(`Unknown ANDROID_STUDIO: ${studio}`)
  const expected = {
    EXPO_PUBLIC_STUDIO_SUBDOMAIN: studio,
    EXPO_PUBLIC_API_BASE_URL: release.baseURL,
    ANDROID_PACKAGE: release.package,
    EXPO_PUBLIC_ALLOW_SUBDOMAIN_OVERRIDE: '0',
  }
  for (const [name, value] of Object.entries(expected)) {
    if (env[name] && env[name] !== value) {
      throw new Error(`${name} conflicts with the ${studio} Android release`)
    }
  }
  return { ...release, studio }
}

module.exports = { resolveAndroidRelease }
