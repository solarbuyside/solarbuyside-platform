import React from 'react'
import { ChevronLeft } from 'lucide-react'

type LegalSection = {
  heading?: string
  paragraphs: React.ReactNode[]
  list?: React.ReactNode[]
}

type Block = { type: 'heading' | 'p'; text: string }

// Só <strong>/<em> sobrevivem (espelha src/lib/legal/rich.ts da plataforma).
// Tokeniza (tags completas x texto) e escapa todo o texto: um `<` solto ou uma
// tag sem `>` vira texto, nunca HTML.
function sanitizeRich(input: string): string {
  if (!input) return ''
  return input
    .split(/(<[^<>]*>)/g)
    .map((part) => {
      if (part.startsWith('<') && part.endsWith('>') && part.length > 1) {
        const m = part.match(/^<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)/)
        if (!m) return escapeText(part)
        const isClose = m[1] === '/'
        const name = m[2].toLowerCase()
        if (name === 'strong' || name === 'b') return isClose ? '</strong>' : '<strong>'
        if (name === 'em' || name === 'i') return isClose ? '</em>' : '<em>'
        if (name === 'br') return ' '
        return ''
      }
      return escapeText(part)
    })
    .join('')
}

function escapeText(text: string): string {
  return text
    .replace(/&(?!(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

type LegalPageProps = {
  title: string
  sections: LegalSection[]
  /** slug em legal_docs (scope=landing). Quando há conteúdo no banco, ele vence. */
  slug?: string
}

export const LegalPage: React.FC<LegalPageProps> = ({ title, sections, slug }) => {
  const [blocks, setBlocks] = React.useState<Block[] | null>(null)

  React.useEffect(() => {
    const url = import.meta.env.VITE_SUPABASE_URL
    const anon = import.meta.env.VITE_SUPABASE_ANON_KEY
    if (!slug || !url || !anon) return
    fetch(`${url}/rest/v1/legal_docs?scope=eq.landing&slug=eq.${slug}&select=blocks`, {
      headers: { apikey: anon, Authorization: `Bearer ${anon}` },
    })
      .then((r) => r.json())
      .then((rows) => {
        const b = Array.isArray(rows) && rows[0]?.blocks
        if (Array.isArray(b) && b.length > 0) setBlocks(b as Block[])
      })
      .catch(() => {})
  }, [slug])

  return (
    <main className="min-h-screen bg-gradient-to-b from-[#0B1120] via-[#0A1730] to-[#020617] text-slate-200">
      <div className="max-w-5xl mx-auto px-6 py-20">
        <a
          href="/"
          className="inline-flex items-center gap-2 text-sm font-semibold text-slate-300 hover:text-orange-500 transition-colors"
        >
          <ChevronLeft size={18} />
          Voltar
        </a>

        <h1 className="mt-6 text-[44px] sm:text-[50px] md:text-[50px] font-black text-orange-500 leading-[1.05]">
          {title}
        </h1>

        {blocks ? (
          // Conteúdo do banco (editável no /admin)
          <div className="mt-10 space-y-4">
            {blocks.map((b, i) =>
              b.type === 'heading' ? (
                <h2
                  key={i}
                  className="pt-4 text-2xl md:text-3xl font-bold text-white"
                  dangerouslySetInnerHTML={{ __html: sanitizeRich(b.text) }}
                />
              ) : (
                <p
                  key={i}
                  className="text-slate-300 leading-relaxed text-base md:text-lg text-justify [&_strong]:font-semibold [&_strong]:text-white"
                  dangerouslySetInnerHTML={{ __html: sanitizeRich(b.text) }}
                />
              ),
            )}
          </div>
        ) : (
          // Fallback: conteúdo em código
          <div className="mt-10 space-y-10">
            {sections.map((section, index) => (
              <section key={`${title}-${index}`} className="space-y-4">
                {section.heading && (
                  <h2 className="text-2xl md:text-3xl font-bold text-white">{section.heading}</h2>
                )}
                {section.paragraphs.map((paragraph, pIndex) => (
                  <p key={`${title}-${index}-${pIndex}`} className="text-slate-300 leading-relaxed text-base md:text-lg text-justify">
                    {paragraph}
                  </p>
                ))}
                {section.list && (
                  <ul className="list-disc list-inside space-y-2 text-slate-300 text-base md:text-lg text-justify">
                    {section.list.map((item, itemIndex) => (
                      <li key={`${title}-${index}-list-${itemIndex}`}>{item}</li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        )}
      </div>
    </main>
  )
}
