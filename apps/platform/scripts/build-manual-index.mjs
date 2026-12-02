/**
 * Gera o índice do Manual Solar Buy-Side (texto por página + bookmarks).
 *
 * O Manual é conteúdo PAGO e o repositório é público: o PDF NUNCA fica em
 * public/ nem no git, e o índice também não. Uso:
 *   node scripts/build-manual-index.mjs <caminho/do/manual.pdf>
 *
 * Saída: conteudo/manual-index.json (ignorado pelo git). Depois de gerar,
 * suba o arquivo para o bucket PRIVADO "manuais" do Supabase como
 * "manual-index.json" — é de lá que a plataforma lê (src/lib/manual/manual-index.ts).
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

const pdfArg = process.argv[2];
if (!pdfArg) {
  console.error("Uso: node scripts/build-manual-index.mjs <caminho/do/manual.pdf>");
  process.exit(1);
}
const pdfPath = resolve(process.cwd(), pdfArg);
if (!existsSync(pdfPath)) {
  console.error("PDF não encontrado:", pdfPath);
  process.exit(1);
}
if (pdfPath.startsWith(resolve(root, "public"))) {
  console.error("O PDF do Manual não pode ficar em public/ (é conteúdo pago).");
  process.exit(1);
}
const pdfName = basename(pdfPath);
console.log("Manual:", pdfName);

const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");

const data = new Uint8Array(readFileSync(pdfPath));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
console.log("Páginas:", doc.numPages);

// Mapeia destino (ref/explícito) -> número da página (1-based).
async function destToPage(dest) {
  try {
    let explicit = dest;
    if (typeof dest === "string") explicit = await doc.getDestination(dest);
    if (!explicit) return null;
    const ref = explicit[0];
    if (ref == null) return null;
    const idx = await doc.getPageIndex(ref);
    return idx + 1;
  } catch {
    return null;
  }
}

// Outline (bookmarks) -> árvore com páginas.
async function mapOutline(items) {
  if (!items) return [];
  const out = [];
  for (const it of items) {
    const page = await destToPage(it.dest);
    out.push({
      title: it.title?.trim() ?? "",
      page,
      children: await mapOutline(it.items),
    });
  }
  return out;
}

const rawOutline = await doc.getOutline();
const outline = await mapOutline(rawOutline);

// Texto por página.
const pages = [];
for (let n = 1; n <= doc.numPages; n += 1) {
  const page = await doc.getPage(n);
  const content = await page.getTextContent();
  const text = content.items
    .map((i) => ("str" in i ? i.str : ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  pages.push({ page: n, text });
  if (n % 25 === 0) console.log(`  ...${n}/${doc.numPages}`);
}

const outDir = resolve(root, "conteudo");
mkdirSync(outDir, { recursive: true });
const result = { pdf: pdfName, numPages: doc.numPages, outline, pages };
writeFileSync(resolve(outDir, "manual-index.json"), JSON.stringify(result));
console.log(
  `OK: conteudo/manual-index.json (${outline.length} itens de índice, ${pages.length} páginas). Suba para o bucket privado "manuais".`,
);
