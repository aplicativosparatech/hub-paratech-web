'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/utils/supabase/client'
import toast from 'react-hot-toast'

export default function GatewaysPage() {
  const supabase = createClient()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [gateways, setGateways] = useState<any[]>([])

  // Store forms in state
  const [inf, setInf] = useState({
    is_ativo: false,
    client_id: '',
    client_secret: '',
    wallet_id: '',
    api_key: '',
    handle: '',
    titular_pix: '',
    cidade_pix: '',
  })
  const [mp, setMp] = useState({ is_ativo: false, api_key: '' })
  const [testandoInf, setTestandoInf] = useState(false)
  const [testeInfRes, setTesteInfRes] = useState<{ ok: boolean; msg: string; url?: string } | null>(null)

  useEffect(() => {
    async function fetchGateways() {
      const [{ data }, { data: intInf }] = await Promise.all([
        supabase.from('gateways').select('*'),
        supabase.from('integracoes').select('credenciais').eq('provedor', 'infinitepay').maybeSingle(),
      ])
      if (data) {
        setGateways(data)
        const infinite = data.find(g => g.provedor === 'infinitepay')
        const mercado = data.find(g => g.provedor === 'mercadopago')
        if (infinite) {
          setInf({
            ...infinite,
            handle: intInf?.credenciais?.handle || intInf?.credenciais?.infinite_tag || '',
            wallet_id: intInf?.credenciais?.chave_pix || infinite.wallet_id || '',
            titular_pix: intInf?.credenciais?.titular_pix || '',
            cidade_pix: intInf?.credenciais?.cidade_pix || '',
          })
        }
        if (mercado) setMp(mercado)
      }
      setLoading(false)
    }
    fetchGateways()
  }, [])

  const handleSave = async (provedor: string, payload: any) => {
    setSaving(true)
    const { handle, titular_pix, cidade_pix, ...dbPayload } = payload
    const { error } = await supabase.from('gateways').update(dbPayload).eq('provedor', provedor)
    if (error) {
      toast.error('Erro ao salvar: ' + error.message)
    } else {
      // Sincroniza na tabela integracoes
      const credenciaisPayload =
        provedor === 'infinitepay'
          ? {
              api_key: payload.api_key || payload.client_secret || '',
              secret_key: payload.api_key || payload.client_secret || '',
              handle: handle || '',
              infinite_tag: handle || '',
              wallet_id: payload.wallet_id || '',
              chave_pix: payload.wallet_id || '',
              titular_pix: titular_pix || '',
              cidade_pix: cidade_pix || '',
            }
          : {
              api_key: payload.api_key || payload.client_secret || '',
              access_token: payload.api_key || '',
              wallet_id: payload.wallet_id || '',
            }

      await supabase.from('integracoes').upsert({
        provedor,
        tipo: 'gateway',
        is_ativo: payload.is_ativo,
        credenciais: credenciaisPayload,
      }, { onConflict: 'provedor' })

      toast.success(`Configuração da ${provedor} salva com sucesso!`)
    }
    setSaving(false)
  }

  const handleTestarInfinitePay = async () => {
    setTestandoInf(true)
    setTesteInfRes(null)
    try {
      const res = await fetch('/api/gateways/testar-infinitepay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          handle: inf.handle,
          api_key: inf.api_key || inf.client_secret,
          chave_pix: inf.wallet_id,
          valor: 1.0
        }),
      })
      const data = await res.json()
      if (data.success) {
        setTesteInfRes({ ok: true, msg: data.message, url: data.payment_url })
        toast.success('Link de teste gerado na InfinitePay!')
      } else {
        setTesteInfRes({ ok: false, msg: data.error })
        toast.error(data.error || 'Erro ao testar InfinitePay')
      }
    } catch (e: any) {
      setTesteInfRes({ ok: false, msg: e?.message || 'Erro de rede' })
    } finally {
      setTestandoInf(false)
    }
  }

  if (loading) return <div className="p-8">Carregando...</div>

  return (
    <div className="w-full space-y-6 animate-in fade-in duration-300">
      <header className="mb-4">
        <h1 className="text-3xl font-bold text-slate-900">Gateways de Pagamento</h1>
        <p className="text-slate-500 mt-1">Configure as integrações para geração de Pix Automático.</p>
      </header>

      <div className="space-y-6">
        {/* InfinitePay */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
          <div className="flex items-center justify-between border-b pb-4 mb-4">
            <h2 className="text-xl font-bold text-slate-800">InfinitePay</h2>
            <label className="flex items-center gap-2 cursor-pointer">
              <span className="text-sm text-slate-500">Ativar Gateway</span>
              <input type="checkbox" className="w-5 h-5 rounded text-blue-600"
                checked={inf.is_ativo} onChange={e => setInf({...inf, is_ativo: e.target.checked})} />
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2 bg-blue-50 border border-blue-200 rounded-lg p-3 text-xs text-blue-800">
              <span className="font-semibold">💡 Checkout InfinitePay (<code className="bg-white/80 px-1 rounded">api.checkout.infinitepay.io</code>):</span> Informe sua <strong>API Key (<code className="bg-white/80 px-1 rounded">inchk_...</code>)</strong> e/ou <strong>InfiniteTag / Handle</strong> para gerar links oficiais de pagamento (Pix + Cartão) e opcionalmente sua Chave Pix BACEN para gerar QR Code direto.
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-slate-700 mb-1">API Key / Token de API (<code className="text-xs font-mono">X-Api-Key</code> — Recomendado)</label>
              <input type="password" className="w-full px-4 py-2 rounded-lg border border-slate-200 font-mono text-sm"
                placeholder="inchk_... ou seu Token de API da InfinitePay"
                value={inf.api_key || inf.client_secret || ''}
                onChange={e => setInf({ ...inf, api_key: e.target.value, client_secret: e.target.value })} />
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-slate-700 mb-1">InfiniteTag / Handle da Conta (Opcional se API Key preenchida)</label>
              <input type="text" className="w-full px-4 py-2 rounded-lg border border-slate-200 font-mono text-sm"
                placeholder="Ex: $regisparatech ou regisparatech"
                value={inf.handle || ''}
                onChange={e => setInf({ ...inf, handle: e.target.value })} />
              <p className="text-xs text-slate-500 mt-1">Não use UUID de carteira neste campo; use a InfiniteTag da sua conta InfinitePay.</p>
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-slate-700 mb-1">Chave Pix BACEN (Opcional — CNPJ, E-mail, Telefone ou EVP)</label>
              <input type="text" className="w-full px-4 py-2 rounded-lg border border-slate-200 font-mono text-sm"
                placeholder="Ex: CNPJ, e-mail, +5537999999999 ou chave aleatória EVP"
                value={inf.wallet_id || ''} onChange={e => setInf({ ...inf, wallet_id: e.target.value })} />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Titular da Conta Pix (até 25 chars)</label>
              <input type="text" maxLength={25} className="w-full px-4 py-2 rounded-lg border border-slate-200 text-sm"
                placeholder="Ex: PARATECH SOLUCOES"
                value={inf.titular_pix || ''} onChange={e => setInf({ ...inf, titular_pix: e.target.value })} />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Cidade do Titular (até 15 chars)</label>
              <input type="text" maxLength={15} className="w-full px-4 py-2 rounded-lg border border-slate-200 text-sm"
                placeholder="Ex: FOZ DO IGUACU"
                value={inf.cidade_pix || ''} onChange={e => setInf({ ...inf, cidade_pix: e.target.value })} />
            </div>
            {testeInfRes && (
              <div className={`md:col-span-2 rounded-lg p-3 text-xs border ${testeInfRes.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-800'}`}>
                <p className="font-semibold">{testeInfRes.msg}</p>
                {testeInfRes.url && (
                  <a href={testeInfRes.url} target="_blank" rel="noopener noreferrer" className="underline font-bold mt-1 inline-block">
                    Abrir Link de Teste Gerado
                  </a>
                )}
              </div>
            )}
          </div>
          <div className="mt-6 flex flex-wrap gap-3 justify-end">
            <button type="button" onClick={handleTestarInfinitePay} disabled={testandoInf} className="bg-emerald-600 text-white px-5 py-2 rounded-lg font-medium hover:bg-emerald-700 disabled:opacity-50">
              {testandoInf ? 'Testando...' : 'Testar Link InfinitePay'}
            </button>
            <button onClick={() => handleSave('infinitepay', inf)} disabled={saving} className="bg-blue-600 text-white px-6 py-2 rounded-lg font-medium hover:bg-blue-700 disabled:opacity-50">
              Salvar InfinitePay
            </button>
          </div>
        </div>

        {/* Mercado Pago */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
          <div className="flex items-center justify-between border-b pb-4 mb-4">
            <h2 className="text-xl font-bold text-slate-800">Mercado Pago</h2>
            <label className="flex items-center gap-2 cursor-pointer">
              <span className="text-sm text-slate-500">Ativar Gateway</span>
              <input type="checkbox" className="w-5 h-5 rounded text-blue-600"
                checked={mp.is_ativo} onChange={e => setMp({...mp, is_ativo: e.target.checked})} />
            </label>
          </div>
          <div className="grid grid-cols-1 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Access Token</label>
              <input type="password" className="w-full px-4 py-2 rounded-lg border border-slate-200"
                value={mp.api_key || ''} onChange={e => setMp({...mp, api_key: e.target.value})} />
            </div>
          </div>
          <div className="mt-6 flex justify-end">
            <button onClick={() => handleSave('mercadopago', mp)} disabled={saving} className="bg-blue-600 text-white px-6 py-2 rounded-lg font-medium hover:bg-blue-700 disabled:opacity-50">
              Salvar Mercado Pago
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
