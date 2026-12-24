import manifest from '../../twa-manifest.json' with { type: 'json' }

const release = { versionCode: manifest.appVersionCode, versionName: manifest.appVersionName }
const releaseOrigin = 'https://github.com/walletpro26-del/walletpro/releases/download/'
const firstRotatedVersion = 109

export const config = { path: ['/api/android-release', '/downloads/:file'] }

function fetchRelease(version, method) {
  const asset = releaseOrigin + `android-${version}/WalletVibe-${version}.apk`
  return fetch(asset, { method, signal: AbortSignal.timeout(8000) })
}

export async function serveAndroidRelease(request, load = fetchRelease) {
  const method = request.method
  const path = new URL(request.url).pathname
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  const empty = (status, extraHeaders) => new Response(null, { status, headers: { ...headers, ...extraHeaders } })
  if (method !== 'GET' && method !== 'HEAD') return empty(405, { Allow: 'GET, HEAD' })

  if (path === '/api/android-release') {
    const asset = await load(release.versionCode, 'HEAD')
    if (!asset.ok) return empty(asset.status === 404 ? 404 : 503)
    headers['Netlify-CDN-Cache-Control'] = 'public, s-maxage=60'
    return method === 'HEAD' ? empty(200) : Response.json(release, { headers })
  }

  const latest = path === '/downloads/WalletVibe-Direct.apk'
  const version = latest ? release.versionCode : Number(/^\/downloads\/WalletVibe-(\d{1,10})\.apk$/.exec(path)?.[1])
  if (!Number.isInteger(version) || version < firstRotatedVersion || version > release.versionCode) return empty(404)
  const asset = await load(version, method)
  if (!asset.ok) return empty(asset.status === 404 ? 404 : 503)
  return new Response(method === 'HEAD' ? null : asset.body, {
    headers: {
      ...headers,
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': `attachment; filename="WalletVibe-${version}.apk"`,
    },
  })
}

export default async function handler(request) {
  try {
    return await serveAndroidRelease(request)
  } catch {
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
