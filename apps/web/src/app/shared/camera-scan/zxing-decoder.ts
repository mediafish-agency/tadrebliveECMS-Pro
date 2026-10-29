/**
 * The pure-JS decoder of the camera scanner (scan-decoder.ts picks it when the browser has no usable BarcodeDetector):
 * the ZXing port `@zxing/library` — no WASM, no eval, so the SPA's CSP stays as it is. Its own lazy chunk (~31 KB gz):
 * only the readers a POS scan needs are imported, by their deep ESM paths (the package's index pulls in every
 * format and encoder, ~4× the size).
 * A frame: RGBA → luminance, one binarized bitmap, then QR (the student card; any orientation), the EAN / UPC family and
 * Code 128 (the card's barcode, a book's own label) along the rows, and those two again on the frame turned a quarter
 * (a label held upright). Unit-tested on generated codes in zxing-decoder.spec.ts.
 */
import BarcodeFormat from '@zxing/library/esm/core/BarcodeFormat';
import BinaryBitmap from '@zxing/library/esm/core/BinaryBitmap';
import DecodeHintType from '@zxing/library/esm/core/DecodeHintType';
import RGBLuminanceSource from '@zxing/library/esm/core/RGBLuminanceSource';
import HybridBinarizer from '@zxing/library/esm/core/common/HybridBinarizer';
import Code128Reader from '@zxing/library/esm/core/oned/Code128Reader';
import MultiFormatUPCEANReader from '@zxing/library/esm/core/oned/MultiFormatUPCEANReader';
import QRCodeReader from '@zxing/library/esm/core/qrcode/QRCodeReader';
import type { FrameDecoder, ScanFrame } from './scan-decoder';

type Hints = Map<DecodeHintType, unknown>;
interface Reader {
  decode(image: BinaryBitmap, hints?: Hints): { getText(): string };
}

/** RGBA pixels → one luminance byte per pixel (ITU-R BT.601 weights). */
export function toLuminance(data: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = (data[p]! * 77 + data[p + 1]! * 150 + data[p + 2]! * 29) >> 8;
  return out;
}

/** The luminance turned a quarter clockwise (width and height swap). */
export function rotateQuarter(lum: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) out[x * height + (height - 1 - y)] = lum[row + x]!;
  }
  return out;
}

const bitmap = (lum: Uint8ClampedArray, width: number, height: number) =>
  new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, width, height)));

/** One reader on one bitmap: its text, or null (NotFound / Checksum / Format exceptions are "no code here"). */
function attempt(reader: Reader, image: BinaryBitmap, hints: Hints): string | null {
  try {
    const text = reader.decode(image, hints).getText().trim();
    return text || null;
  } catch {
    return null;
  }
}

export function createZxingDecoder(): FrameDecoder {
  const qrHints: Hints = new Map<DecodeHintType, unknown>([
    [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]],
    [DecodeHintType.TRY_HARDER, true],
  ]);
  const eanFormats = [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E];
  const eanHints: Hints = new Map<DecodeHintType, unknown>([[DecodeHintType.POSSIBLE_FORMATS, eanFormats]]);
  const code128Hints: Hints = new Map<DecodeHintType, unknown>([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]]]);
  const qr: Reader = new QRCodeReader();
  const ean: Reader = new MultiFormatUPCEANReader(eanHints);
  const code128: Reader = new Code128Reader();

  const linear = (image: BinaryBitmap) => attempt(ean, image, eanHints) ?? attempt(code128, image, code128Hints);

  return {
    kind: 'zxing',
    async decode(frame: ScanFrame) {
      const { data, width, height } = frame.pixels();
      if (!width || !height) return null;
      const lum = toLuminance(data, width, height);
      const image = bitmap(lum, width, height);
      const found = attempt(qr, image, qrHints) ?? linear(image);
      if (found) return found;
      return linear(bitmap(rotateQuarter(lum, width, height), height, width));
    },
  };
}
