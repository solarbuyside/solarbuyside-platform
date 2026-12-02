/**
 * Sanitiza o texto de um bloco legal para render seguro com
 * dangerouslySetInnerHTML. Só sobrevive <strong> e <em> (sem atributos);
 * qualquer outra tag/atributo é removida. O editor (/admin/legal) grava o
 * innerHTML do contentEditable; a sanitização aqui é a barreira anti-XSS.
 *
 * Funciona por tokenização, não por uma passada de regex: o texto é quebrado
 * em tags completas (`<...>` sem `<` dentro) e trechos de texto. Tags
 * permitidas viram `<strong>`/`<em>` canônicos; as demais somem. Todo o texto
 * restante é escapado, então um `<` solto ou uma tag sem `>` (ex.:
 * `<img src=x onerror=...`) chega ao navegador como texto, nunca como HTML.
 * Entidades já existentes (&amp;, &nbsp;, &#39;) são preservadas.
 */
export function sanitizeRichText(input: string): string {
  if (!input) return "";
  return input
    .split(/(<[^<>]*>)/g)
    .map((part) => {
      if (part.startsWith("<") && part.endsWith(">") && part.length > 1) {
        const m = part.match(/^<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)/);
        if (!m) return escapeText(part);
        const isClose = m[1] === "/";
        const name = m[2].toLowerCase();
        if (name === "strong" || name === "b") return isClose ? "</strong>" : "<strong>";
        if (name === "em" || name === "i") return isClose ? "</em>" : "<em>";
        if (name === "br") return " ";
        return ""; // remove qualquer outra tag (e atributos)
      }
      return escapeText(part);
    })
    .join("");
}

function escapeText(text: string): string {
  return text
    .replace(/&(?!(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
