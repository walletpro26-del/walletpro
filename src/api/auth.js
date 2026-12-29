import { auth } from '../firebase'
import {
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
} from 'firebase/auth'

export async function signIn(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email, password)
  const resolvedEmail = cred.user.email || ''
  return {
    success: true,
    uid: cred.user.uid,
    email: resolvedEmail,
    name: cred.user.displayName || resolvedEmail.split('@')[0] || 'User',
  }
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({
    prompt: 'select_account',
  })
  const cred = await signInWithPopup(auth, provider)
  const resolvedEmail = cred.user.email || ''
  return {
    success: true,
    uid: cred.user.uid,
    email: resolvedEmail,
    name: cred.user.displayName || resolvedEmail.split('@')[0] || 'User',
  }
}

export async function signOut() {
  await firebaseSignOut(auth)
}

export function onAuthChange(callback) {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      const resolvedEmail = user.email || ''
      callback({
        loggedIn: true,
        uid: user.uid,
        email: resolvedEmail,
        name: user.displayName || resolvedEmail.split('@')[0] || 'User',
      })
    } else {
      callback({ loggedIn: false, uid: null, email: '', name: '' })
    }
  })
}
