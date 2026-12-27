/** Browser coverage exercises the real canvas. This seam tests only the tray lifecycle. */
export const openImage = async () => ({ width: 20, height: 20, close() {} });
export const paint = () => {};
export const flatten = async () => new File(['png'], 'reviewed-image-1.png', { type: 'image/png' });
