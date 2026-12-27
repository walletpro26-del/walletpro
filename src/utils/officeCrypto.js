import CFB from 'cfb'
import aesjs from 'aes-js'

const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]

const BLOCK_KEY_VERIFIER_HASH_INPUT = new Uint8Array([0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79])
const BLOCK_KEY_VERIFIER_HASH_VALUE = new Uint8Array([0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e])
const BLOCK_KEY_ENCRYPTED_KEY_VALUE = new Uint8Array([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6])

const HASH_MAP = {
  SHA1: 'SHA-1',
  'SHA-1': 'SHA-1',
  SHA256: 'SHA-256',
  'SHA-256': 'SHA-256',
  SHA384: 'SHA-384',
  'SHA-384': 'SHA-384',
  SHA512: 'SHA-512',
  'SHA-512': 'SHA-512',
}

function concatBytes(...arrays) {
  let total = 0
  for (const a of arrays) total += a.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const a of arrays) {
    out.set(a, offset)
    offset += a.length
  }
  return out
}

function uint32LE(value) {
  const out = new Uint8Array(4)
  out[0] = value & 0xff
  out[1] = (value >>> 8) & 0xff
  out[2] = (value >>> 16) & 0xff
  out[3] = (value >>> 24) & 0xff
  return out
}

function readUint32LE(bytes, offset) {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0
}

function readUint64LE(bytes, offset) {
  const lo = readUint32LE(bytes, offset)
  const hi = readUint32LE(bytes, offset + 4)
  return lo + hi * 0x100000000
}

function utf16LE(str) {
  const out = new Uint8Array(str.length * 2)
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i)
    out[i * 2] = code & 0xff
    out[i * 2 + 1] = (code >>> 8) & 0xff
  }
  return out
}

function base64ToBytes(b64) {
  if (typeof atob === 'function') {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
    return out
  }
  return new Uint8Array(Buffer.from(b64, 'base64'))
}

function equalBytes(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i]
  return diff === 0
}

async function digestBytes(hashAlg, bytes) {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('Web Crypto is unavailable in this browser.')
  const res = await subtle.digest(hashAlg, bytes)
  return new Uint8Array(res)
}

function aesCbcDecryptRaw(keyBytes, ivBytes, cipherBytes) {
  const blockSize = 16
  const usableLen = cipherBytes.length - (cipherBytes.length % blockSize)
  const slice = usableLen === cipherBytes.length ? cipherBytes : cipherBytes.subarray(0, usableLen)
  const cbc = new aesjs.ModeOfOperation.cbc(keyBytes, ivBytes.subarray(0, blockSize))
  return new Uint8Array(cbc.decrypt(slice))
}

function aesEcbDecryptRaw(keyBytes, cipherBytes) {
  const ecb = new aesjs.ModeOfOperation.ecb(keyBytes)
  return new Uint8Array(ecb.decrypt(cipherBytes))
}

function adjustKeyLength(bytes, targetLen, fill = 0x36) {
  if (bytes.length === targetLen) return bytes
  if (bytes.length > targetLen) return bytes.subarray(0, targetLen)
  const out = new Uint8Array(targetLen)
  out.fill(fill)
  out.set(bytes, 0)
  return out
}

function extractXmlAttr(xml, tagPattern, attrName) {
  const tagMatch = xml.match(tagPattern)
  if (!tagMatch) return ''
  const re = new RegExp(`\\b${attrName}="([^"]*)"`)
  const m = tagMatch[0].match(re)
  return m ? m[1] : ''
}

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  throw new Error('Expected binary file data.')
}

export function isOleCompoundFile(input) {
  const bytes = toUint8Array(input)
  if (bytes.length < 8) return false
  for (let i = 0; i < OLE_SIGNATURE.length; i += 1) {
    if (bytes[i] !== OLE_SIGNATURE[i]) return false
  }
  return true
}

/**
 * Returns true if the binary buffer is a password-protected OOXML (.xlsx/.docx)
 * OLE2 container (as opposed to an unencrypted legacy .xls binary workbook).
 */
export function isEncryptedOfficeFile(input) {
  const bytes = toUint8Array(input)
  if (!isOleCompoundFile(bytes)) return false
  try {
    const container = CFB.read(bytes, { type: 'array' })
    return Boolean(CFB.find(container, 'EncryptionInfo') && CFB.find(container, 'EncryptedPackage'))
  } catch {
    return false
  }
}

export class OfficePasswordError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'OfficePasswordError'
    this.code = code // 'PASSWORD_REQUIRED' | 'WRONG_PASSWORD' | 'UNSUPPORTED_ENCRYPTION'
  }
}

async function deriveAgileBaseHash(hashAlg, salt, password, spinCount) {
  const passBytes = utf16LE(password)
  let h = await digestBytes(hashAlg, concatBytes(salt, passBytes))
  const iterBuf = new Uint8Array(4 + h.length)
  for (let i = 0; i < spinCount; i += 1) {
    iterBuf[0] = i & 0xff
    iterBuf[1] = (i >>> 8) & 0xff
    iterBuf[2] = (i >>> 16) & 0xff
    iterBuf[3] = (i >>> 24) & 0xff
    iterBuf.set(h, 4)
    h = await digestBytes(hashAlg, iterBuf)
  }
  return h
}

async function decryptAgilePackage(infoBytes, packageBytes, password) {
  const xml = new TextDecoder('utf-8').decode(infoBytes.subarray(8))

  const keyDataSaltB64 = extractXmlAttr(xml, /<keyData\b[^>]*>/, 'saltValue')
  const keyDataHashRaw = extractXmlAttr(xml, /<keyData\b[^>]*>/, 'hashAlgorithm')
  const keyDataBits = Number(extractXmlAttr(xml, /<keyData\b[^>]*>/, 'keyBits') || 128)
  const keyDataBlockSize = Number(extractXmlAttr(xml, /<keyData\b[^>]*>/, 'blockSize') || 16)

  const encKeyTag = /<p:encryptedKey\b[^>]*>|<encryptedKey\b[^>]*>/
  const passSaltB64 = extractXmlAttr(xml, encKeyTag, 'saltValue')
  const passHashRaw = extractXmlAttr(xml, encKeyTag, 'hashAlgorithm')
  const passKeyBits = Number(extractXmlAttr(xml, encKeyTag, 'keyBits') || 128)
  const spinCount = Number(extractXmlAttr(xml, encKeyTag, 'spinCount') || 100000)
  const encVerifierInputB64 = extractXmlAttr(xml, encKeyTag, 'encryptedVerifierHashInput')
  const encVerifierValueB64 = extractXmlAttr(xml, encKeyTag, 'encryptedVerifierHashValue')
  const encKeyValueB64 = extractXmlAttr(xml, encKeyTag, 'encryptedKeyValue')

  const passHashAlg = HASH_MAP[passHashRaw?.toUpperCase?.()]
  const keyDataHashAlg = HASH_MAP[keyDataHashRaw?.toUpperCase?.()]
  if (!passHashAlg || !keyDataHashAlg || !passSaltB64 || !keyDataSaltB64 || !encKeyValueB64) {
    throw new OfficePasswordError('UNSUPPORTED_ENCRYPTION', 'Unsupported Excel encryption configuration.')
  }

  const passSalt = base64ToBytes(passSaltB64)
  const keyDataSalt = base64ToBytes(keyDataSaltB64)
  const passKeyLen = passKeyBits / 8
  const packageKeyLen = keyDataBits / 8

  const baseHash = await deriveAgileBaseHash(passHashAlg, passSalt, password, spinCount)

  // Verify password against verifier hash input/value
  if (encVerifierInputB64 && encVerifierValueB64) {
    const kInput = adjustKeyLength(
      await digestBytes(passHashAlg, concatBytes(baseHash, BLOCK_KEY_VERIFIER_HASH_INPUT)),
      passKeyLen
    )
    const kValue = adjustKeyLength(
      await digestBytes(passHashAlg, concatBytes(baseHash, BLOCK_KEY_VERIFIER_HASH_VALUE)),
      passKeyLen
    )
    const verifierInput = aesCbcDecryptRaw(kInput, passSalt, base64ToBytes(encVerifierInputB64))
    const decryptedHash = aesCbcDecryptRaw(kValue, passSalt, base64ToBytes(encVerifierValueB64))
    const computedHash = await digestBytes(passHashAlg, verifierInput)
    if (!equalBytes(computedHash, decryptedHash.subarray(0, computedHash.length))) {
      throw new OfficePasswordError('WRONG_PASSWORD', 'Incorrect password for this Excel statement.')
    }
  }

  // Decrypt package secret key
  const kSecret = adjustKeyLength(
    await digestBytes(passHashAlg, concatBytes(baseHash, BLOCK_KEY_ENCRYPTED_KEY_VALUE)),
    passKeyLen
  )
  const secretKey = aesCbcDecryptRaw(kSecret, passSalt, base64ToBytes(encKeyValueB64)).subarray(0, packageKeyLen)

  // Decrypt 4096-byte segments from EncryptedPackage
  const totalPlainSize = readUint64LE(packageBytes, 0)
  const encBody = packageBytes.subarray(8)
  const segmentSize = 4096
  const out = new Uint8Array(encBody.length)

  for (let offset = 0, segIdx = 0; offset < encBody.length; offset += segmentSize, segIdx += 1) {
    const chunk = encBody.subarray(offset, Math.min(offset + segmentSize, encBody.length))
    const segIv = (await digestBytes(keyDataHashAlg, concatBytes(keyDataSalt, uint32LE(segIdx)))).subarray(0, keyDataBlockSize)
    const paddedChunk = chunk.length % 16 === 0
      ? chunk
      : concatBytes(chunk, new Uint8Array(16 - (chunk.length % 16)))
    const plainChunk = aesCbcDecryptRaw(secretKey, segIv, paddedChunk)
    out.set(plainChunk.subarray(0, Math.min(chunk.length, out.length - offset)), offset)
  }

  const finalBytes = out.subarray(0, totalPlainSize)
  // Sanity-check PK zip magic header (0x50 0x4B)
  if (finalBytes.length < 4 || finalBytes[0] !== 0x50 || finalBytes[1] !== 0x4b) {
    throw new OfficePasswordError('WRONG_PASSWORD', 'Incorrect password for this Excel statement.')
  }
  return finalBytes
}

async function decryptStandardPackage(infoBytes, packageBytes, password) {
  // ECMA-376 Standard Encryption (ver 2/3/4, SHA-1 + AES-ECB)
  const headerSize = readUint32LE(infoBytes, 8)
  const headerBytes = infoBytes.subarray(12, 12 + headerSize)
  const keySizeBits = readUint32LE(headerBytes, 16) || 128
  const keyLen = keySizeBits / 8

  const verifierOffset = 12 + headerSize
  const saltSize = readUint32LE(infoBytes, verifierOffset)
  const salt = infoBytes.subarray(verifierOffset + 4, verifierOffset + 4 + saltSize)
  const encVerifier = infoBytes.subarray(verifierOffset + 20, verifierOffset + 36)
  const verifierHashSize = readUint32LE(infoBytes, verifierOffset + 36)
  const encVerifierHash = infoBytes.subarray(verifierOffset + 40, verifierOffset + 72)

  let h = await digestBytes('SHA-1', concatBytes(salt, utf16LE(password)))
  const iterBuf = new Uint8Array(4 + h.length)
  for (let i = 0; i < 50000; i += 1) {
    iterBuf[0] = i & 0xff
    iterBuf[1] = (i >>> 8) & 0xff
    iterBuf[2] = (i >>> 16) & 0xff
    iterBuf[3] = (i >>> 24) & 0xff
    iterBuf.set(h, 4)
    h = await digestBytes('SHA-1', iterBuf)
  }

  const hFinal = await digestBytes('SHA-1', concatBytes(h, new Uint8Array(4)))
  const x1Base = new Uint8Array(64).fill(0x36)
  const x2Base = new Uint8Array(64).fill(0x5c)
  for (let i = 0; i < hFinal.length; i += 1) {
    x1Base[i] ^= hFinal[i]
    x2Base[i] ^= hFinal[i]
  }
  const x1 = await digestBytes('SHA-1', x1Base)
  const x2 = await digestBytes('SHA-1', x2Base)
  const secretKey = concatBytes(x1, x2).subarray(0, keyLen)

  const verifier = aesEcbDecryptRaw(secretKey, encVerifier)
  const verifierHash = aesEcbDecryptRaw(secretKey, encVerifierHash)
  const computedHash = await digestBytes('SHA-1', verifier)
  if (!equalBytes(computedHash.subarray(0, verifierHashSize), verifierHash.subarray(0, verifierHashSize))) {
    throw new OfficePasswordError('WRONG_PASSWORD', 'Incorrect password for this Excel statement.')
  }

  const totalPlainSize = readUint64LE(packageBytes, 0)
  const plainBytes = aesEcbDecryptRaw(secretKey, packageBytes.subarray(8)).subarray(0, totalPlainSize)
  if (plainBytes.length < 4 || plainBytes[0] !== 0x50 || plainBytes[1] !== 0x4b) {
    throw new OfficePasswordError('WRONG_PASSWORD', 'Incorrect password for this Excel statement.')
  }
  return plainBytes
}

/**
 * Decrypts a password-protected OOXML (.xlsx) file entirely in RAM using
 * Web Crypto + pure-JS AES. Never writes plaintext or password anywhere.
 */
export async function decryptEncryptedOfficeFile(input, password) {
  const bytes = toUint8Array(input)
  if (!isOleCompoundFile(bytes)) return bytes
  const container = CFB.read(bytes, { type: 'array' })
  const infoEntry = CFB.find(container, 'EncryptionInfo')
  const pkgEntry = CFB.find(container, 'EncryptedPackage')
  if (!infoEntry || !pkgEntry) return bytes

  if (!password) {
    throw new OfficePasswordError('PASSWORD_REQUIRED', 'This Excel file is password-protected.')
  }

  const infoBytes = new Uint8Array(infoEntry.content)
  const pkgBytes = new Uint8Array(pkgEntry.content)
  const vMajor = infoBytes[0] | (infoBytes[1] << 8)
  const vMinor = infoBytes[2] | (infoBytes[3] << 8)

  if (vMajor === 4 && vMinor === 4) {
    return decryptAgilePackage(infoBytes, pkgBytes, password)
  }
  if ((vMajor === 2 || vMajor === 3 || vMajor === 4) && vMinor === 2) {
    return decryptStandardPackage(infoBytes, pkgBytes, password)
  }
  throw new OfficePasswordError('UNSUPPORTED_ENCRYPTION', `Unsupported Excel encryption version (${vMajor}.${vMinor}).`)
}
