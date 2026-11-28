/**
 * Turn a canvas `data:` URL into an uploadable Blob without any network request.
 *
 * `fetch(dataUrl)` is classified as a network request governed by `connect-src`,
 * so our production CSP refuses it. Decoding the base64 in memory keeps the
 * upload path CSP-safe.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64 = ""] = dataUrl.split(",");
  const mime = header.match(/:(.*?);/)?.[1] || "image/jpeg";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
