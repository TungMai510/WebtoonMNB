export async function createWebpDerivative(
  source: File,
  maxDimension = 2400,
  quality = 0.88,
): Promise<File> {
  const bitmap = await createImageBitmap(source);
  try {
    const scale = Math.min(1, maxDimension / bitmap.width);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    if (height > 32767) throw new Error("Ảnh quá dài, hãy chia thành các ảnh nhỏ hơn trước khi tải lên.");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Không thể khởi tạo bộ tối ưu ảnh.");

    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => result ? resolve(result) : reject(new Error("Trình duyệt không thể tạo ảnh WebP.")),
        "image/webp",
        quality,
      );
    });
    const baseName = source.name.replace(/\\.[^.]+$/, "") || "image";
    return new File([blob], `${baseName}.webp`, { type: "image/webp", lastModified: Date.now() });
  } finally {
    bitmap.close();
  }
}
