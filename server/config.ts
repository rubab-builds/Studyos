import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.env.STUDYOS_DATA_DIR || './data');
export const DOCS_DIR = path.join(DATA_DIR, 'documents');
export const TMP_UPLOADS_DIR = path.join(DATA_DIR, 'tmp_uploads');
export const DB_PATH = path.join(DATA_DIR, 'studyos.db');
export const MASTER_KEY_PATH = path.join(DATA_DIR, '.master.key');

const parsedMaxMb = Number(process.env.STUDYOS_MAX_UPLOAD_MB || '150');
export const MAX_UPLOAD_BYTES = (Number.isFinite(parsedMaxMb) && parsedMaxMb > 0 ? parsedMaxMb : 150) * 1024 * 1024;

export const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.txt',
  '.md',
  '.markdown',
  '.pptx',
  '.csv',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
]);

export const DEFAULT_SUBJECTS = [
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'Computer Science',
  'English',
  'General Knowledge',
  'Personal Research',
];

export function ensureStorageDirs(): void {
  for (const dir of [DATA_DIR, DOCS_DIR, TMP_UPLOADS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
  }
}

/**
 * Resolves a filename/relative path strictly inside baseDir, preventing path traversal.
 */
export function resolveSafePath(baseDir: string, relativeOrName: string): string {
  const normalizedBase = path.resolve(baseDir);
  const sanitized = relativeOrName.replace(/\0/g, '');
  const resolved = path.resolve(normalizedBase, sanitized);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Invalid storage path outside permitted directory.');
  }
  return resolved;
}

export function sanitizeOriginalFilename(name: string): string {
  const base = path.basename(name || 'document');
  const cleaned = base.replace(/[^\w.\- ()[\]]+/g, '_').trim();
  return cleaned.slice(0, 180) || 'document';
}

export function getExtension(filename: string): string {
  return path.extname(filename || '').toLowerCase();
}

export function detectMimeFromExt(ext: string, fallback = 'application/octet-stream'): string {
  switch (ext.toLowerCase()) {
    case '.pdf': return 'application/pdf';
    case '.docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case '.pptx': return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case '.txt': return 'text/plain';
    case '.md':
    case '.markdown': return 'text/markdown';
    case '.csv': return 'text/csv';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.png': return 'image/png';
    case '.webp': return 'image/webp';
    default: return fallback;
  }
}
