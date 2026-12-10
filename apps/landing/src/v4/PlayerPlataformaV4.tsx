import React, { useEffect, useState } from 'react'
import { Play } from 'lucide-react'
import { track } from '../lib/analytics'

/* VÍDEO DA PLATAFORMA (Wistia uqkf0nvmo3, ~2 min) — no lugar da jornada
   animada em cinco painéis (JornadaPlataformaV4), pedido de 10/12.

   A CAPA é feita em HTML, não imagem: é a primeira tela do próprio vídeo
   ("Sua proposta tem nota." em branco, "A do seu concorrente também." em
   laranja, sobre o azul-marinho do vídeo). Texto nítido em qualquer tela,
   zero bytes de imagem, e as frases vêm do mesmo título da seção, então a
   capa não fica desatualizada se o título for editado no admin.

   O player do Wistia só carrega no clique (mesmo padrão do VideoV4): os
   scripts dele pesam e esta é a segunda dobra da página. */

const MEDIA_ID = 'uqkf0nvmo3'

export const PlayerPlataformaV4: React.FC<{ tituloBranco: string; tituloLaranja: string }> = ({
  tituloBranco,
  tituloLaranja,
}) => {
  const [showPlayer, setShowPlayer] = useState(false)
  const [playerReady, setPlayerReady] = useState(false)
  const WistiaPlayer = 'wistia-player' as React.ElementType

  useEffect(() => {
    if (!showPlayer) return
    const scripts: Array<[string, boolean]> = [
      ['https://fast.wistia.com/player.js', false],
      [`https://fast.wistia.com/embed/${MEDIA_ID}.js`, true],
    ]
    for (const [src, modulo] of scripts) {
      if (document.querySelector(`script[src='${src}']`)) continue
      const script = document.createElement('script')
      script.src = src
      script.async = true
      if (modulo) script.type = 'module'
      document.body.appendChild(script)
    }
    const id = window.setTimeout(() => setPlayerReady(true), 800)
    return () => window.clearTimeout(id)
  }, [showPlayer])

  const abrir = (origem: string) => {
    track('video_play', { origem, video: 'plataforma' })
    setShowPlayer(true)
  }

  return (
    <div
      className="group relative flex aspect-video cursor-pointer items-center justify-center overflow-hidden rounded-[1.5rem] border border-white/10 bg-[#0b1120] shadow-[0_60px_120px_-40px_rgba(0,0,0,0.95)]"
      onClick={() => !showPlayer && abrir('poster')}
      role={showPlayer ? undefined : 'button'}
      tabIndex={showPlayer ? undefined : 0}
      aria-label={showPlayer ? undefined : 'Assistir ao vídeo da Plataforma'}
      onKeyDown={(event) => {
        if (!showPlayer && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          abrir('teclado')
        }
      }}
    >
      {!showPlayer ? (
        <>
          {/* MESMO FORMATO DO PLAYER DA SEÇÃO "ATENÇÃO CRÍTICA" (VideoV4), pedido
              de 10/12: play branco central com anel tracejado girando, rodapé
              com selo + título + duração e a linha laranja na base. A única
              diferença é a capa, que aqui são as frases do primeiro quadro. */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent transition-colors duration-500" aria-hidden />

          {/* Frases + play empilhados no centro. Centradas num div (e não no
              <p>) por causa do `.v4-just`, ver PlatformV4. */}
          <div className="relative z-10 -mt-6 flex flex-col items-center px-3 text-center md:-mt-10 md:px-6">
            <p className="font-['Sora'] text-[clamp(1.05rem,5.2vw,3.75rem)] font-extrabold leading-[1.15] tracking-tight text-white">
              {tituloBranco}
            </p>
            <p className="font-['Sora'] text-[clamp(1.05rem,5.2vw,3.75rem)] font-extrabold leading-[1.15] tracking-tight text-orange-500">
              {tituloLaranja}
            </p>

            <div className="relative mt-3 flex h-16 w-16 items-center justify-center md:mt-6 md:h-24 md:w-24">
              <span className="v4-spin-slow absolute inset-0 rounded-full border border-dashed border-white/30" aria-hidden />
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-2xl transition-colors duration-300 group-hover:bg-orange-500 md:h-16 md:w-16">
                <Play className="ml-1 h-4 w-4 fill-slate-900 text-slate-900 transition-colors duration-300 group-hover:fill-white group-hover:text-white md:h-6 md:w-6" aria-hidden />
              </span>
            </div>
          </div>

          {/* Barra inferior, como no VideoV4. No celular só a duração: a 16:9
              estreita não comporta frase + play + selo + título. */}
          <div className="absolute bottom-4 left-4 right-4 z-10 flex items-end justify-end gap-4 sm:justify-between md:bottom-9 md:left-10 md:right-10">
            <div className="hidden min-w-0 sm:block">
              <p className="v4-mono text-[11px] font-bold uppercase tracking-[0.25em] text-orange-400">Demonstração</p>
              <p className="mt-1.5 font-['Sora'] text-xl font-bold tracking-tight text-white md:text-2xl">
                Plataforma de Avaliação
              </p>
            </div>
            <div className="v4-mono shrink-0 rounded-full border border-white/15 bg-black/40 px-3 py-1.5 text-[10px] uppercase tracking-[0.25em] text-white backdrop-blur-md md:px-4 md:py-2">
              02:10
            </div>
          </div>

          {/* Linha decorativa de "progresso" */}
          <div className="absolute bottom-0 left-0 h-[3px] w-1/4 bg-gradient-to-r from-orange-500 to-amber-400" aria-hidden />
        </>
      ) : (
        <div className="absolute inset-0 bg-[#0b1120]">
          <style>{`
            wistia-player[media-id="${MEDIA_ID}"] {
              opacity: ${playerReady ? '1' : '0'} !important;
              transition: opacity 0.8s ease-in-out !important;
            }
            wistia-player[media-id="${MEDIA_ID}"]::part(poster),
            wistia-player[media-id="${MEDIA_ID}"]::part(thumbnail) { display: none !important; }
          `}</style>
          <WistiaPlayer
            media-id={MEDIA_ID}
            aspect="1.7777777777777777"
            autoPlay="true"
            preload="metadata"
            controlsVisibleOnLoad="true"
            silentAutoPlay="false"
          ></WistiaPlayer>
        </div>
      )}
    </div>
  )
}
