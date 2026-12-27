import { afterEach, expect, it, vi } from 'vitest';
import { flatten, openImage, selectBox } from '../services/imageReview';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const asFile = (data: Uint8Array) => new File([Uint8Array.from(data)], 'source.png', { type: 'image/png' });

function png(width: number, height: number) {
  const h = new DataView(new ArrayBuffer(24));
  h.setUint32(0, 0x89504e47);
  h.setUint32(4, 0x0d0a1a0a);
  h.setUint32(12, 0x49484452);
  h.setUint32(16, width);
  h.setUint32(20, height);
  return asFile(new Uint8Array(h.buffer));
}

it('bounds headers before decoding and checks oriented dimensions afterwards', async () => {
  const close = vi.fn();
  const decode = vi.fn().mockResolvedValue({ width: 10000, height: 4001, close });
  vi.stubGlobal('createImageBitmap', decode);
  for (const input of [png(0,5), png(10000,4001),asFile(new Uint8Array(5)),
    new File(['<svg/>'],'script.jpg',{type:'image/jpeg'}),
    asFile(new Uint8Array([255,216,255,225,0,0,1,1]))]) {
    await expect(openImage(input)).rejects.toThrow();
  }
  expect(decode).not.toHaveBeenCalled();
  await expect(openImage(png(200,100))).rejects.toThrow();
  expect(decode).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it('recognizes JPEG and all WebP dimension layouts', async () => {
  const bitmap = { width: 24, height: 32 };
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
  const jpeg = new Uint8Array([255,216,255,225,0,4,1,1,255,192,0,8,8,0,32,0,24]);
  expect(await openImage(asFile(jpeg))).toBe(bitmap);
  for (const format of ['VP8X', 'VP8L', 'VP8 ']) {
    const bytes = new Uint8Array(32);
    bytes.set(new TextEncoder().encode('RIFF1234WEBP' + format));
    bytes.fill(0,16);
    if (format === 'VP8 ') {
      bytes[26] = 24;
      bytes[28] = 32;
    }
    expect(await openImage(asFile(bytes))).toBe(bitmap);
    bytes.fill(255,21);
    await expect(openImage(asFile(bytes))).rejects.toThrow();
  }
});

it('rounds outward for reverse drags, never away from the covered area', () => {
  expect(selectBox([15.1, 20.3], [2.2, 3.7])).toEqual({ left:2, top:3, width:14, height:18 });
});

it('exports only an opaque crop, including covers made before that crop', async () => {
  const fillRect = vi.fn();
  const drawImage = vi.fn();
  const context = { fillRect, scale:vi.fn(), drawImage, fillStyle:'' };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(new Blob(['new PNG'], {type:'image/png'})));
  const image = { width:500, height:500 } as ImageBitmap;
  const out = await flatten(image,{ left:10,top:20,width:120,height:100 },
    [{ crop:false,box:{left:24,top:52,width:10,height:10} }], 1);
  expect(drawImage).toHaveBeenCalledWith(image,10,20,120,100,0,0,120,100);
  expect(fillRect).toHaveBeenLastCalledWith(14,32,10,10);
  expect(context.fillStyle).toBe('#111');
  expect(out.name).toBe('reviewed-image-2.png');
  expect(out.type).toBe('image/png');
  expect(out.size).toBe(7);
});
