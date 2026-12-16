import { SMARTSCAN_MAX_IMAGE_BYTES } from "./schema";

/** Browser-only thumbnail generation; original capture remains untouched in Storage. */
export async function createSmartScanThumbnail(file: File, maxSide = 640): Promise<File | null> {
  if (typeof document === "undefined" || !file.type.startsWith("image/")) return null;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/webp", 0.78),
  );
  if (!blob || blob.size > SMARTSCAN_MAX_IMAGE_BYTES) return null;
  return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}-thumb.webp`, {
    type: "image/webp",
  });
}
