import fs from 'node:fs/promises';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { extractTextWithGeminiOcr } from '../providers/gemini.ts';
import { getProviderConfigInternal } from '../providers/index.ts';

export interface ExtractedSection {
  pageNumber: number | null;
  sectionHeading: string | null;
  text: string;
}

export interface ExtractionResult {
  sections: ExtractedSection[];
  pageCount: number;
  ocrUsed: boolean;
  metadata: Record<string, unknown>;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)));
}

function extractHeadingFromMarkdown(lines: string[], fallback: string | null): string | null {
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^#{1,4}\s+/.test(trimmed)) {
      return trimmed.replace(/^#{1,4}\s+/, '').slice(0, 120);
    }
  }
  return fallback;
}

export async function extractDocumentContent(
  filePath: string,
  extension: string,
  mimeType: string,
  options: { enableOcr: boolean }
): Promise<ExtractionResult> {
  const ext = extension.toLowerCase();
  const buffer = await fs.readFile(filePath);

  if (ext === '.txt' || ext === '.md' || ext === '.markdown') {
    const raw = buffer.toString('utf8');
    const sections: ExtractedSection[] = [];
    if (ext === '.md' || ext === '.markdown') {
      const blocks = raw.split(/\n(?=#{1,3}\s+)/);
      blocks.forEach((blk, idx) => {
        const cleaned = blk.trim();
        if (!cleaned) return;
        const lines = cleaned.split('\n');
        const heading = extractHeadingFromMarkdown(lines, `Section ${idx + 1}`);
        sections.push({ pageNumber: idx + 1, sectionHeading: heading, text: cleaned });
      });
    } else {
      const pages = raw.split(/\f+/);
      pages.forEach((p, idx) => {
        const cleaned = p.trim();
        if (!cleaned) return;
        sections.push({ pageNumber: idx + 1, sectionHeading: null, text: cleaned });
      });
    }
    return {
      sections: sections.length ? sections : [{ pageNumber: 1, sectionHeading: null, text: raw.trim() }],
      pageCount: Math.max(1, sections.length),
      ocrUsed: false,
      metadata: { format: ext.slice(1) },
    };
  }

  if (ext === '.csv') {
    const raw = buffer.toString('utf8');
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (!lines.length) {
      return { sections: [], pageCount: 1, ocrUsed: false, metadata: { format: 'csv', rows: 0 } };
    }
    const header = lines[0];
    const rowsPerSection = 40;
    const sections: ExtractedSection[] = [];
    for (let i = 1; i < lines.length; i += rowsPerSection) {
      const slice = lines.slice(i, i + rowsPerSection);
      sections.push({
        pageNumber: Math.floor((i - 1) / rowsPerSection) + 1,
        sectionHeading: `Rows ${i}–${i + slice.length - 1}`,
        text: `${header}\n${slice.join('\n')}`,
      });
    }
    if (!sections.length) {
      sections.push({ pageNumber: 1, sectionHeading: 'Header', text: header });
    }
    return {
      sections,
      pageCount: sections.length,
      ocrUsed: false,
      metadata: { format: 'csv', rows: Math.max(0, lines.length - 1) },
    };
  }

  if (ext === '.pdf') {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    const pageTexts = Array.isArray(text) ? text : [String(text || '')];
    const sections: ExtractedSection[] = [];

    for (let i = 0; i < pageTexts.length; i++) {
      const cleaned = (pageTexts[i] || '').replace(/\u0000/g, '').trim();
      if (cleaned) {
        const firstLine = cleaned.split('\n').map((l) => l.trim()).find((l) => l.length > 3 && l.length < 100) ?? null;
        sections.push({
          pageNumber: i + 1,
          sectionHeading: firstLine,
          text: cleaned,
        });
      }
    }

    return {
      sections,
      pageCount: totalPages || Math.max(1, sections.length),
      ocrUsed: false,
      metadata: {
        format: 'pdf',
        totalPages: totalPages || pageTexts.length,
        scannedWarning: sections.length === 0 && (totalPages || 0) > 0,
      },
    };
  }

  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer });
    const fullText = (result.value || '').trim();
    const paragraphs = fullText.split(/\n{2,}/).filter((p) => p.trim().length > 0);
    const sections: ExtractedSection[] = [];
    const blockSize = 10;
    for (let i = 0; i < paragraphs.length; i += blockSize) {
      const group = paragraphs.slice(i, i + blockSize).join('\n\n');
      const firstLine = paragraphs[i].trim().slice(0, 90);
      sections.push({
        pageNumber: Math.floor(i / blockSize) + 1,
        sectionHeading: firstLine.length < 85 ? firstLine : null,
        text: group,
      });
    }
    return {
      sections: sections.length ? sections : fullText ? [{ pageNumber: 1, sectionHeading: null, text: fullText }] : [],
      pageCount: Math.max(1, sections.length),
      ocrUsed: false,
      metadata: { format: 'docx', warnings: result.messages?.length ?? 0 },
    };
  }

  if (ext === '.pptx') {
    const zip = await JSZip.loadAsync(buffer);
    const slideNames = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        return na - nb;
      });

    const sections: ExtractedSection[] = [];
    for (const slideName of slideNames) {
      const slideNum = Number(slideName.match(/slide(\d+)\.xml/i)?.[1] ?? sections.length + 1);
      const xml = await zip.files[slideName].async('text');
      const textMatches = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g));
      const slideText = textMatches
        .map((m) => decodeXmlEntities(m[1]).trim())
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (slideText) {
        const heading = slideText.split(/[.!?]/)[0]?.slice(0, 90) || `Slide ${slideNum}`;
        sections.push({
          pageNumber: slideNum,
          sectionHeading: heading,
          text: slideText,
        });
      }
    }

    return {
      sections,
      pageCount: slideNames.length || Math.max(1, sections.length),
      ocrUsed: false,
      metadata: { format: 'pptx', slideCount: slideNames.length },
    };
  }

  if (ext === '.jpg' || ext === '.jpeg' || ext === '.png' || ext === '.webp') {
    if (!options.enableOcr) {
      return {
        sections: [],
        pageCount: 1,
        ocrUsed: false,
        metadata: { format: 'image', ocrSkipped: true },
      };
    }

    const geminiConfig = getProviderConfigInternal('gemini');
    if (geminiConfig && geminiConfig.apiKey) {
      const ocrText = await extractTextWithGeminiOcr(buffer, mimeType, geminiConfig);
      const cleaned = ocrText.trim();
      return {
        sections: cleaned ? [{ pageNumber: 1, sectionHeading: 'OCR Extract', text: cleaned }] : [],
        pageCount: 1,
        ocrUsed: true,
        metadata: { format: 'image', ocrEngine: 'gemini-helium' },
      };
    }

    return {
      sections: [],
      pageCount: 1,
      ocrUsed: false,
      metadata: {
        format: 'image',
        ocrSkipped: true,
        reason: 'Configure Google Gemini API key to enable image OCR transcription.',
      },
    };
  }

  throw new Error(`Unsupported document extension: ${ext}`);
}
