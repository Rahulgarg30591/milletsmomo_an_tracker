import type { ReceiptUpload } from '../api/supplierPaymentApi';

/** Largest receipt the server accepts, after decoding. */
export const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** Redraws a photo as a JPEG no wider or taller than maxSide, so phone photos fit the limit. */
async function shrinkImage(file: File, maxSide = 1600, quality = 0.8): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read the photo'))), 'image/jpeg', quality),
  );
}

/**
 * Turns a picked file into an upload. Photos are shrunk to a JPEG; PDFs are
 * sent as they are.
 *
 * @throws Error with a message for the user when the file can't be used.
 */
export async function prepareReceipt(file: File): Promise<ReceiptUpload> {
  if (!(ALLOWED as readonly string[]).includes(file.type)) {
    throw new Error('Receipt must be a photo (JPG, PNG, WebP) or a PDF');
  }
  if (file.type === 'application/pdf') {
    if (file.size > MAX_RECEIPT_BYTES) throw new Error('PDF must be 2 MB or smaller');
    return { fileName: file.name, mimeType: 'application/pdf', dataBase64: toBase64(await file.arrayBuffer()) };
  }
  const jpeg = await shrinkImage(file);
  if (jpeg.size > MAX_RECEIPT_BYTES) throw new Error('Photo is too large even after shrinking');
  const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
  return { fileName: name, mimeType: 'image/jpeg', dataBase64: toBase64(await jpeg.arrayBuffer()) };
}

/** A stored receipt as a Blob, for showing a photo or saving a PDF. */
export function receiptBlob(receipt: ReceiptUpload): Blob {
  const bin = atob(receipt.dataBase64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: receipt.mimeType });
}
