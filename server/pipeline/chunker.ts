import type { ExtractedSection } from './extractors.ts';

export interface TextChunk {
  chunkIndex: number;
  pageNumber: number | null;
  sectionHeading: string | null;
  content: string;
  tokenEstimate: number;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function chunkSections(
  sections: ExtractedSection[],
  options: { chunkSize?: number; chunkOverlap?: number } = {}
): TextChunk[] {
  const chunkSize = Math.max(300, Math.min(4000, Number(options.chunkSize) || 1200));
  const chunkOverlap = Math.max(0, Math.min(Math.floor(chunkSize * 0.4), Number(options.chunkOverlap) || 200));

  const chunks: TextChunk[] = [];
  let index = 0;

  for (const section of sections) {
    const normalized = section.text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
    if (!normalized) continue;

    if (normalized.length <= chunkSize) {
      chunks.push({
        chunkIndex: index++,
        pageNumber: section.pageNumber,
        sectionHeading: section.sectionHeading,
        content: normalized,
        tokenEstimate: estimateTokens(normalized),
      });
      continue;
    }

    let cursor = 0;
    while (cursor < normalized.length) {
      let end = Math.min(normalized.length, cursor + chunkSize);

      if (end < normalized.length) {
        // Prefer breaking at paragraph, then sentence, then space boundary
        const windowStart = cursor + Math.floor(chunkSize * 0.55);
        const slice = normalized.slice(windowStart, end);
        const paraIdx = slice.lastIndexOf('\n\n');
        const lineIdx = slice.lastIndexOf('\n');
        const sentIdx = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('? '), slice.lastIndexOf('! '));
        const spaceIdx = slice.lastIndexOf(' ');

        if (paraIdx !== -1) {
          end = windowStart + paraIdx + 2;
        } else if (lineIdx !== -1) {
          end = windowStart + lineIdx + 1;
        } else if (sentIdx !== -1) {
          end = windowStart + sentIdx + 2;
        } else if (spaceIdx !== -1) {
          end = windowStart + spaceIdx + 1;
        }
      }

      const content = normalized.slice(cursor, end).trim();
      if (content.length > 0) {
        chunks.push({
          chunkIndex: index++,
          pageNumber: section.pageNumber,
          sectionHeading: section.sectionHeading,
          content,
          tokenEstimate: estimateTokens(content),
        });
      }

      if (end >= normalized.length) break;
      const nextCursor = Math.max(cursor + 1, end - chunkOverlap);
      cursor = nextCursor;
    }
  }

  return chunks;
}
