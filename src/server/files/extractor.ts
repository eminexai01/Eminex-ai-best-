import JSZip from 'jszip';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB

export const ALLOWED_DOCUMENT_EXTENSIONS = new Set([
  'pdf',
  'doc',
  'docx',
  'txt',
  'csv',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'md',
  'json',
]);

export const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

export interface ExtractedDocumentPayload {
  fileType: string;
  mimeType: string;
  sizeBytes: number;
  extractedText: string;
  inlinePdfBase64?: string;
}

export function getExtension(fileName: string): string {
  const parts = fileName.trim().toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() || '' : '';
}

export function stripDataUrlPrefix(raw: string): { mime?: string; base64: string } {
  const trimmed = raw.trim();
  const match = trimmed.match(/^data:([^;,]+)(?:;[^,]+)*?;base64,(.+)$/is);
  if (match) {
    return { mime: match[1].trim().toLowerCase(), base64: match[2].replace(/\s+/g, '') };
  }
  return { base64: trimmed.replace(/\s+/g, '') };
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractPrintableRuns(buffer: Buffer): string {
  // Useful fallback for legacy binary .doc/.ppt or plain-text PDF segments
  const utf8Runs = buffer
    .toString('latin1')
    .match(/[A-Za-z0-9][A-Za-z0-9 ,.;:!?'"()/%$€£₦\-–—\n\r]{12,}/g);
  const utf16Runs = buffer
    .toString('utf16le')
    .match(/[A-Za-z0-9][A-Za-z0-9 ,.;:!?'"()/%$€£₦\-–—\n\r]{12,}/g);
  const combined = [...(utf8Runs || []), ...(utf16Runs || [])]
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 16 && !/^[0-9\W]+$/.test(s));
  return Array.from(new Set(combined)).slice(0, 250).join('\n');
}

export async function extractDocumentFromUpload(params: {
  fileName: string;
  mimeType?: string;
  base64Data?: string;
  contentText?: string;
}): Promise<ExtractedDocumentPayload> {
  const ext = getExtension(params.fileName);
  if (!ALLOWED_DOCUMENT_EXTENSIONS.has(ext)) {
    throw new FileValidationError(
      `Unsupported file extension ".${ext || 'unknown'}". Allowed formats: PDF, DOC, DOCX, TXT, CSV, XLS, XLSX, PPT, PPTX, MD, JSON.`
    );
  }

  // Direct plain-text path (when user pastes notes or uploads plain text)
  if (!params.base64Data && params.contentText) {
    const clean = params.contentText.trim();
    const sizeBytes = Buffer.byteLength(clean, 'utf8');
    if (sizeBytes > MAX_DOCUMENT_BYTES) {
      throw new FileValidationError('Document exceeds the 10 MB upload limit.');
    }
    if (!clean) {
      throw new FileValidationError('Document content cannot be empty.');
    }
    return {
      fileType: ext.toUpperCase(),
      mimeType: params.mimeType || 'text/plain',
      sizeBytes,
      extractedText: clean.slice(0, 80_000),
    };
  }

  if (!params.base64Data) {
    throw new FileValidationError('No file data or readable text was provided.');
  }

  const parsed = stripDataUrlPrefix(params.base64Data);
  const buffer = Buffer.from(parsed.base64, 'base64');
  if (!buffer.length) {
    throw new FileValidationError('Uploaded file appears empty.');
  }
  if (buffer.length > MAX_DOCUMENT_BYTES) {
    throw new FileValidationError(
      `File size (${(buffer.length / (1024 * 1024)).toFixed(1)} MB) exceeds the 10 MB maximum limit.`
    );
  }

  if (ext === 'txt' || ext === 'md' || ext === 'json') {
    const text = buffer.toString('utf8').replace(/\0/g, '').trim();
    if (!text) throw new FileValidationError('Uploaded text file is empty.');
    return {
      fileType: ext.toUpperCase(),
      mimeType: ext === 'md' ? 'text/markdown' : ext === 'json' ? 'application/json' : 'text/plain',
      sizeBytes: buffer.length,
      extractedText: text.slice(0, 80_000),
    };
  }

  if (ext === 'csv' || ext === 'xls' || ext === 'xlsx') {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    if (!workbook.SheetNames.length) {
      throw new FileValidationError('Spreadsheet contains no readable worksheets.');
    }
    const sections: string[] = [];
    for (const sheetName of workbook.SheetNames.slice(0, 8)) {
      const sheet = workbook.Sheets[sheetName];
      const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
      const lines = csv.split('\n').slice(0, 500);
      if (lines.some((l) => l.trim())) {
        sections.push(`### Sheet: ${sheetName}\n${lines.join('\n')}`);
      }
    }
    const text = sections.join('\n\n').trim();
    if (!text) {
      throw new FileValidationError('Spreadsheet has no non-empty rows.');
    }
    return {
      fileType: ext.toUpperCase(),
      mimeType:
        ext === 'csv'
          ? 'text/csv'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      sizeBytes: buffer.length,
      extractedText: text.slice(0, 80_000),
    };
  }

  if (ext === 'docx') {
    const res = await mammoth.extractRawText({ buffer });
    const text = (res.value || '').replace(/\0/g, '').trim();
    if (!text) {
      throw new FileValidationError('Could not extract readable text from this DOCX file.');
    }
    return {
      fileType: 'DOCX',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes: buffer.length,
      extractedText: text.slice(0, 80_000),
    };
  }

  if (ext === 'pptx') {
    const zip = await JSZip.loadAsync(buffer);
    const slideFiles = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((a, b) => {
        const numA = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
        const numB = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
        return numA - numB;
      });
    if (!slideFiles.length) {
      throw new FileValidationError('No slides found inside PPTX presentation.');
    }
    const slidesOut: string[] = [];
    for (const fileKey of slideFiles.slice(0, 60)) {
      const xml = await zip.files[fileKey].async('string');
      const textTokens = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
        .map((m) => decodeXmlEntities(m[1]).trim())
        .filter(Boolean);
      if (textTokens.length) {
        const slideNum = fileKey.match(/slide(\d+)\.xml/i)?.[1] || '?';
        slidesOut.push(`Slide ${slideNum}: ${textTokens.join(' ')}`);
      }
    }
    const text = slidesOut.join('\n\n').trim();
    if (!text) {
      throw new FileValidationError('PPTX presentation contains no extractable slide text.');
    }
    return {
      fileType: 'PPTX',
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      sizeBytes: buffer.length,
      extractedText: text.slice(0, 80_000),
    };
  }

  if (ext === 'pdf') {
    const header = buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      throw new FileValidationError('Invalid PDF file header.');
    }
    const fallbackText = extractPrintableRuns(buffer);
    return {
      fileType: 'PDF',
      mimeType: 'application/pdf',
      sizeBytes: buffer.length,
      extractedText:
        fallbackText ||
        '[PDF binary uploaded — analyzed directly via native multimodal PDF reader]',
      inlinePdfBase64: buffer.toString('base64'),
    };
  }

  // Legacy .doc / .ppt binary OLE files
  const legacyText = extractPrintableRuns(buffer);
  if (legacyText.length < 40) {
    throw new FileValidationError(
      `This legacy .${ext} file appears encrypted or lacks plain text streams. Please export or save it as .${ext}x or .pdf and upload again.`
    );
  }
  return {
    fileType: ext.toUpperCase(),
    mimeType: ext === 'doc' ? 'application/msword' : 'application/vnd.ms-powerpoint',
    sizeBytes: buffer.length,
    extractedText: legacyText.slice(0, 80_000),
  };
}

export function validateImageUpload(params: {
  fileName: string;
  mimeType?: string;
  base64Data: string;
}): { mimeType: string; base64: string; sizeBytes: number; dataUrl: string } {
  const parsed = stripDataUrlPrefix(params.base64Data);
  const rawMime = (parsed.mime || params.mimeType || '').toLowerCase();
  const ext = getExtension(params.fileName);
  const inferredMime =
    rawMime && ALLOWED_IMAGE_MIMES.has(rawMime)
      ? rawMime === 'image/jpg'
        ? 'image/jpeg'
        : rawMime
      : ext === 'png'
      ? 'image/png'
      : ext === 'webp'
      ? 'image/webp'
      : ext === 'jpg' || ext === 'jpeg'
      ? 'image/jpeg'
      : '';

  if (!inferredMime || !ALLOWED_IMAGE_MIMES.has(inferredMime)) {
    throw new FileValidationError('Only PNG, JPEG, and WEBP image files are supported.');
  }

  const buffer = Buffer.from(parsed.base64, 'base64');
  if (!buffer.length) {
    throw new FileValidationError('Uploaded image file is empty.');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new FileValidationError(
      `Image size (${(buffer.length / (1024 * 1024)).toFixed(1)} MB) exceeds the 8 MB limit.`
    );
  }

  return {
    mimeType: inferredMime,
    base64: buffer.toString('base64'),
    sizeBytes: buffer.length,
    dataUrl: `data:${inferredMime};base64,${buffer.toString('base64')}`,
  };
}

export class FileValidationError extends Error {
  readonly statusCode = 400;
}
