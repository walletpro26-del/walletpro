import manifest from '../../twa-manifest.json' with { type: 'json' }

const release = { versionCode: manifest.appVersionCode, versionName: manifest.appVersionName }
const previousPublicRelease = { versionCode: 140, versionName: '1.0.39' }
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

  async function loadLatest(assetMethod) {
    const asset = await load(release.versionCode, assetMethod)
    if (asset.status !== 404) return { asset, published: release }
    const previous = await load(previousPublicRelease.versionCode, assetMethod)
    return { asset: previous, published: previousPublicRelease }
  }

  if (path === '/api/android-release') {
    const { asset, published } = await loadLatest('HEAD')
    if (!asset.ok) return empty(asset.status === 404 ? 404 : 503)
    headers['Netlify-CDN-Cache-Control'] = 'public, s-maxage=60'
    return method === 'HEAD' ? empty(200) : Response.json(published, { headers })
  }

  const latest = path === '/downloads/WalletVibe-Direct.apk'
  const version = latest ? release.versionCode : Number(/^\/downloads\/WalletVibe-(\d{1,10})\.apk$/.exec(path)?.[1])
  if (!Number.isInteger(version) || version < firstRotatedVersion || version > release.versionCode) return empty(404)
  const { asset, published } = latest
    ? await loadLatest(method)
    : { asset: await load(version, method), published: { versionCode: version } }
  if (!asset.ok) return empty(asset.status === 404 ? 404 : 503)
  return new Response(method === 'HEAD' ? null : asset.body, {
    headers: {
      ...headers,
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': `attachment; filename="WalletVibe-${published.versionCode}.apk"`,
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
