'use client'

import { useState } from 'react'
import { Plus, Trash2, User, Phone, Mail, Calendar, MessageSquare, Pencil, Check, X } from 'lucide-react'
import toast from 'react-hot-toast'
import {
  ContatoFechamentoContabil,
  normalizarWhatsappFechamento,
  formatarWhatsappFechamentoVisual
} from '@/utils/fechamentoContatos'

interface ContatosFechamentoInputProps {
  value: ContatoFechamentoContabil[]
  onChange: (novosContatos: ContatoFechamentoContabil[]) => void
  tituloLista?: string
  placeholderNome?: string
  corTema?: 'indigo' | 'emerald' | 'blue'
}

export default function ContatosFechamentoInput({
  value = [],
  onChange,
  tituloLista = 'Destinatários Configurados para Fechamentos',
  placeholderNome = 'Ex: João (Depto Fiscal)',
  corTema = 'indigo'
}: ContatosFechamentoInputProps) {
  const [nome, setNome] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const [email, setEmail] = useState('')
  const [diaEnvio, setDiaEnvio] = useState<string>('5')
  const [editandoId, setEditandoId] = useState<string | null>(null)

  const contatos = Array.isArray(value) ? value : []

  const limparFormulario = () => {
    setNome('')
    setWhatsapp('')
    setEmail('')
    setDiaEnvio('5')
    setEditandoId(null)
  }

  const handleAdicionarOuSalvar = () => {
    const nomeLimpo = nome.trim()
    const wppNormalizado = normalizarWhatsappFechamento(whatsapp)
    const emailLimpo = email.trim().toLowerCase()
    const diaNum = Math.min(Math.max(parseInt(diaEnvio, 10) || 5, 1), 31)

    if (!nomeLimpo) {
      toast.error('Informe o Nome do Responsável pelo recebimento.')
      return
    }

    if (!wppNormalizado && (!emailLimpo || !emailLimpo.includes('@'))) {
      toast.error('Informe pelo menos um WhatsApp válido (com DDD) ou um E-mail válido.')
      return
    }

    if (whatsapp.trim() && !wppNormalizado) {
      toast.error('Número de WhatsApp inválido. Informe DDD + número (ex: 37 99999-8888).')
      return
    }

    if (emailLimpo && !emailLimpo.includes('@')) {
      toast.error('Endereço de E-mail inválido.')
      return
    }

    if (editandoId) {
      const atualizados = contatos.map(c =>
        c.id === editandoId
          ? {
              ...c,
              nome: nomeLimpo,
              whatsapp: wppNormalizado,
              email: emailLimpo,
              dia_envio: diaNum
            }
          : c
      )
      onChange(atualizados)
      toast.success(`Contato "${nomeLimpo}" atualizado!`)
      limparFormulario()
      return
    }

    // Verifica duplicidade exata
    const jaExiste = contatos.some(
      c =>
        (wppNormalizado && c.whatsapp === wppNormalizado && c.dia_envio === diaNum) &&
        (!emailLimpo || c.email === emailLimpo)
    )
    if (jaExiste) {
      toast.error('Este contato já está cadastrado com este número e dia.')
      return
    }

    const novoContato: ContatoFechamentoContabil = {
      id: `cf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      nome: nomeLimpo,
      whatsapp: wppNormalizado,
      email: emailLimpo,
      dia_envio: diaNum
    }

    onChange([...contatos, novoContato])
    toast.success(`Destinatário "${nomeLimpo}" adicionado!`)
    limparFormulario()
  }

  const handleEditar = (c: ContatoFechamentoContabil) => {
    setEditandoId(c.id)
    setNome(c.nome)
    setWhatsapp(c.whatsapp)
    setEmail(c.email)
    setDiaEnvio(String(c.dia_envio || 5))
  }

  const handleRemover = (idRemover: string) => {
    const filtrados = contatos.filter(c => c.id !== idRemover)
    onChange(filtrados)
    if (editandoId === idRemover) {
      limparFormulario()
    }
  }

  const borderTheme =
    corTema === 'emerald'
      ? 'border-emerald-200 focus-within:border-emerald-400'
      : corTema === 'blue'
      ? 'border-blue-200 focus-within:border-blue-400'
      : 'border-indigo-200 focus-within:border-indigo-400'

  const btnTheme =
    corTema === 'emerald'
      ? 'bg-emerald-600 hover:bg-emerald-700'
      : corTema === 'blue'
      ? 'bg-blue-600 hover:bg-blue-700'
      : 'bg-indigo-600 hover:bg-indigo-700'

  return (
    <div className="space-y-4">
      {/* Formulário de Adição / Edição de Destinatário */}
      <div className={`p-4 bg-white rounded-2xl border ${borderTheme} shadow-2xs space-y-3`}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
            {editandoId ? <Pencil size={13} className="text-amber-600" /> : <Plus size={14} className="text-indigo-600" />}
            {editandoId ? 'Editando Destinatário Selecionado' : 'Adicionar Novo Destinatário de Fechamento'}
          </span>
          {editandoId && (
            <button
              type="button"
              onClick={limparFormulario}
              className="text-xs text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
            >
              <X size={13} /> Cancelar edição
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          {/* Nome do Responsável */}
          <div className="lg:col-span-4">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Nome do Responsável *
            </label>
            <div className="relative">
              <User size={15} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={nome}
                onChange={e => setNome(e.target.value)}
                placeholder={placeholderNome}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-slate-50/50 text-xs sm:text-sm font-medium text-slate-800"
              />
            </div>
          </div>

          {/* WhatsApp */}
          <div className="lg:col-span-3">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              WhatsApp (DDD + Número)
            </label>
            <div className="relative">
              <Phone size={15} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={whatsapp}
                onChange={e => setWhatsapp(e.target.value)}
                placeholder="Ex: (37) 99999-8888"
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-slate-50/50 text-xs sm:text-sm font-mono font-medium text-slate-800"
              />
            </div>
          </div>

          {/* E-mail */}
          <div className="lg:col-span-3">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              E-mail de Destino
            </label>
            <div className="relative">
              <Mail size={15} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value.toLowerCase())}
                onBlur={e => setEmail(e.target.value.trim().toLowerCase())}
                placeholder="fiscal@empresa.com.br"
                autoCapitalize="none"
                spellCheck={false}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-slate-50/50 text-xs sm:text-sm font-medium text-slate-800 lowercase"
              />
            </div>
          </div>

          {/* Dia de Envio */}
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Dia do Envio
            </label>
            <div className="relative">
              <Calendar size={14} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="number"
                min={1}
                max={31}
                value={diaEnvio}
                onChange={e => setDiaEnvio(e.target.value)}
                className="w-full pl-8 pr-2 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-slate-50/50 text-xs sm:text-sm font-bold text-slate-800"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={handleAdicionarOuSalvar}
            className={`px-4 py-2 ${btnTheme} text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center gap-1.5 cursor-pointer`}
          >
            {editandoId ? <Check size={15} /> : <Plus size={15} />}
            <span>{editandoId ? 'Salvar Alteração' : 'Adicionar Destinatário'}</span>
          </button>
        </div>
      </div>

      {/* Lista de Destinatários Adicionados */}
      {contatos.length > 0 ? (
        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
            <span>{tituloLista} ({contatos.length})</span>
            <span className="text-[10px] font-normal text-slate-400">Lembre-se de salvar o cadastro ao concluir</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {contatos.map(c => (
              <div
                key={c.id}
                className={`p-3 rounded-xl border bg-slate-50/80 flex items-start justify-between gap-3 transition ${
                  editandoId === c.id ? 'border-amber-400 ring-2 ring-amber-100 bg-amber-50/40' : 'border-slate-200 hover:border-indigo-300'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 truncate">
                      <User size={13} className="text-indigo-600 shrink-0" />
                      {c.nome}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
                      <Calendar size={10} />
                      Todo dia {c.dia_envio} às 09:00
                    </span>
                  </div>

                  <div className="flex flex-col gap-0.5 text-[11px] text-slate-600">
                    {c.whatsapp && (
                      <span className="inline-flex items-center gap-1.5 font-mono">
                        <MessageSquare size={12} className="text-emerald-600 shrink-0" />
                        {formatarWhatsappFechamentoVisual(c.whatsapp)}
                      </span>
                    )}
                    {c.email && (
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <Mail size={12} className="text-blue-600 shrink-0" />
                        {c.email}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleEditar(c)}
                    className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition cursor-pointer"
                    title="Editar destinatário"
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemover(c.id)}
                    className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                    title="Remover destinatário"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="p-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/50 text-center text-xs text-slate-500">
          Nenhum destinatário específico adicionado nesta lista ainda.
        </div>
      )}
    </div>
  )
}
