import { Component, type ReactNode } from 'react'

/** Uma tela que quebra mostra o erro e um caminho de volta, em vez de deixar a janela em branco. */
export class Protecao extends Component<{ chave: string; children: ReactNode }, { erro: Error | null }> {
  state = { erro: null as Error | null }
  static getDerivedStateFromError(erro: Error) { return { erro } }
  componentDidUpdate(antes: { chave: string }) { if (antes.chave !== this.props.chave && this.state.erro) this.setState({ erro: null }) }
  render() {
    if (!this.state.erro) return this.props.children
    return (
      <div className="card p-6 max-w-xl space-y-3" role="alert">
        <h1 className="text-lg font-semibold">Esta tela encontrou um erro</h1>
        <p className="text-sm text-ink-2">Seus dados não foram alterados. As outras telas continuam funcionando.</p>
        <pre className="text-xs text-muted whitespace-pre-wrap">{this.state.erro.message}</pre>
        <button className="btn-primary" onClick={() => this.setState({ erro: null })}>Tentar de novo</button>
      </div>
    )
  }
}
