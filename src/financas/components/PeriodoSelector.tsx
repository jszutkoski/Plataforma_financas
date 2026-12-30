import { MESES_CURTO } from '@fin-shared/types'
import type { ResultadoMes } from '@fin/lib/analytics'
import { fmtBRL, nomeMes } from '@fin/lib/format'

interface Props { anos: number[]; ano: number; mes: number | null; resultados: ResultadoMes[]; onAno: (a: number) => void; onMes: (m: number | null) => void; modo: 'mensal' | 'anual'; onModo: (m: 'mensal' | 'anual') => void }

/** altura máxima da barra, em px, de cada lado da linha do zero */
const ALTURA = 24
const frase = (r: ResultadoMes) => `${nomeMes(r.mes)}: ${!r.temDados ? 'sem lançamentos' : `${r.resultado >= 0 ? 'sobraram' : 'faltaram'} ${fmtBRL(Math.abs(r.resultado))}${r.andamento ? ' até agora' : ''}`}`

/** Ano, mês e modo. Sob cada mês, uma barra: para cima se sobrou, para baixo se os gastos passaram da renda. */
export function PeriodoSelector({ anos, ano, mes, resultados, onAno, onMes, modo, onModo }: Props) {
  const lista = anos.includes(ano) ? anos : [...anos, ano].sort()
  const idx = lista.indexOf(ano)
  const teto = Math.max(...resultados.map((r) => Math.abs(r.resultado)), 1)
  const seta = 'w-7 h-9 rounded-lg text-lg text-ink-2 hover:bg-surface-2 disabled:opacity-30'
  return (
    <div className="card px-3 py-2.5 flex flex-wrap items-center gap-x-5 gap-y-1">
      <div className="flex items-center gap-0.5">
        <button className={seta} onClick={() => idx > 0 && onAno(lista[idx - 1])} disabled={idx <= 0} aria-label="Ano anterior">‹</button>
        <select className="rounded-lg h-9 px-1 font-semibold text-[15px] bg-surface hover:bg-surface-2 cursor-pointer" value={ano} onChange={(e) => onAno(Number(e.target.value))} aria-label="Ano">
          {lista.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <button className={seta} onClick={() => idx < lista.length - 1 && onAno(lista[idx + 1])} disabled={idx >= lista.length - 1} aria-label="Próximo ano">›</button>
      </div>

      {/* em janela estreita os meses descem para uma linha própria */}
      <div className="grid grid-cols-12 order-last basis-full min-[1180px]:order-none min-[1180px]:basis-0 grow">
        {resultados.map((r, i) => {
          const ativo = modo === 'mensal' && mes === r.mes
          const positivo = r.resultado >= 0
          const cor = positivo ? 'var(--renda)' : 'var(--bad)'
          const altura = !r.temDados || r.resultado === 0 ? 0 : Math.max(4, Math.round((Math.abs(r.resultado) / teto) * ALTURA))
          return (
            <button key={r.mes} onClick={() => { onModo('mensal'); onMes(r.mes) }} aria-pressed={ativo} aria-label={frase(r)}
              className={`group relative rounded-lg pt-1.5 pb-1 text-[13px] ${ativo ? 'font-bold text-ink' : `font-medium hover:bg-surface-2 ${r.temDados ? 'text-ink-2' : 'text-muted'}`}`} style={ativo ? { background: 'var(--selecao)' } : undefined}>
              {MESES_CURTO[i]}
              <span aria-hidden className="relative block mt-1" style={{ height: ALTURA * 2 + 1 }}>
                <span className="absolute inset-x-0 h-px" style={{ top: ALTURA, background: 'var(--axis)' }} />
                {altura > 0 && <span data-barra className="absolute left-1/2 -ml-[7px] w-[14px]" style={{ height: altura, ...(positivo ? { bottom: ALTURA + 1, borderRadius: '3px 3px 0 0' } : { top: ALTURA + 1, borderRadius: '0 0 3px 3px' }), ...(r.andamento ? { border: `1.5px solid ${cor}` } : { background: cor }) }} />}
              </span>
              <span aria-hidden className={`dica ${i < 3 ? 'left-0' : i > 8 ? 'right-0' : 'left-1/2 -translate-x-1/2'}`}>
                <strong className="block font-semibold">{frase(r)}</strong>
                {r.temDados && <>
                  <span className="flex justify-between gap-6 text-ink-2"><span>Renda líquida</span><span>{fmtBRL(r.renda)}</span></span>
                  <span className="flex justify-between gap-6 text-ink-2"><span>Gastos</span><span>{fmtBRL(r.gastos)}</span></span>
                  {r.investimentos !== 0 && <span className="block mt-1 text-muted">Sem contar {fmtBRL(Math.abs(r.investimentos))} {r.investimentos > 0 ? 'resgatados' : 'aplicados'}.</span>}
                </>}
              </span>
            </button>
          )
        })}
      </div>

      <div className="ml-auto min-[1180px]:ml-0 flex rounded-lg overflow-hidden border" style={{ borderColor: 'var(--border)' }} role="group" aria-label="Período">
        {(['mensal', 'anual'] as const).map((m) => <button key={m} aria-pressed={modo === m} className={`px-3 py-2 text-sm ${modo === m ? 'font-medium' : 'text-ink-2 hover:bg-surface-2'}`} style={modo === m ? { background: 'var(--selecao)' } : undefined} onClick={() => onModo(m)}>{m === 'mensal' ? 'Mensal' : 'Anual'}</button>)}
      </div>
    </div>
  )
}
