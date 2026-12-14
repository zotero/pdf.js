// Run after npx gulp generic
import assert from "node:assert/strict";
import test from "node:test";
import { DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { scanLegacyDocument } from "../src/core/module/legacy/scan.js";

function fixture(numPages) {
  const requested = new Set();
  const doc = {
    catalog: { numPages },
    pdfManager: { ensureCatalog: async () => null },
    async getPage(index) {
      assert.ok(index < numPages);
      requested.add(index);
      return { view: [0, 0, 200, 200], _parsedAnnotations: [] };
    },
  };
  return { doc, requested };
}

for (const count of [50, 51, 100, 101, 1000]) {
  test(`share background extractions on ${count} pages`, async () => {
    const { doc, requested } = fixture(count);
    const seen = new Set();
    const pages = await scanLegacyDocument(
      doc,
      async index => {
        assert.ok(!seen.has(index));
        seen.add(index);
        return [];
      },
      { ensureNotTerminated() {} }
    );
    assert.equal(seen.size, count > 100 ? 55 : count);
    assert.ok(requested.size <= seen.size);
    assert.deepEqual(pages, {});
  });
}

test("cancellation interrupts page label extraction and stops the scan", async () => {
  const { doc } = fixture(100);
  let calls = 0;
  const task = {
    ensureNotTerminated() {
      if (calls >= 2) {
        throw new Error("cancelled");
      }
    },
  };
  await assert.rejects(
    scanLegacyDocument(doc, async () => { calls++; return []; }, task),
    /cancelled/
  );
  assert.equal(calls, 2);
});

test("opt-in worker API shares one scan and keeps ordinary page requests unchanged", async () => {
  Object.assign(globalThis, { DOMMatrix, ImageData, Path2D });
  Uint8Array.prototype.toHex ??= function () {
    return Buffer.from(this).toString("hex");
  };
  const { getDocument } = await import("../build/generic/build/pdf.mjs");
  const task = getDocument({ data: makePDF(
    "BT /F1 10 Tf 10 50 Td (https://example.org) Tj ET"
  ), useSystemFonts: true });
  try {
    const doc = await task.promise;
    const pages = doc.getLegacyLinks();
    assert.equal(doc.getLegacyLinks(), pages);
    assert.deepEqual(await pages, {});
    const regular = await doc.getPageData({ pageIndex: 0 });
    const parsed = await doc.getPageDataWithLinks({ pageIndex: 0 });
    assert.equal(regular.parsedLinks, undefined);
    assert.deepEqual(regular.chars, parsed.chars);
    assert.equal(parsed.parsedLinks[0].url, "https://example.org");
  } finally {
    await task.destroy();
  }
});
function makePDF(
  content,
  {
    resources = "",
    objects: extraObjects = [],
    catalog = "",
    font = "Helvetica",
  } = {}
) {
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 160] " +
      `/Resources << /Font << /F1 4 0 R >> ${resources} >> /Contents 5 0 R >>`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /${font} >>`,
    stream(content),
    ...extraObjects,
  ];
  let pdf = "%PDF-1.7\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

function stream(content, entries = "") {
  return `<< /Length ${content.length} ${entries} >>\nstream\n${content}\nendstream`;
}
