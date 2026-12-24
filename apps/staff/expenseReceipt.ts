import { getDocumentAsync } from 'expo-document-picker'
import { File, Paths } from 'expo-file-system'
import {
  ImageManipulator,
  SaveFormat,
  type ImageManipulatorContext,
  type ImageRef,
} from 'expo-image-manipulator'
import { launchCameraAsync, requestCameraPermissionsAsync } from 'expo-image-picker'
import { appName } from '@beautyos/shared'

export type ExpenseReceipt = {
  bytes: ArrayBuffer
  type: string
  name: string
  preview?: string
}

export class ReceiptError extends Error {}

const maxBytes = 5 * 1024 * 1024

function cleanUp(file: File) {
  // Only remove copies created in this app's cache, never the user's original.
  try {
    const cache = Paths.cache.uri.replace(/\/+$/, '') + '/'
    if (file.uri.startsWith(cache) && file.exists) file.delete()
  } catch {
    // Android may already have reclaimed a temporary file.
  }
}

async function readReceipt(uri: string, name: string, type: string): Promise<ExpenseReceipt> {
  const file = new File(uri)
  try {
    if (file.size > maxBytes) throw new ReceiptError('Choose a receipt up to 5 MB.')
    const bytes = await file.arrayBuffer()
    if (!bytes.byteLength) throw new ReceiptError('This receipt is empty. Try again.')
    return { bytes, name, type }
  } finally {
    cleanUp(file)
  }
}

export async function chooseReceipt() {
  const result = await getDocumentAsync({
    type: ['image/jpeg', 'image/png', 'application/pdf'],
    copyToCacheDirectory: true,
  })
  if (result.canceled) return
  const asset = result.assets[0]
  return readReceipt(asset.uri, asset.name, asset.mimeType ?? 'application/octet-stream')
}

export async function takeReceiptPhoto(): Promise<ExpenseReceipt | undefined> {
  const permission = await requestCameraPermissionsAsync()
  if (!permission.granted) {
    throw new ReceiptError(
      permission.canAskAgain
        ? 'Allow camera access to take a photo, or choose a file.'
        : `Allow camera access in Android Settings → Apps → ${appName} → Permissions, or choose a file.`,
    )
  }
  const result = await launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
  if (result.canceled) return
  const original = new File(result.assets[0].uri)
  let context: ImageManipulatorContext | undefined
  let image: ImageRef | undefined
  try {
    // Bound memory while decoding large camera images and keep the whole bill in frame.
    context = ImageManipulator.manipulate(original.uri, { maxWidth: 2048, maxHeight: 2048 })
    image = await context.renderAsync()
    const photo = await image.saveAsync({
      format: SaveFormat.JPEG,
      compress: 0.85,
      base64: true,
    })
    const receipt = await readReceipt(photo.uri, 'Bill photo.jpg', 'image/jpeg')
    if (photo.base64) receipt.preview = 'data:image/jpeg;base64,' + photo.base64
    return receipt
  } finally {
    image?.release()
    context?.release()
    cleanUp(original)
  }
}
