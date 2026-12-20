/**
 * A very small PDF writer for the one-page-or-two report: left-aligned text in
 * the two built-in Helvetica fonts. No dependency, no external fonts.
 * Characters outside the Windows Latin set are shown as "?".
 */
export interface Line {
  text: string;
  size?: number;
  bold?: boolean;
  /** Extra space above, in points. */
  gap?: number;
}

const WIDTH = 612;
const HEIGHT = 792;
const MARGIN = 56;

const SPECIAL: Record<number, number> = {
  0x2013: 0x96, 0x2014: 0x97, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2026: 0x85, 0x20ac: 0x80,
};

/** One byte per character, escaped for a PDF string. */
function encode(text: string): string {
  let out = "";
  for (const ch of text.replace(/★/g, " stars").replace(/\s+/g, " ")) {
    const code = ch.codePointAt(0)!;
    const byte = (code >= 32 && code < 127) || (code >= 160 && code <= 255) ? code : (SPECIAL[code] ?? 63);
    const c = String.fromCharCode(byte);
    out += c === "\\" || c === "(" || c === ")" ? `\\${c}` : c;
  }
  return out;
}

function wrap(text: string, size: number, bold: boolean): string[] {
  const fits = Math.floor((WIDTH - MARGIN * 2) / (size * (bold ? 0.58 : 0.53)));
  const lines: string[] = [];
  let line = "";
  for (let word of text.split(/\s+/).filter(Boolean)) {
    while (word.length > fits) {
      if (line) lines.push(line);
      line = "";
      lines.push(word.slice(0, fits));
      word = word.slice(fits);
    }
    if (line && line.length + 1 + word.length > fits) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
}

export function pdfDocument(lines: Line[]): Buffer {
  const pages: string[] = [];
  let content = "";
  let y = HEIGHT - MARGIN;
  for (const { text, size = 10.5, bold = false, gap = 0 } of lines) {
    y -= gap;
    for (const part of wrap(text, size, bold)) {
      const step = size * 1.45;
      if (y - step < MARGIN) {
        pages.push(content);
        content = "";
        y = HEIGHT - MARGIN;
      }
      y -= step;
      content += `BT /${bold ? "F2" : "F1"} ${size} Tf ${MARGIN} ${y.toFixed(1)} Td (${encode(part)}) Tj ET\n`;
    }
  }
  pages.push(content);

  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}] >>`,
    font("Helvetica"),
    font("Helvetica-Bold"),
    ...pages.flatMap((body, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(body, "latin1")} >>\nstream\n${body}endstream`,
    ]),
  ];

  let file = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = Buffer.byteLength(file, "latin1");
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = Buffer.byteLength(file, "latin1");
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(file, "latin1");
}
