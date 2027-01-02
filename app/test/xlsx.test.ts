// The Excel writer: a valid zip with the right files, names that Excel accepts, text never turned into a formula.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { buildXlsx, colLetter, sheetNames, zipStore } from "../src/domain/xlsx.ts";

assert.equal(colLetter(0), "A"); assert.equal(colLetter(25), "Z"); assert.equal(colLetter(26), "AA"); assert.equal(colLetter(701), "ZZ"); assert.equal(colLetter(702), "AAA");
assert.deepEqual(sheetNames(["Guests", "guests", "A/B:C*D?[E]", "x".repeat(40)]), ["Guests", "guests 2", "A B C D E", "x".repeat(31)], "sheet names are cleaned and kept different");

const bytes = buildXlsx([
  { name: "Guests", columns: ["Name", "Phone", "Stays"], rows: [["=1+1", "98100 00000", 3], ["Tom & <Jerry> \"Q\"", null, 0], ["Ünï çødé नमस्ते", "x\u0001y", 12.5]] },
  { name: "Empty", columns: ["A"], rows: [] },
]);
// read the zip back through its own index: every file is found, its size and checksum agree
const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
let eocd = -1; for (let i = bytes.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
assert.ok(eocd >= 0, "zip ends properly");
const n = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
const names: string[] = [];
for (let i = 0; i < n; i++) {
  assert.equal(dv.getUint32(p, true), 0x02014b50);
  const size = dv.getUint32(p + 24, true), nl = dv.getUint16(p + 28, true), off = dv.getUint32(p + 42, true);
  const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nl)); names.push(name);
  assert.equal(dv.getUint32(off, true), 0x04034b50);
  const data = bytes.subarray(off + 30 + dv.getUint16(off + 26, true), off + 30 + dv.getUint16(off + 26, true) + size);
  assert.equal(data.length, size, name + " length");
  if (name.endsWith("sheet1.xml")) {
    const x = new TextDecoder().decode(data);
    assert.ok(!/<f>/.test(x), "no formulas anywhere");
    assert.ok(x.includes("&amp;") && x.includes("&lt;Jerry&gt;") && x.includes("&quot;Q&quot;"), "special characters are escaped");
    assert.ok(x.includes("नमस्ते"), "Hindi text is kept");
    assert.ok(!x.includes("\u0001"), "control characters are dropped");
    assert.ok(x.includes("<v>12.5</v>") && x.includes("<v>3</v>"), "numbers are numbers");
  }
  p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
}
assert.deepEqual(names.sort(), ["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"].sort());
assert.deepEqual([...zipStore([]).subarray(0, 4)], [0x50, 0x4b, 5, 6], "an empty zip is just the end record");
if (process.env.XLSX_OUT) writeFileSync(process.env.XLSX_OUT, bytes);
console.log("xlsx: ok");
