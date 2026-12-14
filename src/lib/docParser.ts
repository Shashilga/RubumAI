import zlib from 'node:zlib';

const MAX_EXTRACTED_BYTES = 5 * 1024 * 1024;
const MAX_XML_ENTRIES = 120;

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
}

function stripXmlTags(xml: string): string {
  return decodeXmlEntities(
    xml
      .replace(/<\/(w:p|a:p|p|tr|row|si|t)>/gi, '\n')
      .replace(/<\/(w:tc|c)>/gi, ' | ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts text from Office OpenXML ZIP archives (.docx, .xlsx, .pptx)
 * using the ZIP End-of-Central-Directory & Central Directory headers.
 */
export function extractOfficeXmlText(buffer: Buffer, ext: 'docx' | 'xlsx' | 'pptx'): string {
  // Locate End of Central Directory signature 0x06054b50
  let eocdOffset = -1;
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error(`Invalid or corrupted .${ext} archive.`);
  }

  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const cdEntries = buffer.readUInt16LE(eocdOffset + 10);

  let offset = cdOffset;
  let totalDecompressed = 0;
  let parsedEntries = 0;
  const collectedSections: Array<{ name: string; text: string }> = [];

  for (let i = 0; i < cdEntries && offset + 46 <= buffer.length; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;

    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const fileNameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);

    const fileName = buffer.toString('utf8', offset + 46, offset + 46 + fileNameLen);
    offset += 46 + fileNameLen + extraLen + commentLen;

    const isRelevantXml =
      (ext === 'docx' && /^word\/(document|header\d+|footer\d+|footnotes)\.xml$/i.test(fileName)) ||
      (ext === 'xlsx' && /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/i.test(fileName)) ||
      (ext === 'pptx' && /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/i.test(fileName));

    if (!isRelevantXml) continue;

    parsedEntries += 1;
    if (parsedEntries > MAX_XML_ENTRIES) break;
    if (uncompressedSize > MAX_EXTRACTED_BYTES || totalDecompressed + uncompressedSize > MAX_EXTRACTED_BYTES) {
      break;
    }

    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      continue;
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) continue;

    const compressedSlice = buffer.subarray(dataStart, dataEnd);
    let xmlBytes: Buffer;
    if (compressionMethod === 0) {
      xmlBytes = compressedSlice;
    } else if (compressionMethod === 8) {
      xmlBytes = zlib.inflateRawSync(compressedSlice, { maxOutputLength: MAX_EXTRACTED_BYTES });
    } else {
      continue;
    }

    totalDecompressed += xmlBytes.length;
    const text = stripXmlTags(xmlBytes.toString('utf8'));
    if (text) {
      collectedSections.push({ name: fileName, text });
    }
  }

  collectedSections.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const combined = collectedSections.map((s) => s.text).join('\n\n').trim();
  if (!combined) {
    throw new Error(`No readable text content was found inside the .${ext} file.`);
  }
  return combined;
}
