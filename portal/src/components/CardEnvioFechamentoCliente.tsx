'use client'

import { Building2, Users, CheckCircle2, AlertTriangle, Calendar, Mail, MessageSquare, Sparkles } from 'lucide-react'
import ContatosFechamentoInput from '@/components/ContatosFechamentoInput'
import {
  ContatoFechamentoContabil,
  resolverContatosContabilidade,
  formatarWhatsappFechamentoVisual
} from '@/utils/fechamentoContatos'

interface CardEnvioFechamentoClienteProps {
  usarContabilidade: boolean
  onChangeUsarContabilidade: (val: boolean) => void
  usarProprios: boolean
  onChangeUsarProprios: (val: boolean) => void
  contatosProprios: ContatoFechamentoContabil[]
  onChangeContatosProprios: (contatos: ContatoFechamentoContabil[]) => void
  contabilidadeSelecionada?: any
  semConexaoFiscal?: boolean
}

export default function CardEnvioFechamentoCliente({
  usarContabilidade,
  onChangeUsarContabilidade,
  usarProprios,
  onChangeUsarProprios,
  contatosProprios,
  onChangeContatosProprios,
  contabilidadeSelecionada,
  semConexaoFiscal = false
}: CardEnvioFechamentoClienteProps) {
  const contatosContab = contabilidadeSelecionada
    ? resolverContatosContabilidade(contabilidadeSelecionada)
    : []

  const contabNome = contabilidadeSelecionada
    ? (contabilidadeSelecionada.nome_fantasia || contabilidadeSelecionada.razao_social)
    : null

  return (
    <div className="space-y-5">
      {semConexaoFiscal && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs">
          <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
          <div>
            <strong className="block text-amber-950">Cliente marcado como &quot;Sem Conexão Fiscal&quot;</strong>
            <span>
              Enquanto esta opção estiver ativa no cadastro da empresa, todos os envios de fechamentos contábeis (WhatsApp e E-mail) para os contatos abaixo e os avisos de emissão de notas fiscais ficarão bloqueados.
            </span>
          </div>
        </div>
      )}
      {/* Status Geral de Seleção */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
        <span className="text-xs text-slate-600 font-medium">
          Selecione abaixo quem deverá receber o pacote e resumo do <strong>Fechamento Fiscal Contábil</strong> desta empresa (você pode ativar apenas uma opção ou <strong>ambas simultaneamente</strong>).
        </span>
        {usarContabilidade && usarProprios ? (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
            <Sparkles size={13} />
            Envio Simultâneo (Contabilidade + Próprios)
          </span>
        ) : !usarContabilidade && !usarProprios ? (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold">
            <AlertTriangle size={13} />
            Nenhum destinatário marcado
          </span>
        ) : null}
      </div>

      {/* OPÇÃO 1: ENVIAR PARA OS CONTATOS DA CONTABILIDADE */}
      <div
        className={`p-4 rounded-2xl border-2 transition ${
          usarContabilidade
            ? 'bg-indigo-50/40 border-indigo-300 shadow-2xs'
            : 'bg-white border-slate-200'
        }`}
      >
        <div className="flex items-start justify-between gap-4">
          <label className="flex items-start gap-3 cursor-pointer select-none flex-1">
            <input
              type="checkbox"
              checked={usarContabilidade}
              onChange={e => onChangeUsarContabilidade(e.target.checked)}
              className="mt-1 rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
            />
            <div>
              <div className="flex items-center gap-2">
                <Building2 size={16} className="text-indigo-600" />
                <span className="text-sm font-bold text-slate-900">
                  Enviar para os contatos cadastrados na Contabilidade vinculada
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Utiliza automaticamente os responsáveis, WhatsApps, e-mails e dias de envio configurados no cadastro do escritório contábil.
              </p>
            </div>
          </label>
        </div>

        {usarContabilidade && (
          <div className="mt-3 pt-3 border-t border-indigo-200/60">
            {!contabilidadeSelecionada ? (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                <AlertTriangle size={15} className="shrink-0" />
                <span>
                  Nenhuma contabilidade vinculada a este cliente ainda. Selecione uma contabilidade na seção <strong>Dados da Empresa</strong> acima.
                </span>
              </div>
            ) : contatosContab.length === 0 ? (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                <AlertTriangle size={15} className="shrink-0" />
                <span>
                  A contabilidade <strong>{contabNome}</strong> ainda não possui destinatários de fechamento contábil cadastrados. Cadastre na tela de edição da contabilidade para habilitar os envios automáticos.
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1.5">
                  <CheckCircle2 size={13} className="text-emerald-600" />
                  Destinatários herdados de {contabNome} ({contatosContab.length}):
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {contatosContab.map((c, idx) => (
                    <div
                      key={idx}
                      className="p-2.5 rounded-xl bg-white border border-indigo-100 flex flex-col gap-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-800 truncate">{c.nome}</span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold shrink-0">
                          <Calendar size={10} />
                          Todo dia {c.dia_envio} às 09:00
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                        {c.whatsapp && (
                          <span className="inline-flex items-center gap-1 font-mono">
                            <MessageSquare size={11} className="text-emerald-600" />
                            {formatarWhatsappFechamentoVisual(c.whatsapp)}
                          </span>
                        )}
                        {c.email && (
                          <span className="inline-flex items-center gap-1 truncate">
                            <Mail size={11} className="text-blue-600" />
                            {c.email}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* OPÇÃO 2: CADASTRAR CONTATOS PRÓPRIOS / DIFERENTES NESTE CLIENTE */}
      <div
        className={`p-4 rounded-2xl border-2 transition ${
          usarProprios
            ? 'bg-emerald-50/40 border-emerald-300 shadow-2xs'
            : 'bg-white border-slate-200'
        }`}
      >
        <div className="flex items-start justify-between gap-4">
          <label className="flex items-start gap-3 cursor-pointer select-none flex-1">
            <input
              type="checkbox"
              checked={usarProprios}
              onChange={e => onChangeUsarProprios(e.target.checked)}
              className="mt-1 rounded text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer"
            />
            <div>
              <div className="flex items-center gap-2">
                <Users size={16} className="text-emerald-600" />
                <span className="text-sm font-bold text-slate-900">
                  Enviar para contatos próprios / diferentes cadastrados neste Cliente
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Permite definir destinatários exclusivos (Nome, WhatsApp, E-mail e Dia de Envio) além ou no lugar dos contatos da contabilidade.
              </p>
            </div>
          </label>
        </div>

        {usarProprios && (
          <div className="mt-4 pt-4 border-t border-emerald-200/60">
            <ContatosFechamentoInput
              value={contatosProprios}
              onChange={onChangeContatosProprios}
              tituloLista="Destinatários Exclusivos deste Cliente"
              placeholderNome="Ex: Sócia Ana / Financeiro"
              corTema="emerald"
            />
          </div>
        )}
      </div>
    </div>
  )
}
