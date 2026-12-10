import React from 'react'
import { useContent } from '../contexts/ContentContext'
import { CMSText } from '../components/CMSText'
import { Cta, CtaArrow, GrainOverlay, Kicker, Reveal, SolarCells } from './atoms'
import { scrollToId } from './scroll'
import { ID_LIVE, usePreLancamento } from './prelancamento'
import { criarTxt, temConteudo } from './cms'
import { PlayerPlataformaV4 } from './PlayerPlataformaV4'

/* PLATAFORMA DE AVALIAÇÃO — bloco reescrito conforme os slides do Francis
   (2026-06): copy virada pro vendedor ("sua proposta tem nota; teste antes que
   o mercado teste") + um EXEMPLO REAL da tela de Pontuação Geral embutido na LP.
   Estrutura da tabela (decisão do Francis):
   - índices por grupo + Índice de Confiabilidade, todos /100;
   - SEM as sub-linhas decimais "nota /10";
   - SEM a linha de Viabilidade (removida em 06/08, slide 5): ela existia só
     para mostrar "/" em todas as colunas, dizendo que é informativa e não
     pontua. Seis células vazias explicando uma ausência custavam mais atenção
     do que informavam;
   - Decisão do comprador: só a maior nota total sai como VENCEDORA e as
     demais como descartadas (Francis, 03/08);
   - Escala de risco abaixo da tabela, em tamanho menor e na régua /100;
   - mobile: 4 colunas (a vencedora + melhor e pior índice).
   Estilo segue o padrão das seções escuras: destaque de título em
   v4-serif laranja e lead em slate (sem o lead âmbar, que é exclusivo do
   spotlight do Manual). */

/* A ESCALA DE RISCO E A LEGENDA DO EXEMPLO SAÍRAM (pedido com print, 10/12).
   Elas explicavam a tabela da jornada animada, que deu lugar ao vídeo da
   Plataforma (PlayerPlataformaV4). Sem a tabela na tela, a régua e a frase
   "Seis propostas para o mesmo cliente..." não tinham mais o que legendar.
   `tableCaption` continua gravado no banco, só não é lido. */

export const PlatformV4: React.FC = () => {
  const { getSection } = useContent()
  const section = getSection('plataforma')
  const txt = criarTxt(section)

  const badge = txt('badge', 'Bônus Exclusivo')

  /* TÍTULO EM DUAS CORES — AS CORES INVERTERAM DE NOVO (Francis, 09/08:
     "gostaria inverter as cores: branco 'Sua Proposta Tem Nota', laranja 'A do
     Seu Concorrente Também'").

     Em 06/08 ele tinha pedido o contrário (slide 5: "a segunda parte do título
     deve ser de cor branca"). Mudou de ideia, e a nova versão é melhor: o
     laranja agora cai na virada da frase, que é onde está o argumento, em vez
     de no começo, que é só a constatação.

     Ele anotou "o ADM não permite", e estava certo: no banco a frase INTEIRA
     estava em `titleHighlight`, com `title` vazio. Uma parte só não tem como
     ter duas cores. Junto com esta mudança o texto foi separado nos dois
     campos, então agora ele controla as duas metades pelo editor.

     LEGADO: o ramo que parte a frase no primeiro ponto final continua, para
     instalações que ainda tenham tudo num campo só. Ele agora entrega a
     primeira sentença em BRANCO e o resto em laranja, acompanhando a
     inversão. */
  const tituloCms = txt('title', '')
  const destaqueCms = txt('titleHighlight', '')
  const [tituloBranco, tituloLaranja] = (() => {
    const titleWasConfigured = section?.texts.title !== undefined || section?.texts.titleHighlight !== undefined
    if (temConteudo(tituloCms) || temConteudo(destaqueCms)) {
      if (temConteudo(tituloCms)) return [tituloCms, destaqueCms]
      // Só o segundo campo preenchido: parte no primeiro ponto final.
      const ponto = destaqueCms.indexOf('. ')
      if (ponto === -1) return ['', destaqueCms]
      return [destaqueCms.slice(0, ponto + 1).trim(), destaqueCms.slice(ponto + 1).trim()]
    }
    return titleWasConfigured ? ['', ''] : ['Sua proposta tem nota.', 'A do seu concorrente também.']
  })()

  const lead =
    txt('lead', 'A Plataforma de Avaliação Solar Buy-Side revela as forças e fraquezas das suas ofertas, ajudando sua empresa a entregar propostas mais competitivas, confiáveis e persuasivas.')
  /* Frase acima do player e observação em letra miúda abaixo dele (pedido
     com print anotado, 09/12). Chaves novas no CMS: enquanto não existirem no
     banco, valem estes textos; apagadas no admin, somem da página. */
  const playerTitulo = txt('playerTitle', 'Veja como avaliar sua proposta')
  const playerObs = txt('playerNote', 'Obs.: na versão para integradores, o preenchimento dos dados é manual.')
  /* Os três bullets ("Compare propostas lado a lado", "Pontuação por
     reputação…", "Índice de Confiabilidade de 0 a 100") saíram na V5, slide 4:
     "Eliminar os 3 bullets".

     Faz sentido depois da própria seção ter crescido: a tabela comparativa, a
     escala de risco e a legenda do caso real já dizem as três coisas, e com
     mais evidência do que uma lista de promessas. `bullet1..3` continuam
     gravados no banco e ocultos no admin — se ele quiser de volta, é
     descomentar aqui, não redigitar. */
  // CTA 5 (Francis, slide 15: "criar CTA 5"). O botão já existia aqui, o que
  // mudou foi a frase: agora nomeia os três itens do pacote. O texto anterior
  // é tratado como legado para a LP não depender do seed.
  // Default = o texto que está no banco de produção (10/12), para a prévia
  // local mostrar o mesmo botão do site no ar.
  const ctaCms = txt('ctaButton', 'Quero o Método Completo - R$ 797,00')
  /* Pré-lançamento: o rótulo de vendas traz o preço ("R$ 797,00"), que não
     pode aparecer antes da live; o botão leva à inscrição, com o texto do
     período (seção `lancamento`, campo sectionCta). */
  const { preLancamento, live } = usePreLancamento()
  const ctaButton = preLancamento
    ? live('sectionCta', 'Quero participar da live de lançamento')
    : ctaCms === 'Quero o Manual + Plataforma'
      ? 'Quero o Manual + o Código + acesso à Plataforma'
      : ctaCms

  return (
    <section className="relative overflow-hidden bg-[#07090d] text-slate-100 antialiased">
      {/* GRADE PLENA, e não `center` (Gabriel, 09/08: "a segunda seção tem que
          continuar a primeira").

          A cor nunca foi o problema: as duas seções são #07090d, o mesmo preto
          do disco solar. O que criava a linha de costura era a GRADE. O Hero
          termina com as células acesas na borda de baixo, e o `fade="center"`
          é uma máscara radial que zera a grade justamente na borda de cima
          desta seção. Grade acima, nada abaixo: o olho lê a diferença de
          textura como diferença de cor, porque as linhas a 7% de branco
          clareiam a média do preto.

          Com `full` a grade atravessa a emenda inteira. E ela casa sozinha,
          sem calibragem: `.v4-cells` usa `background-attachment: fixed`, então
          a fase das linhas é a mesma em todas as seções e os quadrados de 40px
          continuam alinhados de uma para a outra. É exatamente o caso de ponte
          para o qual o `full` existe (ver `SolarCells` em atoms.tsx). */}
      <SolarCells fade="full" />
      {/* O GRÃO, que faltava. Com a grade corrigida ainda sobrava uma linha
          visível na emenda, então em vez de continuar no olho eu medi os pixels
          dos dois lados: acima 11,21 de luminância média com desvio 0,161;
          abaixo 9,67 com desvio ZERO. Ou seja, o lado do Hero tem textura e
          este era liso — e liso encostado em granulado o olho lê como duas
          cores, mesmo os dois sendo #07090d.

          O Hero cobre a seção inteira com `v4-noise` a 3%, que soma ~1,5 nível
          de claridade e o grão. `GrainOverlay` é o mesmo recurso já usado em
          quase toda seção escura da LP (Manual, Retorno, Transformação,
          Pricing, Vídeo, fechamento); estas duas eram as que tinham ficado de
          fora. 0.03 e não o 0.028 padrão do átomo, para bater exatamente com o
          valor do Hero e o degrau fechar em zero. */}
      <GrainOverlay opacity={0.03} />

      {/* pt menor no celular (Francis, 09/08): junto com o pé encurtado do Hero,
          é o que faz o título desta seção aparecer logo depois do CTA em vez de
          depois de uma tela de céu vazio. No desktop nada muda. */}
      <div className="relative z-10 mx-auto max-w-7xl px-6 pb-24 pt-12 md:py-32">
        {/* Header em largura própria: o texto deixa de disputar com a tabela */}
        <div className="max-w-3xl">
          <Reveal>
            <Kicker tone="dark">{badge}</Kicker>
          </Reveal>
          <Reveal delay={90}>
            <h2 className="mt-4 font-['Sora'] text-[clamp(2.1rem,4vw,3.4rem)] font-extrabold leading-[1.08] tracking-tight text-white">
              {/* Espaço DENTRO da expressão: dois text nodes adjacentes quebram
                  a hidratação (ver ContextV4). Sem a segunda parte, o título é
                  só o trecho laranja — nada de span vazio nem espaço solto no
                  fim da frase. */}
              {tituloBranco ? (
                <>
                  {`${tituloBranco} `}
                  <span className="v4-serif text-orange-400">{tituloLaranja}</span>
                </>
              ) : (
                <span className="v4-serif text-orange-400">{tituloLaranja}</span>
              )}
            </h2>
          </Reveal>
          <Reveal delay={170}>
            <p className="mt-6 max-w-2xl text-xl leading-relaxed text-slate-400">{lead}</p>
          </Reveal>
        </div>

        {/* Exemplo real da tela de Pontuação Geral + escala de risco */}
        <div className="relative mt-12">
          <div className="pointer-events-none absolute -inset-10 rounded-full bg-orange-500/[0.07] blur-[130px]" aria-hidden />
          <Reveal className="relative">
            {temConteudo(playerTitulo) && (
              <p className="mb-4 font-['Sora'] text-lg font-bold text-white md:text-xl">
                <CMSText value={playerTitulo} />
              </p>
            )}
            {/* O vídeo substituiu a jornada animada (JornadaPlataformaV4, mantida no
                repo caso volte). A capa repete o título da seção. */}
            <PlayerPlataformaV4
              tituloBranco={tituloBranco || 'Sua proposta tem nota.'}
              tituloLaranja={tituloLaranja || 'A do seu concorrente também.'}
            />
            {temConteudo(playerObs) && (
              /* Centralizado no div, não no <p>: o `.v4-just` (texto justificado
                 no desktop) devolve `inherit` para p com text-center e só
                 respeita o alinhamento quando ele vem do pai. */
              <div className="mt-3 text-center">
                <p className="text-base leading-snug text-slate-300">
                  <CMSText value={playerObs} />
                </p>
              </div>
            )}
          </Reveal>
        </div>


        {/* Aqui ficava a lista "O que isso significa na prática", com os três
            bullets eliminados no slide 4 da V5. Ver o comentário na leitura de
            `bullet1..3` acima. */}

        {/* Botão laranja cheio (era ghost-dark, apagado demais) e sem a nota
            "Acesso por 6 meses..." embaixo. Gabriel, 26/07. */}
        {temConteudo(ctaButton) && <Reveal delay={200} className="mt-8 flex justify-center">
          <Cta size="lg" onClick={() => scrollToId(preLancamento ? ID_LIVE : 'oferta')}>
            {ctaButton}
            <CtaArrow size={20} />
          </Cta>
        </Reveal>}
      </div>
    </section>
  )
}
