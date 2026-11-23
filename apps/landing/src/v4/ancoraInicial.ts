/* Link com âncora aberto de fora (Francis, 22/11: a figurinha do Story do
   vídeo da live aponta para solarbuyside.com.br/#lancamento).

   O navegador rola até a âncora UMA vez, no carregamento. Só que esta página
   continua crescendo depois disso: imagens lazy acima do bloco ganham altura,
   fontes trocam, o conteúdo do CMS reflui. Medido no celular (iPhone 13), o
   bloco da live terminava 880px ABAIXO da tela, e o lead caía no meio da
   Plataforma sem ver o formulário.

   Então, enquanto o layout se mexe, realinhamos com a âncora. Para assim que o
   visitante toca, rola ou tecla (ele assumiu o controle) ou após 6s. */
const LIMITE_MS = 6000

export function manterAncoraInicial(): () => void {
  const id = decodeURIComponent(window.location.hash.slice(1))
  if (!id) return () => {}

  let encerrado = false
  const realinhar = () => {
    if (encerrado) return
    /* 'instant': a LP tem scroll-behavior: smooth, e uma rolagem suave a cada
       mudança de altura viraria um tremelique. scrollIntoView respeita o
       scroll-margin-top que desconta o cabeçalho fixo (v4.css). */
    document.getElementById(id)?.scrollIntoView({ behavior: 'instant', block: 'start' })
  }

  const observer = new ResizeObserver(realinhar)
  observer.observe(document.body)
  const eventos = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const
  const encerrar = () => {
    if (encerrado) return
    encerrado = true
    observer.disconnect()
    eventos.forEach((e) => window.removeEventListener(e, encerrar))
    window.clearTimeout(timer)
    // index.html desligou o smooth para o pulo inicial; os botões voltam a rolar suave.
    document.documentElement.style.scrollBehavior = ''
  }
  eventos.forEach((e) => window.addEventListener(e, encerrar, { passive: true }))
  const timer = window.setTimeout(encerrar, LIMITE_MS)
  realinhar()
  return encerrar
}
