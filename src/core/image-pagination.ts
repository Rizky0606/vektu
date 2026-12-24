import type { ImagePageCursor } from "./local-db";

export const DEFAULT_IMAGE_PAGE_SIZE = 40;
export const MAX_IMAGE_PAGE_SIZE = 100;

export function boundedImagePageSize(value: number | undefined): number {
  return Math.min(MAX_IMAGE_PAGE_SIZE, Math.max(1, Math.floor(value ?? DEFAULT_IMAGE_PAGE_SIZE)));
}

export function parseImageCursor(value: string | undefined): ImagePageCursor | null {
  if (!value) return null;
  try {
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(value), (char) => char.charCodeAt(0)));
    const parsed: unknown = JSON.parse(decoded);
    if (typeof parsed === "object" && parsed !== null &&
        typeof (parsed as ImagePageCursor).name === "string" && typeof (parsed as ImagePageCursor).id === "string") {
      return parsed as ImagePageCursor;
    }
  } catch { /* Invalid cursors restart from the first page. */ }
  return null;
}

export function formatImageCursor(cursor: ImagePageCursor | null): string | null {
  if (!cursor) return null;
  const bytes = new TextEncoder().encode(JSON.stringify(cursor));
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

export interface ImageMetadataPage<T> {
  items: T[];
  nextCursor: string | null;
}

export async function loadImageMetadataPages<T>(
  firstItems: readonly T[],
  cursor: string | null,
  readPage: (cursor: string | null) => Promise<ImageMetadataPage<T>>,
): Promise<T[]> {
  const items = [...firstItems];
  let nextCursor = cursor;
  if (items.length === 0) {
    const firstPage = await readPage(null);
    items.push(...firstPage.items);
    nextCursor = firstPage.nextCursor;
  }
  while (nextCursor) {
    const page = await readPage(nextCursor);
    items.push(...page.items);
    nextCursor = page.nextCursor;
  }
  return items;
}
