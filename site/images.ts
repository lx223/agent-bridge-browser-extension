const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;
const PNG_HEADER_LENGTH = 24;

export interface ImageSize {
  width: number;
  height: number;
}

export function pngSize(file: Buffer): ImageSize | undefined {
  if (file.length < PNG_HEADER_LENGTH || !file.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return undefined;
  return { width: file.readUInt32BE(PNG_WIDTH_OFFSET), height: file.readUInt32BE(PNG_HEIGHT_OFFSET) };
}
