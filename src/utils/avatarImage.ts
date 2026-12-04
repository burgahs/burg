/**
 * Crops and compresses a user-selected gallery image file into a compact square JPEG data URL
 * suitable for storing on viewer profiles in localStorage and Firestore.
 */
export async function processGalleryAvatarFile(file: File): Promise<string> {
  if (!file || (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name))) {
    throw new Error('Please choose a valid image file from your gallery.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Selected image is too large (max 15 MB).');
  }

  const dataSrc = await readFileAsDataUrl(file);
  const img = await loadImage(dataSrc);

  const srcWidth = img.naturalWidth || img.width || 160;
  const srcHeight = img.naturalHeight || img.height || 160;
  const cropSide = Math.max(1, Math.min(srcWidth, srcHeight));
  const sx = Math.max(0, Math.floor((srcWidth - cropSide) / 2));
  const sy = Math.max(0, Math.floor((srcHeight - cropSide) / 2));

  const tryEncode = (targetSize: number, quality: number): string => {
    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to process image in this browser.');
    }
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, targetSize, targetSize);
    ctx.drawImage(img, sx, sy, cropSide, cropSide, 0, 0, targetSize, targetSize);
    return canvas.toDataURL('image/jpeg', quality);
  };

  let encoded = tryEncode(160, 0.82);
  if (encoded.length > 36000) {
    encoded = tryEncode(144, 0.72);
  }
  if (encoded.length > 42000) {
    encoded = tryEncode(112, 0.65);
  }
  if (encoded.length > 44000) {
    throw new Error('Image could not be compressed cleanly. Try another photo.');
  }
  return encoded;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected image.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read the selected image.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Unsupported image format. Please choose PNG or JPEG.'));
    img.src = src;
  });
}
