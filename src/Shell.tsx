import { useEffect, useMemo, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { useStore as useFin } from '@fin/lib/store'
import { useStore as usePat } from '@pat/lib/store'
import { Toast as ToastFin } from '@fin/components/ui'
import { Toast as ToastPat } from '@pat/components/ui'
import { BuscaGlobal } from './BuscaGlobal'
import { AvisoCopias } from './Copias'
import { Atualizacao } from './Atualizacao'
import { Protecao } from './Protecao'
import { definirOculto } from '@fin/lib/format'

interface Tela { to: string; rotulo: string }
/** Item do menu. Com `abas`, reúne telas usadas de vez em quando; elas aparecem no alto da página. */
interface Item { rotulo: string; to: string; abas?: Tela[] }

const NAV_FIN: Item[] = [
  { to: '/financas', rotulo: 'Painel' },
  { to: '/financas/lancamentos', rotulo: 'Lançamentos' },
  { to: '/financas/recorrentes', rotulo: 'Recorrentes' },
  { to: '/financas/tendencias', rotulo: 'Tendências' },
  { to: '/financas/projetos', rotulo: 'Projetos' },
  { to: '/financas/categorias', rotulo: 'Categorias e dados', abas: [
    { to: '/financas/categorias', rotulo: 'Categorias e contas' }, { to: '/financas/importar', rotulo: 'Importar' }, { to: '/financas/dados', rotulo: 'Dados e backup' },
  ] },
]
const NAV_PAT: Item[] = [
  { to: '/patrimonio', rotulo: 'Painel' },
  { to: '/patrimonio/anos', rotulo: 'Histórico' },
  { to: '/patrimonio/investimentos', rotulo: 'Carteira e bens', abas: [
    { to: '/patrimonio/investimentos', rotulo: 'Investimentos' }, { to: '/patrimonio/movimentacoes', rotulo: 'Movimentações' }, { to: '/patrimonio/bens', rotulo: 'Bens, dívidas e contas' },
  ] },
  { to: '/patrimonio/conferir', rotulo: 'Conferir' },
  { to: '/patrimonio/dados', rotulo: 'Dados e backup', abas: [{ to: '/patrimonio/dados', rotulo: 'Dados e backup' }, { to: '/patrimonio/importar', rotulo: 'Importar' }] },
]
const telasDe = (nav: Item[], secao: string) => nav.flatMap((n) => (n.abas ?? [n]).map((t) => ({ rotulo: t.rotulo, to: t.to, secao })))

function useTema() {
  const [tema, setTema] = useState<'claro' | 'escuro' | 'auto'>(() => (localStorage.getItem('app.tema') as 'claro' | 'escuro' | 'auto') || 'auto')
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const aplicar = () => document.documentElement.classList.toggle('dark', tema === 'escuro' || (tema === 'auto' && mq.matches))
    aplicar(); mq.addEventListener('change', aplicar)
    localStorage.setItem('app.tema', tema)
    return () => mq.removeEventListener('change', aplicar)
  }, [tema])
  return { tema, setTema }
}

/** Casca única do aplicativo: as duas seções dividem janela, tema e barra lateral. */
export function Shell() {
  const fin = useFin()
  const pat = usePat()
  const { tema, setTema } = useTema()
  const local = useLocation()
  const emPatrimonio = local.pathname.startsWith('/patrimonio')
  const nav = emPatrimonio ? NAV_PAT : NAV_FIN
  const secao = emPatrimonio ? pat : fin
  const erro = fin.erro ?? pat.erro
  definirOculto(pat.oculto) // antes de desenhar as telas do Finanças

  const [busca, setBusca] = useState(false)
  useEffect(() => {
    const atalho = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setBusca((b) => !b) } }
    window.addEventListener('keydown', atalho)
    return () => window.removeEventListener('keydown', atalho)
  }, [])
  const telas = useMemo(() => [...telasDe(NAV_FIN, 'Finanças'), ...telasDe(NAV_PAT, 'Patrimônio'), { rotulo: 'Fechar mês', to: '/patrimonio/atualizar', secao: 'Patrimônio' }], [])

  const ativo = (n: Item) => (n.abas ? n.abas.some((a) => a.to === local.pathname) : n.to === local.pathname || (n.to === '/patrimonio' && local.pathname === '/patrimonio/atualizar'))
  const abas = nav.find((n) => n.abas && ativo(n))?.abas
  const pendentes = pat.conferir.total
  const secaoCls = (on: boolean) => `px-2.5 py-2 ${on ? 'font-semibold border-b-2 border-renda' : 'text-ink-2 hover:text-ink border-b-2 border-transparent'}`

  return (
    <div className="min-h-screen flex">
      <aside className="flex flex-col w-56 shrink-0 p-3 gap-0.5 sticky top-0 h-screen overflow-y-auto" style={{ background: 'var(--surface)' }}>
        <div className="flex gap-1 mb-3">
          <NavLink to="/financas" className={() => secaoCls(!emPatrimonio)}>Finanças</NavLink>
          <NavLink to="/patrimonio" className={() => secaoCls(emPatrimonio)}>Patrimônio</NavLink>
        </div>
        <button className="mb-3 flex items-center rounded-lg border px-3 py-2 text-sm text-muted hover:bg-surface-2" style={{ borderColor: 'var(--border)' }} onClick={() => setBusca(true)}>
          <span className="flex-1 text-left">Buscar</span><kbd className="text-[11px]">Ctrl K</kbd>
        </button>
        {nav.map((n) => (
          <NavLink key={n.to} to={n.to} className={() => `flex items-center justify-between rounded-lg px-3 py-2.5 ${ativo(n) ? 'bg-surface-2 font-medium' : 'text-ink-2 hover:bg-surface-2'}`} aria-current={ativo(n) ? 'page' : undefined}>
            {n.rotulo}{n.to === '/patrimonio/conferir' && pendentes > 0 && <span className="text-resgate font-semibold tnum" aria-label={`${pendentes} para conferir`}>{pendentes}</span>}
          </NavLink>
        ))}
        <div className="mt-auto pt-6 px-2 text-xs text-ink-2 space-y-3">
          <AvisoCopias />
          <Atualizacao />
          <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={pat.oculto} onChange={(e) => pat.setOculto(e.target.checked)} /> Ocultar valores</label>
          <label className="block">Tema
            <select className="input !py-1 mt-1 text-xs" value={tema} onChange={(e) => setTema(e.target.value as 'claro' | 'escuro' | 'auto')}>
              <option value="auto">Automático</option><option value="claro">Claro</option><option value="escuro">Escuro</option>
            </select>
          </label>
        </div>
      </aside>
      <main className="flex-1 min-w-0 px-8 py-7 max-w-[1500px]">
        {erro && <div className="card p-3 mb-3 text-sm text-bad">Não foi possível ler os dados locais: {erro}</div>}
        {abas && <nav aria-label="Telas desta seção" className="flex gap-5 mb-6 border-b" style={{ borderColor: 'var(--border)' }}>{abas.map((a) => <NavLink key={a.to} to={a.to} className={({ isActive }) => `py-2 -mb-px border-b-2 ${isActive ? 'border-renda font-medium' : 'border-transparent text-ink-2 hover:text-ink'}`}>{a.rotulo}</NavLink>)}</nav>}
        {secao.carregando ? <div className="text-sm text-muted p-6">Carregando dados…</div> : <Protecao chave={local.pathname}><Outlet key={String(pat.oculto)} /></Protecao>}
      </main>
      <BuscaGlobal aberta={busca} onFechar={() => setBusca(false)} telas={telas} />
      <ToastFin toast={fin.toast} />
      <ToastPat toast={pat.toast} />
    </div>
  )
}
