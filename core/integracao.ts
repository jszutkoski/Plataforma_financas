/**
 * Liga os dois núcleos: um aporte ou resgate é digitado uma vez, no Finanças, e a movimentação correspondente
 * aparece, acompanha e some no Patrimônio. O sentido é um só, então não há como os dois lados divergirem.
 */
import * as financas from './financas/api.ts'
import * as patrimonio from './patrimonio/api.ts'

export function iniciar() {
  const sincronizar = (o?: { apagar: boolean }) => {
    // uma falha aqui não pode impedir a gravação no Finanças, que já aconteceu
    try { patrimonio.sincronizar(o) } catch (e) { console.error('[integração]', e) }
  }
  financas.aoMudar(sincronizar)
  sincronizar()
}
