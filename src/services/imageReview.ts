/** All coordinates are integer pixels in the oriented source bitmap. */
export type Box = { left: number; top: number; width: number; height: number };
export interface Mark { box: Box; crop: boolean }

export function selectBox(a: number[], b: number[]): Box {
  const left = Math.floor(Math.min(a[0], b[0]));
  const top = Math.floor(Math.min(a[1], b[1]));
  return { left, top, width: Math.ceil(Math.max(a[0], b[0])) - left, height: Math.ceil(Math.max(a[1], b[1])) - top };
}

// Check encoded dimensions before asking a phone to allocate a bitmap.
// Only the browser decodes pixels. Its actual, oriented dimensions are
// checked independently before drawing or exporting.
function dimensions(data: DataView) {
  const tag = (i: number) => data.getUint32(i);
  if (tag(0) === 0x89504e47 && tag(4) === 0x0d0a1a0a && tag(12) === 0x49484452) {
    return [tag(16), tag(20)];
  }
  if (tag(0) === 0x52494646 && tag(8) === 0x57454250) {
    const chunk = tag(12);
    if (chunk === 0x56503858) return [1 + (data.getUint32(24, true) & 0xffffff),
      1 + ((data.getUint32(26, true) >>> 8) & 0xffffff)];
    if (chunk === 0x5650384c) {
      const packed = data.getUint32(21, true);
      return [1 + (packed & 0x3fff), 1 + ((packed >>> 14) & 0x3fff)];
    }
    if (chunk === 0x56503820) return [data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff];
  }
  if (data.getUint16(0) === 0xffd8) {
    let p = 2;
    while (p < data.byteLength && data.getUint8(p++) === 0xff) {
      while (data.getUint8(p) === 0xff) p++;
      const marker = data.getUint8(p++);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return [data.getUint16(p + 5), data.getUint16(p + 3)];
      }
      const length = data.getUint16(p);
      if (length < 2 || marker === 0xda || marker === 0xd9) break;
      p += length;
    }
  }
  throw new Error('Unsupported image');
}

export async function openImage(file: File) {
  if (file.size > 8 * 1024 * 1024) throw new Error();
  const [width, height] = dimensions(new DataView(await file.arrayBuffer()));
  if (!width || !height || width * height > 40_000_000) throw new Error();
  const image = await createImageBitmap(file);
  if (image.width * image.height > 40_000_000 || !image.width || !image.height) {
    image.close();
    throw new Error();
  }
  return image;
}

/** Build the preview and flattened file with the same crop and opaque covers.
 * Redactions stay in source coordinates even after a second crop. */
export function paint(canvas: HTMLCanvasElement, image: ImageBitmap, area: Box, marks: Mark[], scale = 1) {
  canvas.width = Math.max(1, Math.round(area.width * scale));
  canvas.height = Math.max(1, Math.round(area.height * scale));
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error();
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / area.width, canvas.height / area.height);
  ctx.drawImage(image, area.left, area.top, area.width, area.height, 0, 0, area.width, area.height);
  ctx.fillStyle = '#111';
  for (const { box, crop } of marks) if (!crop) {
    ctx.fillRect(box.left - area.left, box.top - area.top, box.width, box.height);
  }
}

export async function flatten(image: ImageBitmap, area: Box, marks: Mark[], index: number): Promise<File> {
  const output = document.createElement('canvas');
  try {
    paint(output, image, area, marks);
    const blob = await new Promise<Blob | null>(resolve => output.toBlob(resolve, 'image/png'));
    if (!blob?.size || blob.type !== 'image/png') throw new Error();
    return new File([blob], `reviewed-image-${index + 1}.png`, { type: blob.type });
  } finally {
    output.width = output.height = 0;
  }
}
