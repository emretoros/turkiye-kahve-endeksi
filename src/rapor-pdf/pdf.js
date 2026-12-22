// Single A4 page, embedded Fira Sans. The PDF syntax only receives numbers
// and hex glyph sequences. No seller or product string is parsed as markup.
import fonts from './fonts.js';

const encoder = new TextEncoder();
const hex = n => n.toString(16).padStart(4, '0');
const num = n => Number(n.toFixed(3));
const rgb = colour => colour.map(v => num(v / 255)).join(' ');
const fontData = fonts.map(f => Uint8Array.from(atob(f.stream), c => c.charCodeAt(0)));

function encode(text, font) {
  return Array.from(String(text).normalize('NFC').replace(/\s+/gu, ' '),
    c => font.glyphs[c] ?? font.glyphs['?']);
}

function unicodeMap(font) {
  const map = new Map();
  for (const [c, gid] of Object.entries(font.glyphs)) {
    if (!map.has(gid)) map.set(gid, c.codePointAt(0));
  }
  const rows = Array.from(map, ([g, c]) => '<' + hex(g) + '> <' + hex(c) + '>');
  const s = ['/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Fira-UCS def', '/CMapType 2 def',
    '1 begincodespacerange', '<0000> <FFFF>', 'endcodespacerange'];
  while (rows.length) {
    const group = rows.splice(0, 100);
    s.push(group.length + ' beginbfchar', ...group, 'endbfchar');
  }
  return s.concat('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end').join('\n');
}

function documentBytes(content) {
  const bytes = [];
  const locations = [];
  let cursor = 0;
  const append = value => {
    const part = typeof value === 'string' ? encoder.encode(value) : value;
    bytes.push(part);
    cursor += part.length;
  };
  const object = (dict, stream) => {
    const id = locations.push(cursor);
    append(id + ' 0 obj\n<< ' + dict);
    if (stream) {
      append(' /Length ' + stream.length + ' >>\nstream\n');
      append(stream);
      append('\nendstream');
    } else append(' >>');
    append('\nendobj\n');
  };
  append('%PDF-1.5\n%âãÏÓ\n');
  object('/Type /Catalog /Pages 2 0 R /Lang (tr-TR)');
  object('/Type /Pages /Count 1 /Kids [3 0 R]');
  object('/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F0 5 0 R /F1 10 0 R >> >> /Contents 4 0 R');
  object('', encoder.encode(content));
  fonts.forEach((font, i) => {
    const base = 5 + 5 * i;
    const name = '/CBFIRA+' + font.name;
    object('/Type /Font /Subtype /Type0 /BaseFont ' + name + ' /Encoding /Identity-H /DescendantFonts [' +
      (base + 1) + ' 0 R] /ToUnicode ' + (base + 2) + ' 0 R');
    object('/Type /Font /Subtype /CIDFontType2 /BaseFont ' + name +
      ' /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >>' +
      ' /CIDToGIDMap /Identity /W [0 [' + font.widths.join(' ') + ']] /FontDescriptor ' + (base + 3) + ' 0 R');
    object('', encoder.encode(unicodeMap(font)));
    object('/Type /FontDescriptor /FontName ' + name + ' /Flags 32 /FontBBox [' + font.bbox.join(' ') +
      '] /ItalicAngle 0 /Ascent ' + font.ascent + ' /Descent ' + font.descent + ' /CapHeight ' +
      font.capHeight + ' /StemV ' + (i ? 110 : 80) + ' /FontFile2 ' + (base + 4) + ' 0 R');
    object('/Filter /FlateDecode /Length1 ' + font.length, fontData[i]);
  });
  const start = cursor;
  const count = locations.length + 1;
  append('xref\n0 ' + count + '\n0000000000 65535 f \n');
  for (const n of locations) append(String(n).padStart(10, '0') + ' 00000 n \n');
  append('trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n');
  const result = new Uint8Array(cursor);
  let offset = 0;
  for (const item of bytes) {
    result.set(item, offset);
    offset += item.length;
  }
  return result;
}

export function page() {
  const commands = [];
  function rule(y, colour, width = 0.65, x = 36, end = 559) {
    commands.push(rgb(colour) + ' RG ' + width + ' w ' + x + ' ' + (842 - y) + ' m ' + end + ' ' + (842 - y) + ' l S');
  }
  function line(x, y, text, size, bold, colour, width, right = false) {
    const font = fonts[+bold];
    const ids = encode(text, font);
    let units = ids.reduce((sum, id) => sum + font.widths[id], 0);
    const points = Math.max(Math.min(size, 9), Math.min(size, 1000 * width / units));
    if (units * points > width * 1000) {
      const end = font.glyphs['…'];
      units += font.widths[end];
      while (ids.length && units * points > width * 1000) units -= font.widths[ids.pop()];
      ids.push(end);
    }
    if (right) x -= units * points / 1000;
    commands.push('BT /F' + (+bold) + ' ' + num(points) + ' Tf ' + rgb(colour) +
      ' rg ' + num(x) + ' ' + (842 - y) + ' Td <' + ids.map(hex).join('') + '> Tj ET');
  }
  return {rule, line, bytes: () => documentBytes(commands.join('\n'))};
}
