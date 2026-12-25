
export const DEFAULT_GRARECO_MODEL = 'gemini-nano-banana-3';
export const LEGACY_GRARECO_MODEL = 'gemini-3.1-flash-image';

export function grarecoImageModel(env: Record<string, string | undefined> = process.env): string {
  return env.GRARECO_IMAGE_MODEL?.trim() || DEFAULT_GRARECO_MODEL;
}

const GEMINI_IMAGE_RATES: Record<string, { input: number; text: number; image: number }> = {
  [LEGACY_GRARECO_MODEL]: { input: 0.5, text: 3, image: 60 },
  [DEFAULT_GRARECO_MODEL]: { input: 1.5, text: 7.5, image: 30 },
};

function ratesFor(model: string) {
  return GEMINI_IMAGE_RATES[model] ?? GEMINI_IMAGE_RATES[DEFAULT_GRARECO_MODEL];
}

const GEMINI_IMAGE_TOKENS_1K = 1_120;
const GEMINI_IMAGE_TOKENS_2K = 1_680;

export type GrarecoImageSize = '1K' | '2K';

export function autoGrarecoImageSize(env: Record<string, string | undefined> = process.env): GrarecoImageSize {
  return env.GRARECO_AUTO_IMAGE_SIZE?.trim().toUpperCase() === '1K' ? '1K' : '2K';
}

export function isFromAutoGrareco(row: { draftJson: unknown; metadata: unknown }): boolean {
  return Boolean(row.draftJson) || (row.metadata as { fromAutoGrareco?: unknown } | null)?.fromAutoGrareco === true;
}

export const GEMINI_IMAGE_COST_USD = 0.0336;

export function grarecoThinkingConfig(model: string): { thinkingConfig?: { thinkingLevel: 'MINIMAL' } } {
  return model.includes('nano-banana') ? { thinkingConfig: { thinkingLevel: 'MINIMAL' } } : {};
}

export function geminiImageCostUsd(
  usage?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    imageTokenCount?: number;
    thoughtsTokenCount?: number;
  },
  model: string = DEFAULT_GRARECO_MODEL,
  imageSize?: GrarecoImageSize,
): number | undefined {
  if (!usage) return undefined;
  const input = usage.promptTokenCount ?? 0;
  const output = usage.candidatesTokenCount ?? 0;
  if (!input && !output) return undefined;
  const defaultImageTokens = imageSize === '2K' ? GEMINI_IMAGE_TOKENS_2K : GEMINI_IMAGE_TOKENS_1K;
  const imageTokens = usage.imageTokenCount ?? Math.min(output, defaultImageTokens);
  const textTokens = Math.max(0, output - imageTokens) + (usage.thoughtsTokenCount ?? 0);
  const rate = ratesFor(model);
  return (imageTokens * rate.image + textTokens * rate.text + input * rate.input) / 1_000_000;
}

export function readImageTokenCount(usageMetadata: unknown): number | undefined {
  const details = (usageMetadata as any)?.candidatesTokensDetails;
  if (!Array.isArray(details)) return undefined;
  const image = details.find((d: any) => d?.modality === 'IMAGE');
  return typeof image?.tokenCount === 'number' ? image.tokenCount : undefined;
}

export function grarecoRefImageCount(): number {
  const n = Number(process.env.GRARECO_REF_IMAGES);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export interface GrarecoImageResult {
  imageUrl: string;
  modelUsed: string;
  costUsd?: number;
  aspectRatio?: string;
  imageDimensions?: string;
  refImagesUsed?: number;
  attempt?: number;
  imageQuality?: string;
  draftSections?: number;
  layoutType?: string;
  layoutDesign?: string;
  draftKind?: string;
  fallbackReason?: string;
}

export function decideAspectRatio(contentLength: number): string {
  if (contentLength < 3_000) return '16:9';
  if (contentLength < 10_000) return '4:3';
  return '1:1';
}

export interface GrarecoAttempt {
  refCount: number;
  aspectRatio?: string;
  delayMs?: number;
}

export function buildAttemptLadder(refImageCount: number, aspectRatio: string): GrarecoAttempt[] {
  if (refImageCount > 0) {
    return [
      { refCount: refImageCount, aspectRatio },
      { refCount: 0, aspectRatio },
      { refCount: 0, delayMs: 2000 },
      { refCount: 0, delayMs: 3000 },
      { refCount: 0, delayMs: 5000 },
    ];
  }
  return [
    { refCount: 0, aspectRatio },
    { refCount: 0, delayMs: 2000 },
    { refCount: 0, delayMs: 3000 },
    { refCount: 0, delayMs: 5000 },
    { refCount: 0, delayMs: 5000 },
  ];
}

export function readImageDimensions(buf: Buffer): string | undefined {
  if (buf.length > 24 && buf.toString('hex', 0, 8) === '89504e470d0a1a0a') {
    return `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`;
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return `${buf.readUInt16BE(i + 7)}x${buf.readUInt16BE(i + 5)}`;
      }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return undefined;
}
