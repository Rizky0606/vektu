import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { loadImageMetadataPages } from "./core/image-pagination";
import type { ImageMetadata } from "./core/actions";

export function useImageMetadataCollection(
  enabled: boolean,
  firstPage: readonly ImageMetadata[],
  nextCursor: string | null,
) {
  const firstPageKey = firstPage.map((image) => `${image.id}:${image.updatedAt}`).join("|");
  return useQuery({
    queryKey: ["image-metadata-pages", firstPageKey, nextCursor],
    enabled,
    queryFn: () => loadImageMetadataPages(
      firstPage,
      nextCursor,
      async (cursor) => {
        const page = await api.listImages({ cursor: cursor ?? undefined });
        return { items: page.items as unknown as ImageMetadata[], nextCursor: page.nextCursor };
      },
    ),
  });
}
