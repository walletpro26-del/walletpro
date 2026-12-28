import { auth } from '../firebase'

export async function fetchFirestoreUsage({ force = false, signal } = {}) {
  const currentUser = auth?.currentUser
  if (!currentUser) {
    const err = new Error('Sign in as administrator to fetch Google Cloud usage.')
    err.code = 'UNAUTHENTICATED'
    throw err
  }
  const token = await currentUser.getIdToken()
  const url = force ? '/.netlify/functions/firestore-usage?force=1' : '/.netlify/functions/firestore-usage'
  const res = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    signal,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  })

  const contentType = res.headers.get('content-type') || ''
  if (!contentType.includes('application/json')) {
    const err = new Error('Live GCP metrics endpoint is unavailable in this environment.')
    err.code = 'ENDPOINT_UNAVAILABLE'
    throw err
  }

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data?.error || 'Could not fetch Google Cloud usage.')
    err.code = data?.code || `HTTP_${res.status}`
    err.status = res.status
    throw err
  }
  return data
}
