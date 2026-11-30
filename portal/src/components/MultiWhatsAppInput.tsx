'use client'

import { useState } from 'react'
import { Plus, X, MessageSquare, Phone, User, Users } from 'lucide-react'
import toast from 'react-hot-toast'

export interface ContatoItem {
  nome?: string
  numero: string
}

interface MultiWhatsAppInputProps {
  value: string
  onChange: (newValue: string) => void
  placeholder?: string
}

/**
 * Normaliza e formata um número para o padrão brasileiro com DDI 55.
 */
function normalizarNumero(num: string): string | null {
  let limpo = num.replace(/\D/g, '').trim()
  if (!limpo || limpo.length < 10) return null

  // Se tiver 10 ou 11 dígitos, adiciona o DDI 55 do Brasil
  if ((limpo.length === 10 || limpo.length === 11) && !limpo.startsWith('55')) {
    limpo = '55' + limpo
  }

  return limpo.length >= 12 ? limpo : null
}

function formatarExibicao(num: string): string {
  const limpo = num.replace(/\D/g, '')
  if (limpo.startsWith('55') && limpo.length >= 12) {
    const ddi = limpo.substring(0, 2)
    const ddd = limpo.substring(2, 4)
    const resto = limpo.substring(4)
    if (resto.length === 9) {
      return `+${ddi} (${ddd}) ${resto.substring(0, 5)}-${resto.substring(5)}`
    }
    return `+${ddi} (${ddd}) ${resto.substring(0, 4)}-${resto.substring(4)}`
  }
  return num
}

/**
 * Converte a string gravada (ex: "João: 553798419579, 553799998888, Maria: 553791112222") em array de objetos.
 */
export function parseContatosString(value?: string | null): ContatoItem[] {
  if (!value) return []

  const partes = value.split(/[,;\n]+/).map(p => p.trim()).filter(Boolean)
  const contatos: ContatoItem[] = []
  const numerosVistos = new Set<string>()

  for (const parte of partes) {
    let nome: string | undefined
    let rawNumero = parte

    if (parte.includes(':')) {
      const idx = parte.indexOf(':')
      const possivelNome = parte.substring(0, idx).trim()
      const possivelNumero = parte.substring(idx + 1).trim()
      if (possivelNome && possivelNumero) {
        nome = possivelNome
        rawNumero = possivelNumero
      }
    } else if (parte.includes('(') && parte.includes(')')) {
      // Formato: 553798419579 (João) ou João (553798419579)
      const matchParen = parte.match(/\((.*?)\)/)
      if (matchParen) {
        const conteudoParen = matchParen[1].trim()
        const resto = parte.replace(/\(.*?\)/, '').trim()
        if (conteudoParen.replace(/\D/g, '').length >= 10) {
          rawNumero = conteudoParen
          nome = resto || undefined
        } else {
          rawNumero = resto
          nome = conteudoParen || undefined
        }
      }
    } else if (parte.includes(' - ')) {
      const pedacos = parte.split(' - ')
      if (pedacos.length === 2) {
        if (pedacos[0].replace(/\D/g, '').length >= 10) {
          rawNumero = pedacos[0]
          nome = pedacos[1].trim()
        } else {
          nome = pedacos[0].trim()
          rawNumero = pedacos[1]
        }
      }
    }

    const numNormalizado = normalizarNumero(rawNumero)
    if (numNormalizado && !numerosVistos.has(numNormalizado)) {
      numerosVistos.add(numNormalizado)
      contatos.push({
        nome: nome ? nome.trim() : undefined,
        numero: numNormalizado
      })
    }
  }

  return contatos
}

/**
 * Converte o array de contatos de volta para string serializada.
 */
function serializeContatos(contatos: ContatoItem[]): string {
  return contatos
    .map(c => (c.nome ? `${c.nome}: ${c.numero}` : c.numero))
    .join(', ')
}

export default function MultiWhatsAppInput({
  value,
  onChange,
  placeholder = 'Ex: (37) 9841-9579'
}: MultiWhatsAppInputProps) {
  const [inputNome, setInputNome] = useState('')
  const [inputNumero, setInputNumero] = useState('')

  const contatos = parseContatosString(value)

  const adicionarContato = () => {
    const rawNumero = inputNumero.trim()
    const rawNome = inputNome.trim()

    if (!rawNumero) {
      toast.error('Informe o número de WhatsApp com DDD.')
      return
    }

    // Se o usuário colou múltiplos números separados por vírgula no campo de número
    if (rawNumero.includes(',') || rawNumero.includes(';') || rawNumero.includes('\n')) {
      const candidatos = rawNumero.split(/[,;\n]+/).map(c => c.trim()).filter(Boolean)
      const novos: ContatoItem[] = []
      const numerosAtuais = new Set(contatos.map(c => c.numero))

      for (const cand of candidatos) {
        const norm = normalizarNumero(cand)
        if (norm && !numerosAtuais.has(norm)) {
          numerosAtuais.add(norm)
          novos.push({
            nome: rawNome || undefined,
            numero: norm
          })
        }
      }

      if (novos.length > 0) {
        const listaFinal = [...contatos, ...novos]
        onChange(serializeContatos(listaFinal))
        setInputNumero('')
        setInputNome('')
        toast.success(`${novos.length} WhatsApp(s) adicionado(s)!`)
      } else {
        toast.error('Nenhum número novo válido encontrado.')
      }
      return
    }

    const normalizado = normalizarNumero(rawNumero)
    if (!normalizado) {
      toast.error('Número inválido. Digite DDD + número (ex: 37 99999-8888).')
      return
    }

    // Evita duplicidade de número
    if (contatos.some(c => c.numero === normalizado)) {
      toast.error('Este número já está na lista de destinatários!')
      return
    }

    const listaFinal = [
      ...contatos,
      {
        nome: rawNome || undefined,
        numero: normalizado
      }
    ]

    onChange(serializeContatos(listaFinal))
    setInputNumero('')
    setInputNome('')
    toast.success(rawNome ? `Contato "${rawNome}" adicionado!` : 'WhatsApp adicionado!')
  }

  const removerContato = (indexParaRemover: number) => {
    const listaFinal = contatos.filter((_, idx) => idx !== indexParaRemover)
    onChange(serializeContatos(listaFinal))
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      adicionarContato()
    }
  }

  return (
    <div className="space-y-3">
      {/* Inputs de Adição: Nome + Número + Botão */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 bg-white/70 p-2.5 rounded-xl border border-teal-200 shadow-2xs">
        <div className="sm:col-span-5 relative">
          <User size={15} className="absolute left-3.5 top-3 text-slate-400" />
          <input
            type="text"
            value={inputNome}
            onChange={e => setInputNome(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Nome / Cargo (Ex: João, Financeiro)"
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white font-medium text-slate-800 text-xs sm:text-sm"
          />
        </div>

        <div className="sm:col-span-5 relative">
          <Phone size={15} className="absolute left-3.5 top-3 text-slate-400" />
          <input
            type="text"
            value={inputNumero}
            onChange={e => setInputNumero(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white font-medium text-slate-800 text-xs sm:text-sm"
          />
        </div>

        <div className="sm:col-span-2 flex">
          <button
            type="button"
            onClick={adicionarContato}
            className="w-full py-2 px-3 bg-teal-600 hover:bg-teal-700 text-white rounded-lg font-bold transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer text-xs sm:text-sm shrink-0"
            title="Adicionar destinatário de cobrança"
          >
            <Plus size={16} />
            <span>Adicionar</span>
          </button>
        </div>
      </div>

      {/* Lista de Contatos / Badges Cadastrados */}
      {contatos.length > 0 ? (
        <div className="flex flex-wrap gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
          {contatos.map((contato, idx) => (
            <div
              key={idx}
              className="inline-flex items-center gap-2 px-3 py-1.5 bg-white text-slate-800 border border-teal-200 rounded-lg text-xs font-semibold shadow-2xs hover:border-teal-400 transition"
            >
              {contato.nome ? (
                <div className="flex items-center gap-1.5 border-r border-slate-200 pr-2">
                  <User size={13} className="text-teal-600 shrink-0" />
                  <span className="font-bold text-teal-900 truncate max-w-[140px]">{contato.nome}</span>
                </div>
              ) : null}

              <div className="flex items-center gap-1">
                <MessageSquare size={13} className="text-emerald-600 shrink-0" />
                <span className="font-mono text-slate-700">{formatarExibicao(contato.numero)}</span>
              </div>

              <button
                type="button"
                onClick={() => removerContato(idx)}
                className="text-slate-400 hover:text-rose-600 p-0.5 rounded hover:bg-rose-50 transition cursor-pointer ml-0.5"
                title={`Remover ${contato.nome || 'este WhatsApp'}`}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-slate-400">
          Nenhum destinatário de faturamento cadastrado ainda. Se vazio, o sistema usará o WhatsApp principal do cadastro.
        </p>
      )}
    </div>
  )
}
