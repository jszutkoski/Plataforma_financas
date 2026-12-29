import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { copias, type EstadoCopias } from '@app/lib/ponte'
import { Card, Confirm } from '@fin/components/ui'

const dia = (n: string) => `${n.slice(8, 10)}/${n.slice(5, 7)}/${n.slice(0, 4)}`
const tamanho = (b: number) => `${(b / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`

/** Cópia automática dos dois bancos; aparece na tela de dados das duas áreas. */
export function Copias() {
  const [e, setE] = useState<EstadoCopias | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [restaurar, setRestaurar] = useState<string | null>(null)
  const fazer = async (fn: () => Promise<EstadoCopias | null>) => {
    setOcupado(true); setErro(null)
    try { const r = await fn(); if (r) setE(r) } catch (x) { setErro((x as Error).message); await copias.estado().then(setE).catch(() => undefined) }
    setOcupado(false)
  }
  useEffect(() => { void fazer(copias.estado) }, [])
  if (!e) return erro ? <Card title="Cópia automática"><p className="text-sm text-bad">{erro}</p></Card> : null
  const problema = erro ?? e.erro
  return (
    <Card title="Cópia automática" subtitle="Finanças e Patrimônio juntos, uma vez por semana, ao abrir o app.">
      <div className="space-y-3 text-sm">
        <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={e.ativo} disabled={ocupado} onChange={(ev) => { const ativo = ev.target.checked; void fazer(() => copias.configurar({ ativo })) }} /> Copiar toda semana</label>
        <p className="text-ink-2 break-words">{e.copias.length ? <>Última cópia: <strong>{dia(e.copias[0].nome)}</strong>, em </> : 'Nenhuma cópia ainda em '}<code className="text-xs">{e.pasta}</code></p>
        {problema && <p className="text-bad">Não foi possível copiar: {problema}</p>}
        {!e.escolhida && <p className="text-ink-2">Esta pasta fica no mesmo disco dos dados. Uma pasta sincronizada, como a do Dropbox, protege também contra a perda do computador.</p>}
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost" disabled={ocupado} onClick={() => fazer(copias.copiar)}>Copiar agora</button>
          <button className="btn-ghost" disabled={ocupado} onClick={() => fazer(copias.escolherPasta)}>Mudar pasta</button>
          {e.copias.length > 0 && <button className="btn-ghost" onClick={() => copias.abrir()}>Abrir pasta</button>}
        </div>
        {e.copias.length > 0 && (
          <details><summary className="cursor-pointer text-ink-2">Voltar a uma cópia ({e.copias.length})</summary>
            <ul className="mt-2">{e.copias.map((c) => <li key={c.nome} className="linha !py-1.5"><span className="flex-1">{dia(c.nome)}</span><span className="text-muted">{tamanho(c.bytes)}</span><button className="btn-link" disabled={ocupado} onClick={() => setRestaurar(c.nome)}>Restaurar</button></li>)}</ul>
          </details>
        )}
      </div>
      <Confirm aberto={!!restaurar} titulo="Voltar a esta cópia" perigoso confirmar="Restaurar e reiniciar" onCancelar={() => setRestaurar(null)}
        onConfirmar={() => { const n = restaurar!; setRestaurar(null); void fazer(async () => { await copias.restaurar(n); return null }) }}
        mensagem={<>Finanças e Patrimônio voltam ao que eram em {restaurar && dia(restaurar)}. O que foi registrado depois sai do app, mas fica guardado antes numa cópia à parte. O app reinicia sozinho.</>} />
    </Card>
  )
}

/** Aviso discreto no menu, só quando a cópia falhou ou está atrasada. */
export function AvisoCopias() {
  const [atrasada, setAtrasada] = useState(false)
  useEffect(() => {
    const ver = () => { copias.estado().then((e) => setAtrasada(e.atrasada)).catch(() => undefined) }
    // a cópia da partida roda alguns segundos depois de a janela abrir
    const t = setTimeout(ver, 15_000), i = setInterval(ver, 600_000)
    return () => { clearTimeout(t); clearInterval(i) }
  }, [])
  return atrasada ? <Link to="/financas/dados" className="block text-bad underline underline-offset-2">Cópia de segurança atrasada</Link> : null
}
