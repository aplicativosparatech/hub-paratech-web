'use client'

import React, { useState, useEffect, useRef } from 'react'
import { 
  X, Package, Download, CheckCircle2, AlertTriangle, FileText, 
  FileSpreadsheet, FileCode, CheckSquare, Square, FolderArchive, 
  FolderSync, ArrowUpDown, Bookmark, Sparkles, Clock, Loader2,
  Calendar, Layers, ShieldCheck, ShieldAlert, FileX, Send, Mail, Phone, ChevronUp, ChevronDown,
  Building2, Users, ExternalLink, MessageCircle
} from 'lucide-react'
import Link from 'next/link'
import { createClient } from '@/utils/supabase/client'
import { formatarWhatsappFechamentoVisual } from '@/utils/fechamentoContatos'
import { gerarNomeZipFechamento } from '@/utils/fechamentoNome'
import { 
  FechamentoPreferencias, 
  PREFERENCIAS_FECHAMENTO_PADRAO,
  montarPacoteFechamentoZip,
  gerarRelatorioNfeCompras,
  gerarRelatorioNfseEntrada,
  gerarRelatorioNfeSaidas,
  gerarRelatorioNfseSaidas,
  gerarRelatorioNfceSaidas,
  gerarRelatorioConsolidadoSaidas,
  gerarRelatorioQuebrasSequencia,
  gerarRelatorioNotasInutilizadas,
  gerarRelatorioMonofasicos,
  extractItensFromXml,
  ItemProdutoFechamento,
  ArquivoGerado,
  QuebraSequenciaItem,
  InutilizacaoItem
} from '@/utils/fechamentoFiscalGenerator'

interface FechamentoFiscalModalProps {
  isOpen: boolean
  onClose: () => void
  clienteId: string
  clienteNome?: string
  mesCompetencia: string // YYYY-MM
  anoMesFormatado?: string
}

const STORAGE_KEY = 'hub_paratech_fechamento_prefs'

export default function FechamentoFiscalModal({
  isOpen,
  onClose,
  clienteId,
  clienteNome,
  mesCompetencia,
  anoMesFormatado
}: FechamentoFiscalModalProps) {
  const supabase = createClient()
  const [prefs, setPrefs] = useState<FechamentoPreferencias>(PREFERENCIAS_FECHAMENTO_PADRAO)
  const [salvoSucesso, setSalvoSucesso] = useState(false)
  const [mensagemSucesso, setMensagemSucesso] = useState('Padrão Salvo com Sucesso!')

  // Estados de Envio WhatsApp (Função 1 e 2)
  const [enviandoWhatsapp, setEnviandoWhatsapp] = useState(false)
  const [whatsappStatus, setWhatsappStatus] = useState<{ tipo: 'sucesso' | 'erro' | 'info'; texto: string } | null>(null)
  const [dadosResumoEnvio, setDadosResumoEnvio] = useState<any>(null)
  const [dadosEmpresaEnvio, setDadosEmpresaEnvio] = useState<any>(null)

  // Estados de Envio E-mail via Resend
  const [enviandoEmail, setEnviandoEmail] = useState(false)
  const [emailStatus, setEmailStatus] = useState<{ tipo: 'sucesso' | 'erro' | 'info'; texto: string } | null>(null)

  // Destinatários herdados da Contabilidade vinculada e/ou contatos próprios do Cliente
  const [destinatariosCadastrados, setDestinatariosCadastrados] = useState<{
    usar_contabilidade: boolean
    usar_proprios: boolean
    contabilidade_nome?: string | null
    contatos_contabilidade?: Array<{ nome: string; whatsapp: string; email: string; dia_envio: number }>
    contatos_proprios?: Array<{ nome: string; whatsapp: string; email: string; dia_envio: number }>
    whatsapps: Array<{ nome: string; whatsapp: string; dia_envio: number; origem: string }>
    emails: Array<{ nome: string; email: string; dia_envio: number; origem: string }>
    sem_conexao_fiscal?: boolean
  } | null>(null)
  const [usarContabilidadeDash, setUsarContabilidadeDash] = useState<boolean>(true)
  const [usarPropriosDash, setUsarPropriosDash] = useState<boolean>(false)

  // Estados de Processamento e Progresso Real
  const [processando, setProcessando] = useState(false)
  const [modoGeracao, setModoGeracao] = useState<'zip' | 'whatsapp' | null>(null)
  const [progressoPct, setProgressoPct] = useState(0)
  const [etapaTexto, setEtapaTexto] = useState('')
  const [tempoDecorrido, setTempoDecorrido] = useState(0)
  const [concluido, setConcluido] = useState(false)
  const [erroModal, setErroModal] = useState<string | null>(null)
  const [resumoZip, setResumoZip] = useState<{
    tamanhoMb: string
    totalXmls: number
    totalRelatorios: number
    pastasCriadas: string[]
  } | null>(null)

  // Diagnóstico Inteligente e Contagem Real da Competência
  const [carregandoDiagnostico, setCarregandoDiagnostico] = useState(false)
  const [diagnostico, setDiagnostico] = useState<{
    nfce_saidas: number
    nfe_saidas: number
    nfe_entradas: number
    nfse_entradas: number
    nfse_saidas: number
    tem_monofasicos: boolean
    quebras_total?: number
    quebras_nfce?: number
    quebras_nfe?: number
    inutilizadas_total?: number
    inutilizadas_nfce?: number
    inutilizadas_nfe?: number
  } | null>(null)

  const timerRef = useRef<NodeJS.Timeout | null>(null)
  const lastZipBlobRef = useRef<Blob | null>(null)
  const lastZipNameRef = useRef<string>('')
  const statusBannerRef = useRef<HTMLDivElement | null>(null)
  const storageKeyCliente = clienteId ? `${STORAGE_KEY}_${clienteId}` : STORAGE_KEY

  // Carrega preferências e executa diagnóstico inteligente da competência
  useEffect(() => {
    let isMounted = true

    async function carregarEavaliarCompetencia() {
      // Começa do padrão limpo ao trocar de empresa para não vazar dados de outro cliente
      let prefsBase: FechamentoPreferencias = { ...PREFERENCIAS_FECHAMENTO_PADRAO }
      let temConfigSalva = false

      // 1. Tenta carregar do localStorage específico deste cliente para resposta instantânea
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem(storageKeyCliente) || localStorage.getItem(STORAGE_KEY)
        if (saved) {
          try {
            const parsed = JSON.parse(saved)
            prefsBase = { ...prefsBase, ...parsed }
            if (isMounted) setPrefs(prefsBase)
          } catch (e) {
            console.warn('Erro ao restaurar preferências locais:', e)
          }
        } else if (isMounted) {
          setPrefs(prefsBase)
        }
      }

      // 2. Se tiver clienteId, consulta as configurações oficiais salvas no banco (Prioridade Máxima)
      if (clienteId) {
        try {
          const res = await fetch(`/api/fechamento-fiscal/configuracao?cliente_id=${clienteId}`)
          if (res.ok) {
            const data = await res.json()
            const dest = data?.destinatarios_cadastrados
            if (isMounted && dest) {
              setDestinatariosCadastrados(dest)
              setUsarContabilidadeDash(Boolean(dest.usar_contabilidade))
              setUsarPropriosDash(Boolean(dest.usar_proprios))
            }

            // Fallback de propagação: se não houver config manual no agendamento, herda contato próprio ou da contabilidade
            const primeiroProprio = dest?.contatos_proprios?.[0]
            const primeiroContab = dest?.contatos_contabilidade?.[0]

            if (data?.config && isMounted) {
              temConfigSalva = true
              const rel = data.config.relatorios || {}
              const wppResolvido = data.config.whatsapp || primeiroProprio?.whatsapp || ''
              const emailResolvido = data.config.email || primeiroProprio?.email || ''
              const diaResolvido = data.config.dia_mes || primeiroProprio?.dia_envio || primeiroContab?.dia_envio || prefsBase.envioDiaMes || 5

              const novoEstado: FechamentoPreferencias = {
                ...prefsBase,
                ...rel,
                envioAutomaticoAtivo: Boolean(data.config.is_ativo),
                envioDiaMes: diaResolvido,
                envioWhatsapp: wppResolvido,
                envioEmail: emailResolvido,
                dispararWhatsappAoGerar: Boolean(data.config.disparar_whatsapp_ao_gerar),
                dispararEmailAoGerar: Boolean(data.config.disparar_email_ao_gerar)
              }
              setPrefs(novoEstado)
              if (typeof window !== 'undefined') {
                localStorage.setItem(storageKeyCliente, JSON.stringify(novoEstado))
              }
            } else if (isMounted && (primeiroProprio || primeiroContab)) {
              const fonteInicial = primeiroProprio || primeiroContab
              setPrefs(prev => ({
                ...prev,
                envioDiaMes: fonteInicial?.dia_envio || prev.envioDiaMes || 5,
                envioWhatsapp: primeiroProprio?.whatsapp || '',
                envioEmail: primeiroProprio?.email || ''
              }))
            }
          }
        } catch (err) {
          console.warn('Aviso: Não foi possível carregar agendamento remoto:', err)
        }
      }

      // 3. SUGESTÃO INTELIGENTE: Diagnostica as notas reais do mês no portal
      if (clienteId && mesCompetencia) {
        setCarregandoDiagnostico(true)
        try {
          const resDiag = await fetch(`/api/fechamento-fiscal/dados?cliente_id=${clienteId}&mes=${mesCompetencia}&somente_totais=true`)
          if (resDiag.ok) {
            const dataDiag = await resDiag.json()
            if (dataDiag?.totais && isMounted) {
              setDiagnostico(dataDiag.totais)

              // Marca automaticamente os relatórios que têm movimento no mês apenas se NÃO houver padrão salvo manualmente
              if (dataDiag.totais.sugestoes && !temConfigSalva) {
                setPrefs(prev => ({
                  ...prev,
                  relNfeEntrada: Boolean(dataDiag.totais.sugestoes.relNfeEntrada),
                  relNfseEntrada: Boolean(dataDiag.totais.sugestoes.relNfseEntrada),
                  relNfeSaida: Boolean(dataDiag.totais.sugestoes.relNfeSaida),
                  relNfseSaida: Boolean(dataDiag.totais.sugestoes.relNfseSaida),
                  relNfceSaida: Boolean(dataDiag.totais.sugestoes.relNfceSaida),
                  relMonofasicos: Boolean(dataDiag.totais.sugestoes.relMonofasicos),
                  relQuebraSequencia: Boolean(dataDiag.totais.sugestoes.relQuebraSequencia),
                  relNotasInutilizadas: Boolean(dataDiag.totais.sugestoes.relNotasInutilizadas)
                }))
              }
            }
          }
        } catch (errDiag) {
          console.warn('Aviso: Erro ao consultar diagnóstico da competência:', errDiag)
        } finally {
          if (isMounted) setCarregandoDiagnostico(false)
        }
      }
    }

    if (isOpen) {
      carregarEavaliarCompetencia()
    }

    return () => { isMounted = false }
  }, [clienteId, mesCompetencia, isOpen, storageKeyCliente])

  // Limpa timer ao desmontar
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [])

  if (!isOpen) return null

  // Salva escolhas permanentemente no localStorage e no Supabase (Backend)
  const handleSalvarParaSempre = async () => {
    setErroModal(null)
    try {
      // 1. Grava no localStorage específico deste cliente
      if (typeof window !== 'undefined') {
        localStorage.setItem(storageKeyCliente, JSON.stringify(prefs))
      }

      // 2. Grava no banco de dados para persistir tudo e propagar bidirecionalmente com o cadastro do cliente
      if (clienteId) {
        const res = await fetch('/api/fechamento-fiscal/configuracao', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cliente_id: clienteId,
            is_ativo: Boolean(prefs.envioAutomaticoAtivo),
            dia_mes: prefs.envioDiaMes || 5,
            whatsapp: prefs.envioWhatsapp || '',
            email: prefs.envioEmail || '',
            disparar_whatsapp_ao_gerar: Boolean(prefs.dispararWhatsappAoGerar),
            disparar_email_ao_gerar: Boolean(prefs.dispararEmailAoGerar),
            fechamento_usar_contabilidade: Boolean(usarContabilidadeDash),
            fechamento_usar_proprios: Boolean(usarPropriosDash),
            relatorios: {
              relNfeEntrada: prefs.relNfeEntrada,
              relNfseEntrada: prefs.relNfseEntrada,
              relNfeSaida: prefs.relNfeSaida,
              relNfseSaida: prefs.relNfseSaida,
              relNfceSaida: prefs.relNfceSaida,
              relMonofasicos: prefs.relMonofasicos,
              agrupamentoSaidas: prefs.agrupamentoSaidas,
              relQuebraSequencia: prefs.relQuebraSequencia,
              quebraModelos: prefs.quebraModelos,
              agrupamentoQuebras: prefs.agrupamentoQuebras,
              relNotasInutilizadas: prefs.relNotasInutilizadas,
              inutilizadasModelos: prefs.inutilizadasModelos,
              agrupamentoInutilizadas: prefs.agrupamentoInutilizadas,
              localRelatorios: prefs.localRelatorios,
              ordenacao: prefs.ordenacao,
              formatos: prefs.formatos,
              monofasicosEscopo: prefs.monofasicosEscopo,
              monofasicosTipo: prefs.monofasicosTipo,
              trazerEntradasSefazParaHub: Boolean(prefs.trazerEntradasSefazParaHub)
            }
          })
        })

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}))
          throw new Error(errData.error || 'Falha ao gravar configuração no banco de dados.')
        }

        // Recarrega os destinatários resolvidos em tempo real para refletir a propagação
        try {
          const resRefresh = await fetch(`/api/fechamento-fiscal/configuracao?cliente_id=${clienteId}`)
          if (resRefresh.ok) {
            const refreshData = await resRefresh.json()
            if (refreshData?.destinatarios_cadastrados) {
              setDestinatariosCadastrados(refreshData.destinatarios_cadastrados)
              setUsarContabilidadeDash(Boolean(refreshData.destinatarios_cadastrados.usar_contabilidade))
              setUsarPropriosDash(Boolean(refreshData.destinatarios_cadastrados.usar_proprios))
            }
          }
        } catch (_) {}
      }

      const canaisAtivos: string[] = []
      if (prefs.dispararWhatsappAoGerar && prefs.envioWhatsapp) canaisAtivos.push('WhatsApp ao gerar')
      if (prefs.dispararEmailAoGerar && prefs.envioEmail) canaisAtivos.push('E-mail ao gerar')
      if (prefs.envioAutomaticoAtivo) canaisAtivos.push(`Agendado todo dia ${prefs.envioDiaMes} às 09:00`)

      const msg = canaisAtivos.length > 0
        ? `Padrão Salvo! (${canaisAtivos.join(' • ')})`
        : 'Padrão Salvo com Sucesso!'

      setMensagemSucesso(msg)
      setSalvoSucesso(true)
      setTimeout(() => setSalvoSucesso(false), 5000)
    } catch (e: any) {
      console.error('Erro ao salvar escolhas:', e)
      setErroModal(`Não foi possível salvar no servidor: ${e?.message || 'Erro desconhecido'}`)
    }
  }

  // Disparo Imediato via API do WhatsApp (Função 1) - envia Mensagem 1 (Resumo + Logo) e Mensagem 2 (Arquivo .ZIP anexo)
  const handleEnviarWhatsapp = async (resumoParam?: any, empresaParam?: any, zipBlobParam?: Blob | null, zipNameParam?: string) => {
    const destino = (prefs.envioWhatsapp || '').replace(/\D/g, '')
    const temContabWppAtivo = Boolean(
      usarContabilidadeDash &&
      destinatariosCadastrados?.contatos_contabilidade?.some(c => Boolean(c.whatsapp))
    )
    const temProprioWppAtivo = Boolean(
      usarPropriosDash &&
      destinatariosCadastrados?.contatos_proprios?.some(c => Boolean(c.whatsapp))
    )
    const podeResolverNoServidor = temContabWppAtivo || temProprioWppAtivo || Boolean(usarPropriosDash)

    if (!destino && !podeResolverNoServidor) {
      setWhatsappStatus({
        tipo: 'erro',
        texto: 'Por favor, marque ao menos uma opção de destinatário ou informe o número de WhatsApp.'
      })
      return false
    }

    const zipParaEnvio = zipBlobParam || lastZipBlobRef.current
    const empFallback = empresaParam || dadosEmpresaEnvio
    const zipNomeEnvio = zipNameParam || lastZipNameRef.current || gerarNomeZipFechamento({
      nomeFantasia: empFallback?.nome_fantasia,
      razaoSocial: empFallback?.razao_social || clienteNome,
      cnpj: empFallback?.cnpj,
      competencia: mesCompetencia
    })

    setEnviandoWhatsapp(true)
    setWhatsappStatus({
      tipo: 'info',
      texto: zipParaEnvio
        ? 'Enviando resumo contábil e arquivo ZIP pelo WhatsApp (aguarde 20s entre mensagens)...'
        : 'Gerando pacote ZIP no servidor e transmitindo pelo WhatsApp (aguarde 20s entre mensagens)...'
    })

    try {
      const resumoPayload = resumoParam || dadosResumoEnvio
      const empresaPayload = empresaParam || dadosEmpresaEnvio || { razao_social: clienteNome || 'Empresa' }

      let res: Response
      if (zipParaEnvio) {
        const form = new FormData()
        form.append('cliente_id', clienteId)
        form.append('competencia', mesCompetencia)
        form.append('whatsapp', destino)
        form.append('usar_cadastrados', 'true')
        form.append('usar_contabilidade', String(Boolean(usarContabilidadeDash)))
        form.append('usar_proprios', String(Boolean(usarPropriosDash)))
        if (resumoPayload) form.append('resumo_json', JSON.stringify(resumoPayload))
        form.append('empresa_json', JSON.stringify(empresaPayload))
        form.append('zip_filename', zipNomeEnvio)
        form.append('zip_file', zipParaEnvio, zipNomeEnvio)

        res = await fetch('/api/fechamento-fiscal/enviar-whatsapp', {
          method: 'POST',
          body: form
        })
      } else {
        res = await fetch('/api/fechamento-fiscal/enviar-whatsapp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cliente_id: clienteId,
            competencia: mesCompetencia,
            whatsapp: destino,
            usar_cadastrados: true,
            usar_contabilidade: Boolean(usarContabilidadeDash),
            usar_proprios: Boolean(usarPropriosDash),
            resumo: resumoPayload,
            empresa: empresaPayload
          })
        })
      }

      const data = await res.json()
      if (data?.cancelado_duplicidade) {
        setWhatsappStatus({
          tipo: 'erro',
          texto: data.error || 'Envio cancelado para evitar duplicidade: já enviado nas últimas 24 horas.'
        })
        return false
      }
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Falha ao enviar mensagem pela API do WhatsApp.')
      }

      setWhatsappStatus({
        tipo: 'sucesso',
        texto: data.message || `Resumo e ZIP do Fechamento Fiscal enviados com sucesso via WhatsApp!`
      })
      return true
    } catch (err: any) {
      console.error('Falha no envio WhatsApp:', err)
      setWhatsappStatus({
        tipo: 'erro',
        texto: err.message || 'Erro de comunicação com a API do WhatsApp. Verifique se o gateway está ativo em Configurações > Integrações.'
      })
      return false
    } finally {
      setEnviandoWhatsapp(false)
    }
  }

  // Disparo de Fechamento via E-mail (Resend) - com arquivo .ZIP anexo
  const handleEnviarEmail = async (resumoParam?: any, empresaParam?: any, zipBlobParam?: Blob | null, zipNameParam?: string) => {
    const destino = (prefs.envioEmail || '').trim()
    const temContabEmailAtivo = Boolean(
      usarContabilidadeDash &&
      destinatariosCadastrados?.contatos_contabilidade?.some(c => Boolean(c.email && c.email.includes('@')))
    )
    const temProprioEmailAtivo = Boolean(
      usarPropriosDash &&
      destinatariosCadastrados?.contatos_proprios?.some(c => Boolean(c.email && c.email.includes('@')))
    )
    const podeResolverEmailServidor = temContabEmailAtivo || temProprioEmailAtivo || Boolean(usarPropriosDash)

    if ((!destino || !destino.includes('@')) && !podeResolverEmailServidor) {
      setEmailStatus({
        tipo: 'erro',
        texto: 'Por favor, informe um e-mail de destino ou configure destinatários de fechamento na Contabilidade/Cliente.'
      })
      return
    }

    const zipParaEnvio = zipBlobParam || lastZipBlobRef.current
    const empFallback = empresaParam || dadosEmpresaEnvio
    const zipNomeEnvio = zipNameParam || lastZipNameRef.current || gerarNomeZipFechamento({
      nomeFantasia: empFallback?.nome_fantasia,
      razaoSocial: empFallback?.razao_social || clienteNome,
      cnpj: empFallback?.cnpj,
      competencia: mesCompetencia
    })

    setEnviandoEmail(true)
    setEmailStatus({
      tipo: 'info',
      texto: 'Conectando à API do Resend e enviando fechamento fiscal com ZIP anexo...'
    })

    try {
      const resumoPayload = resumoParam || dadosResumoEnvio
      const empresaPayload = empresaParam || dadosEmpresaEnvio || { razao_social: clienteNome || 'Empresa' }

      let res: Response
      if (zipParaEnvio) {
        const form = new FormData()
        form.append('cliente_id', clienteId)
        form.append('competencia', mesCompetencia)
        form.append('email', destino)
        form.append('usar_cadastrados', 'true')
        form.append('usar_contabilidade', String(Boolean(usarContabilidadeDash)))
        form.append('usar_proprios', String(Boolean(usarPropriosDash)))
        if (resumoPayload) form.append('resumo_json', JSON.stringify(resumoPayload))
        form.append('empresa_json', JSON.stringify(empresaPayload))
        form.append('zip_filename', zipNomeEnvio)
        form.append('zip_file', zipParaEnvio, zipNomeEnvio)

        res = await fetch('/api/fechamento-fiscal/enviar-email', {
          method: 'POST',
          body: form
        })
      } else {
        res = await fetch('/api/fechamento-fiscal/enviar-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cliente_id: clienteId,
            competencia: mesCompetencia,
            email: destino,
            usar_cadastrados: true,
            usar_contabilidade: Boolean(usarContabilidadeDash),
            usar_proprios: Boolean(usarPropriosDash),
            resumo: resumoPayload,
            empresa: empresaPayload
          })
        })
      }

      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Falha ao enviar e-mail via Resend.')
      }

      setEmailStatus({
        tipo: 'sucesso',
        texto: data.message || `Fechamento Fiscal enviado com sucesso via Resend!`
      })
    } catch (err: any) {
      console.error('Falha no envio de e-mail:', err)
      setEmailStatus({
        tipo: 'erro',
        texto: err.message || 'Erro de comunicação com a API do Resend. Verifique se o Resend está ativo em Integrações & APIs.'
      })
    } finally {
      setEnviandoEmail(false)
    }
  }

  // Alterna formato de arquivo
  const toggleFormato = (formato: 'pdf' | 'xlsx' | 'csv' | 'json') => {
    setPrefs(prev => {
      const exists = prev.formatos.includes(formato)
      if (exists) {
        // Evita desmarcar todos
        if (prev.formatos.length === 1) return prev
        return { ...prev, formatos: prev.formatos.filter(f => f !== formato) }
      } else {
        return { ...prev, formatos: [...prev.formatos, formato] }
      }
    })
  }

  // Executa o Fechamento Fiscal Completo
  const handleExecutarFechamento = async (opts?: { enviarWhatsapp?: boolean }) => {
    const enviarViaWhatsappDireto = opts?.enviarWhatsapp === true
    setProcessando(true)
    setModoGeracao(enviarViaWhatsappDireto ? 'whatsapp' : 'zip')
    setConcluido(false)
    setErroModal(null)
    setResumoZip(null)
    setWhatsappStatus(null)
    setProgressoPct(5)
    setEtapaTexto('1/4: Consultando documentos fiscais da competência...')
    setTempoDecorrido(0)
    setTimeout(() => {
      statusBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }, 50)

    // Inicia cronômetro
    timerRef.current = setInterval(() => {
      setTempoDecorrido(t => t + 1)
    }, 1000)

    try {
      // 0. Se o toggle "Trazer notas de entrada da SEFAZ para o Hub" estiver ativo, baixa da SEFAZ, dá ciência e grava em nfe_entradas
      if (prefs.trazerEntradasSefazParaHub) {
        setProgressoPct(8)
        setEtapaTexto('1/4: Consultando SEFAZ DF-e, dando Ciência e salvando entradas no Hub...')
        const resSync = await fetch('/api/fechamento-fiscal/sincronizar-entradas-sefaz', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cliente_id: clienteId,
            competencia: mesCompetencia
          })
        })
        if (!resSync.ok) {
          const syncErr = await resSync.json().catch(() => ({}))
          console.warn('Aviso na sincronização automática DF-e durante fechamento:', syncErr?.error || resSync.statusText)
        }
        setProgressoPct(12)
        setEtapaTexto('1/4: Consolidando documentos fiscais atualizados no Hub...')
      }

      // 1. Busca os dados fiscais via API
      const res = await fetch(`/api/fechamento-fiscal/dados?cliente_id=${clienteId}&mes=${mesCompetencia}`)
      if (!res.ok) {
        const errJson = await res.json()
        throw new Error(errJson.error || 'Falha ao consultar documentos fiscais da competência.')
      }

      const { empresa, documentos, quebras_sequencia, inutilizadas, totais } = await res.json()
      if (totais) {
        setDiagnostico(totais)
      }

      setProgressoPct(15)
      setEtapaTexto('2/4: Baixando XMLs das modalidades existentes...')

      const xmlsPorModalidade = {
        nfe_entradas: [] as Array<{ nome: string; buffer: Uint8Array | string }>,
        nfse_entradas: [] as Array<{ nome: string; buffer: Uint8Array | string }>,
        nfe_saidas: [] as Array<{ nome: string; buffer: Uint8Array | string }>,
        nfse_saidas: [] as Array<{ nome: string; buffer: Uint8Array | string }>,
        nfce_saidas: [] as Array<{ nome: string; buffer: Uint8Array | string }>
      }

      const todosItensProdutos: ItemProdutoFechamento[] = []

      // Lista consolidada de notas que possuem storage_path
      const todasNotasComStorage: Array<{ nota: any; modalidade: keyof typeof xmlsPorModalidade }> = []

      ;(documentos.nfe_entradas || []).forEach((n: any) => {
        if (n.storage_path || n.conteudo_xml) todasNotasComStorage.push({ nota: n, modalidade: 'nfe_entradas' })
      })
      ;(documentos.nfse_entradas || []).forEach((n: any) => {
        if (n.storage_path || n.conteudo_xml) todasNotasComStorage.push({ nota: n, modalidade: 'nfse_entradas' })
      })
      ;(documentos.nfe_saidas || []).forEach((n: any) => {
        if (n.storage_path || n.conteudo_xml) todasNotasComStorage.push({ nota: n, modalidade: 'nfe_saidas' })
      })
      ;(documentos.nfse_saidas || []).forEach((n: any) => {
        if (n.storage_path || n.conteudo_xml) todasNotasComStorage.push({ nota: n, modalidade: 'nfse_saidas' })
      })
      ;(documentos.nfce_saidas || []).forEach((n: any) => {
        if (n.storage_path || n.conteudo_xml) todasNotasComStorage.push({ nota: n, modalidade: 'nfce_saidas' })
      })

      const totalArquivos = todasNotasComStorage.length
      let arquivosBaixados = 0

      // Baixa os XMLs em batches paralelos de 20
      const BATCH_SIZE = 20
      for (let i = 0; i < totalArquivos; i += BATCH_SIZE) {
        const batch = todasNotasComStorage.slice(i, i + BATCH_SIZE)

        await Promise.all(batch.map(async ({ nota, modalidade }) => {
          try {
            let xmlText = ''
            let arrayBuffer: ArrayBuffer | null = null

            if (nota.storage_path) {
              const { data: blob, error } = await supabase.storage.from('xmls').download(nota.storage_path)
              if (!error && blob) {
                arrayBuffer = await blob.arrayBuffer()
                xmlText = new TextDecoder('utf-8').decode(arrayBuffer)
              }
            }

            if (!xmlText && nota.conteudo_xml) {
              xmlText = nota.conteudo_xml
              arrayBuffer = new TextEncoder().encode(xmlText).buffer
            }

            if (xmlText && arrayBuffer) {
              const nomeArquivo = `${nota.chave || nota.numero || 'doc'}.xml`

              xmlsPorModalidade[modalidade].push({
                nome: nomeArquivo,
                buffer: new Uint8Array(arrayBuffer)
              })

              // Se for nota de entrada (Compras), enriquece fornecedor, cidade e UF a partir do XML da SEFAZ
              if (modalidade === 'nfe_entradas') {
                const emitMatch = xmlText.match(/<emit[^>]*>([\s\S]*?)<\/emit>/)
                if (emitMatch) {
                  const xNomeMatch = emitMatch[1].match(/<xNome[^>]*>(.*?)<\/xNome>/)
                  const xMunMatch = emitMatch[1].match(/<xMun[^>]*>(.*?)<\/xMun>/)
                  const ufMatch = emitMatch[1].match(/<UF[^>]*>(.*?)<\/UF>/)
                  if (xNomeMatch && (!nota.contato_nome || nota.contato_nome === 'Fornecedor' || nota.contato_nome.startsWith('CNPJ'))) {
                    nota.contato_nome = xNomeMatch[1].trim()
                  }
                  if (xMunMatch && (nota.cidade === '—' || !nota.cidade)) {
                    nota.cidade = xMunMatch[1].trim()
                  }
                  if (ufMatch && (nota.uf === '—' || !nota.uf)) {
                    nota.uf = ufMatch[1].trim()
                  }
                }
                const ideMatch = xmlText.match(/<ide[^>]*>([\s\S]*?)<\/ide>/)
                if (ideMatch) {
                  const dSaiEntMatch = ideMatch[1].match(/<d(?:h)?SaiEnt[^>]*>(.*?)<\/d(?:h)?SaiEnt>/)
                  if (dSaiEntMatch && dSaiEntMatch[1]) {
                    nota.data_entrada = dSaiEntMatch[1].trim()
                  }
                }
              }

              // Se for nota de saída e relatório de monofásicos estiver marcado, extrai itens
              if (prefs.relMonofasicos && (modalidade === 'nfce_saidas' || modalidade === 'nfe_saidas')) {
                const itensNota = extractItensFromXml(xmlText, nota.numero, nota.data_emissao)
                todosItensProdutos.push(...itensNota)
              }
            }
          } catch (errDownload) {
            console.warn(`Aviso: Falha ao processar XML de ${nota.storage_path || nota.chave}:`, errDownload)
          } finally {
            arquivosBaixados++
          }
        }))

        const pctBatch = 15 + Math.round((arquivosBaixados / Math.max(totalArquivos, 1)) * 50)
        setProgressoPct(Math.min(pctBatch, 65))
        setEtapaTexto(`2/4: Baixando XMLs... (${arquivosBaixados} de ${totalArquivos} processados)`)
      }

      setProgressoPct(70)
      setEtapaTexto('3/4: Gerando relatórios fiscais e cálculo monofásico...')

      const relatoriosGerados: ArquivoGerado[] = []

      // 1. Relatório Compras NF-e (Gera sempre que selecionado ou quando o toggle DF-e SEFAZ estiver ativo)
      if (prefs.relNfeEntrada || prefs.trazerEntradasSefazParaHub) {
        const rels = gerarRelatorioNfeCompras(
          documentos.nfe_entradas || [],
          empresa,
          mesCompetencia,
          prefs.formatos,
          prefs.ordenacao
        )
        relatoriosGerados.push(...rels)
      }

      // 2. Relatório Serviços Tomados NFS-e
      if (prefs.relNfseEntrada) {
        const rels = gerarRelatorioNfseEntrada(
          documentos.nfse_entradas || [],
          empresa,
          mesCompetencia,
          prefs.formatos,
          prefs.ordenacao
        )
        relatoriosGerados.push(...rels)
      }

      // 3. Relatórios de Saídas / Vendas Emitidas (NF-e, NFC-e, NFS-e)
      // Suporta:
      // - Separado: gera relatórios individuais distintos por modelo
      // - Consolidado: soma e unifica as notas emitidas selecionadas em um único relatório com subtotais e faturamento consolidado
      // - Ambos: gera tanto os relatórios separados quanto o relatório consolidado unificado no ZIP
      const modoAgrup = prefs.agrupamentoSaidas || 'consolidado'

      // Geração em arquivos separados por modalidade
      if (modoAgrup === 'separado' || modoAgrup === 'ambos') {
        if (prefs.relNfeSaida) {
          const rels = gerarRelatorioNfeSaidas(
            documentos.nfe_saidas || [],
            empresa,
            mesCompetencia,
            prefs.formatos,
            prefs.ordenacao
          )
          relatoriosGerados.push(...rels)
        }

        if (prefs.relNfseSaida) {
          const rels = gerarRelatorioNfseSaidas(
            documentos.nfse_saidas || [],
            empresa,
            mesCompetencia,
            prefs.formatos,
            prefs.ordenacao
          )
          relatoriosGerados.push(...rels)
        }

        if (prefs.relNfceSaida) {
          const rels = gerarRelatorioNfceSaidas(
            documentos.nfce_saidas || [],
            empresa,
            mesCompetencia,
            prefs.formatos,
            prefs.ordenacao
          )
          relatoriosGerados.push(...rels)
        }
      }

      // Geração consolidada / unificada (Somar NF-e + NFC-e + NFS-e no mesmo relatório)
      if (modoAgrup === 'consolidado' || modoAgrup === 'ambos') {
        if (prefs.relNfceSaida || prefs.relNfeSaida || prefs.relNfseSaida) {
          const relsConsolidados = gerarRelatorioConsolidadoSaidas({
            nfeDocs: documentos.nfe_saidas || [],
            nfceDocs: documentos.nfce_saidas || [],
            nfseDocs: documentos.nfse_saidas || [],
            incluirNfe: Boolean(prefs.relNfeSaida),
            incluirNfce: Boolean(prefs.relNfceSaida),
            incluirNfse: Boolean(prefs.relNfseSaida),
            empresa,
            competencia: mesCompetencia,
            formatos: prefs.formatos,
            ordenacao: prefs.ordenacao
          })
          relatoriosGerados.push(...relsConsolidados)
        }
      }

      // 6. Relatório de Monofásicos (PIS/COFINS)
      if (prefs.relMonofasicos) {
        // Gera o relatório com os itens reais extraídos dos XMLs da competência
        // Se a empresa não vender produtos monofásicos, o gerador omite automaticamente para evitar folhas em branco
        if (todosItensProdutos.length > 0) {
          const rels = gerarRelatorioMonofasicos(
            todosItensProdutos,
            empresa,
            mesCompetencia,
            prefs.formatos,
            prefs.ordenacao,
            prefs.monofasicosEscopo,
            prefs.monofasicosTipo
          )
          relatoriosGerados.push(...rels)
        }
      }

      // 7. Relatório de Quebras de Sequência de Numeração (Gaps)
      if (prefs.relQuebraSequencia) {
        const quebrasNfe = quebras_sequencia?.nfe || []
        const quebrasNfce = quebras_sequencia?.nfce || []
        if (quebrasNfe.length > 0 || quebrasNfce.length > 0) {
          const relsQuebras = gerarRelatorioQuebrasSequencia({
            quebrasNfe,
            quebrasNfce,
            incluirNfe: Boolean(prefs.quebraModelos?.nfe),
            incluirNfce: Boolean(prefs.quebraModelos?.nfce),
            modoAgrupamento: prefs.agrupamentoQuebras || 'consolidado',
            empresa,
            competencia: mesCompetencia,
            formatos: prefs.formatos
          })
          relatoriosGerados.push(...relsQuebras)
        }
      }

      // 8. Relatório de Notas Inutilizadas na SEFAZ
      if (prefs.relNotasInutilizadas) {
        const inutsNfe = inutilizadas?.nfe || []
        const inutsNfce = inutilizadas?.nfce || []
        if (inutsNfe.length > 0 || inutsNfce.length > 0) {
          const relsInut = gerarRelatorioNotasInutilizadas({
            inutilizadasNfe: inutsNfe,
            inutilizadasNfce: inutsNfce,
            incluirNfe: Boolean(prefs.inutilizadasModelos?.nfe),
            incluirNfce: Boolean(prefs.inutilizadasModelos?.nfce),
            modoAgrupamento: prefs.agrupamentoInutilizadas || 'consolidado',
            empresa,
            competencia: mesCompetencia,
            formatos: prefs.formatos
          })
          relatoriosGerados.push(...relsInut)
        }
      }

      setProgressoPct(85)
      setEtapaTexto('4/4: Compactando pacote ZIP e finalizando estrutura...')

      // Monta o arquivo ZIP final respeitando a regra estrita de não criar pastas vazias
      const zipBlob = await montarPacoteFechamentoZip({
        empresa,
        competencia: mesCompetencia,
        localRelatorios: prefs.localRelatorios,
        xmlsPorModalidade,
        relatoriosGerados,
        onProgresso: (msg, pct) => {
          setEtapaTexto(`4/4: ${msg}`)
          setProgressoPct(Math.round(pct))
        }
      })

      // Identifica pastas criadas no ZIP
      const pastasCriadas: string[] = []
      if (xmlsPorModalidade.nfe_entradas.length > 0) pastasCriadas.push('NFE_Entradas')
      if (xmlsPorModalidade.nfse_entradas.length > 0) pastasCriadas.push('NFSE_Entradas')
      if (xmlsPorModalidade.nfe_saidas.length > 0) pastasCriadas.push('NFE_Saidas')
      if (xmlsPorModalidade.nfse_saidas.length > 0) pastasCriadas.push('NFSE_Saidas')
      if (xmlsPorModalidade.nfce_saidas.length > 0) pastasCriadas.push('NFCE_Saidas')
      if (prefs.localRelatorios === 'pasta_relatorios' && relatoriosGerados.length > 0) {
        pastasCriadas.push('Relatorios')
      }

      const totalXmlsEmpacotados =
        xmlsPorModalidade.nfe_entradas.length +
        xmlsPorModalidade.nfse_entradas.length +
        xmlsPorModalidade.nfe_saidas.length +
        xmlsPorModalidade.nfse_saidas.length +
        xmlsPorModalidade.nfce_saidas.length

      const zipSizeMb = (zipBlob.size / (1024 * 1024)).toFixed(2)

      setResumoZip({
        tamanhoMb: zipSizeMb,
        totalXmls: totalXmlsEmpacotados,
        totalRelatorios: relatoriosGerados.length,
        pastasCriadas
      })

      // Consolidação de métricas financeiras e quantitativas para a API do WhatsApp
      const sumVal = (arr: any[]) => (arr || []).reduce((acc: number, item: any) => acc + Number(item.valor || 0), 0)
      const monofasicosFiltrados = todosItensProdutos.filter(i => i.is_monofasico)

      const resumoParaWhatsApp = {
        totalXmls: totalXmlsEmpacotados,
        valorTotal:
          sumVal(documentos.nfe_entradas) +
          sumVal(documentos.nfse_entradas) +
          sumVal(documentos.nfe_saidas) +
          sumVal(documentos.nfse_saidas) +
          sumVal(documentos.nfce_saidas),
        totalRelatorios: relatoriosGerados.length,
        tamanhoMb: zipSizeMb,
        detalhes: {
          nfeEntrada: { qtd: (documentos.nfe_entradas || []).length, valor: sumVal(documentos.nfe_entradas) },
          nfseEntrada: { qtd: (documentos.nfse_entradas || []).length, valor: sumVal(documentos.nfse_entradas) },
          nfeSaida: { qtd: (documentos.nfe_saidas || []).length, valor: sumVal(documentos.nfe_saidas) },
          nfseSaida: { qtd: (documentos.nfse_saidas || []).length, valor: sumVal(documentos.nfse_saidas) },
          nfceSaida: { qtd: (documentos.nfce_saidas || []).length, valor: sumVal(documentos.nfce_saidas) },
          monofasicos: {
            qtd: monofasicosFiltrados.length,
            valor: monofasicosFiltrados.reduce((acc, i) => acc + (i.valor_total || 0), 0)
          }
        }
      }

      setDadosResumoEnvio(resumoParaWhatsApp)
      setDadosEmpresaEnvio(empresa)

      // Monta o nome padronizado do ZIP e armazena em memória para download/envio anexo
      const nomeZip = gerarNomeZipFechamento({
        nomeFantasia: empresa?.nome_fantasia,
        razaoSocial: empresa?.razao_social,
        cnpj: empresa?.cnpj,
        competencia: mesCompetencia
      })

      lastZipBlobRef.current = zipBlob
      lastZipNameRef.current = nomeZip

      // Apenas baixa o ZIP no navegador quando NÃO foi acionado pelo botão direto "Gerar ZIP e Enviar"
      if (!enviarViaWhatsappDireto) {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(zipBlob)
        link.download = nomeZip
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
      }

      setProgressoPct(100)
      setEtapaTexto(
        enviarViaWhatsappDireto
          ? 'Pacote ZIP gerado! Enviando para o WhatsApp...'
          : 'Concluído com Sucesso! Pacote ZIP transferido.'
      )
      setConcluido(true)

      // Disparo imediato via WhatsApp ao gerar este fechamento (Resumo + ZIP em 2 mensagens)
      const deveEnviarWhatsapp = enviarViaWhatsappDireto || prefs.dispararWhatsappAoGerar
      if (deveEnviarWhatsapp) {
        if (destinatariosCadastrados?.sem_conexao_fiscal) {
          setWhatsappStatus({
            tipo: 'erro',
            texto: 'Envio bloqueado: este cliente está marcado como "Sem Conexão Fiscal" no cadastro.'
          })
          if (enviarViaWhatsappDireto) {
            setEtapaTexto('Pacote ZIP gerado! Envio pelo WhatsApp bloqueado ("Sem Conexão Fiscal").')
          }
        } else {
          const temNumeroManual = Boolean((prefs.envioWhatsapp || '').replace(/\D/g, ''))
          const temContabWpp = Boolean(
            usarContabilidadeDash &&
            destinatariosCadastrados?.contatos_contabilidade?.some(c => Boolean(c.whatsapp))
          )
          const temProprioWpp = Boolean(
            usarPropriosDash &&
            destinatariosCadastrados?.contatos_proprios?.some(c => Boolean(c.whatsapp))
          )
          if (temNumeroManual || temContabWpp || temProprioWpp || usarPropriosDash) {
            const envioOk = await handleEnviarWhatsapp(resumoParaWhatsApp, empresa, zipBlob, nomeZip)
            if (enviarViaWhatsappDireto) {
              setEtapaTexto(
                envioOk
                  ? 'Concluído! Pacote ZIP gerado e enviado pelo WhatsApp.'
                  : 'Pacote ZIP gerado! Envio pelo WhatsApp cancelado/não concluído (veja o aviso abaixo).'
              )
            }
          } else {
            setWhatsappStatus({
              tipo: 'erro',
              texto: enviarViaWhatsappDireto
                ? 'ZIP gerado com sucesso, mas nenhum número de WhatsApp foi informado nem encontrado na Contabilidade/Cliente para o envio.'
                : 'Disparo de WhatsApp marcado, mas nenhum número foi informado nem encontrado na Contabilidade/Cliente.'
            })
          }
        }
      }

      // Disparo imediato via E-mail ao gerar este fechamento (HTML + ZIP anexo)
      if (!enviarViaWhatsappDireto && prefs.dispararEmailAoGerar) {
        if (destinatariosCadastrados?.sem_conexao_fiscal) {
          setEmailStatus({
            tipo: 'erro',
            texto: 'Envio bloqueado: este cliente está marcado como "Sem Conexão Fiscal" no cadastro.'
          })
        } else {
          const temEmailManual = Boolean((prefs.envioEmail || '').includes('@'))
          const temContabEmail = Boolean(
            usarContabilidadeDash &&
            destinatariosCadastrados?.contatos_contabilidade?.some(c => Boolean(c.email && c.email.includes('@')))
          )
          const temProprioEmail = Boolean(
            usarPropriosDash &&
            destinatariosCadastrados?.contatos_proprios?.some(c => Boolean(c.email && c.email.includes('@')))
          )
          if (temEmailManual || temContabEmail || temProprioEmail || usarPropriosDash) {
            await handleEnviarEmail(resumoParaWhatsApp, empresa, zipBlob, nomeZip)
          } else {
            setEmailStatus({
              tipo: 'erro',
              texto: 'Disparo de E-mail marcado, mas nenhum endereço válido foi informado nem encontrado na Contabilidade/Cliente.'
            })
          }
        }
      }

    } catch (err: any) {
      console.error('Erro no processamento do fechamento:', err)
      setErroModal(err.message || 'Ocorreu uma falha inesperada durante o processamento do fechamento.')
      setProgressoPct(0)
      setEtapaTexto('')
    } finally {
      if (timerRef.current) clearInterval(timerRef.current)
      setProcessando(false)
      setModoGeracao(null)
    }
  }

  return (
    <div className="w-full bg-white rounded-2xl shadow-xl border border-slate-200/90 overflow-hidden flex flex-col text-slate-800 animate-in fade-in slide-in-from-top-3 duration-300">
      
      {/* CABEÇALHO DO PAINEL SANFONA */}
      <div className="px-6 py-4 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex items-center justify-between border-b border-indigo-900/60">
        <div className="flex items-center gap-3.5">
          <div className="p-2.5 bg-indigo-500/20 border border-indigo-400/30 rounded-xl text-indigo-400 shadow-inner">
            <Package size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold tracking-tight text-white">
                Painel de Configuração & Fechamento Fiscal
              </h3>
              <span className="bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border border-emerald-400/30">
                Painel Integrado
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Empresa: <strong className="text-white">{clienteNome || 'Selecionada'}</strong> • Competência: <strong className="text-emerald-400 font-mono">{anoMesFormatado || mesCompetencia}</strong>
            </p>
          </div>
        </div>

        <button
          onClick={onClose}
          disabled={processando}
          className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-50"
          title="Recolher Sanfona"
        >
          <ChevronUp size={16} />
          <span className="hidden sm:inline">Recolher Sanfona</span>
        </button>
      </div>

      {/* CORPO DO PAINEL */}
      <div className="p-6 space-y-6 flex-1 text-slate-700 text-sm">

          {/* BARRA DE PROGRESSO REAL (QUANDO PROCESSANDO OU CONCLUÍDO) */}
          {(processando || concluido) && (
            <div ref={statusBannerRef} className={`p-5 rounded-2xl border transition-all ${
              concluido 
                ? 'bg-emerald-50 border-emerald-200' 
                : 'bg-indigo-50/70 border-indigo-200'
            }`}>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  {concluido ? (
                    <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
                  ) : (
                    <Loader2 size={18} className="text-indigo-600 animate-spin shrink-0" />
                  )}
                  <span className={`text-xs font-bold ${concluido ? 'text-emerald-900' : 'text-indigo-900'}`}>
                    {etapaTexto}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-[11px] font-mono text-slate-500 flex items-center gap-1">
                    <Clock size={12} />
                    {tempoDecorrido}s
                  </span>
                  <span className={`text-xs font-black ${concluido ? 'text-emerald-700' : 'text-indigo-700'}`}>
                    {progressoPct}%
                  </span>
                </div>
              </div>

              {/* Trilho da Barra */}
              <div className="w-full bg-slate-200/80 h-2.5 rounded-full overflow-hidden shadow-inner">
                <div
                  className={`h-full transition-all duration-300 ${
                    concluido 
                      ? 'bg-emerald-500' 
                      : 'bg-gradient-to-r from-indigo-500 to-indigo-600'
                  }`}
                  style={{ width: `${progressoPct}%` }}
                />
              </div>

              {/* Resumo pós-conclusão */}
              {concluido && resumoZip && (
                <div className="mt-4 pt-3 border-t border-emerald-200/60">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    <div className="bg-white/80 p-2 rounded-xl border border-emerald-100">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Tamanho ZIP</span>
                      <strong className="text-xs text-slate-800">{resumoZip.tamanhoMb} MB</strong>
                    </div>
                    <div className="bg-white/80 p-2 rounded-xl border border-emerald-100">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">XMLs Incluídos</span>
                      <strong className="text-xs text-slate-800">{resumoZip.totalXmls}</strong>
                    </div>
                    <div className="bg-white/80 p-2 rounded-xl border border-emerald-100">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Relatórios</span>
                      <strong className="text-xs text-slate-800">{resumoZip.totalRelatorios}</strong>
                    </div>
                    <div className="bg-white/80 p-2 rounded-xl border border-emerald-100">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Pastas no ZIP</span>
                      <strong className="text-xs text-slate-800">{resumoZip.pastasCriadas.length} ativas</strong>
                    </div>
                  </div>

                  {/* Ação de Disparo Imediato via API do WhatsApp (Função 1) */}
                  <div className="mt-3.5 pt-3 border-t border-emerald-200/50 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="text-left">
                      <span className="text-[11px] font-bold text-slate-800 flex items-center gap-1.5">
                        <Phone size={13} className="text-emerald-600" />
                        Disparo Imediato via API do WhatsApp (Função 1):
                      </span>
                      <span className="text-[10px] text-slate-500 block mt-0.5">
                        {prefs.envioWhatsapp
                          ? `Transmitir resumo + ZIP para: ${prefs.envioWhatsapp}`
                          : destinatariosCadastrados?.whatsapps?.length
                          ? `Transmitir resumo + ZIP para ${destinatariosCadastrados.whatsapps.length} contato(s) cadastrado(s)`
                          : 'Preencha o número de WhatsApp ou cadastre contatos na Contabilidade/Cliente.'}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleEnviarWhatsapp()}
                      disabled={
                        enviandoWhatsapp ||
                        (!(prefs.envioWhatsapp || '').replace(/\D/g, '') && !(destinatariosCadastrados?.whatsapps?.length))
                      }
                      className="w-full sm:w-auto px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 disabled:from-slate-300 disabled:to-slate-400 text-white rounded-xl text-xs font-bold shadow-sm hover:shadow transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                    >
                      {enviandoWhatsapp ? (
                        <>
                          <Loader2 size={14} className="animate-spin" />
                          Transmitindo via API...
                        </>
                      ) : (
                        <>
                          <Send size={13} />
                          Enviar no WhatsApp Agora
                        </>
                      )}
                    </button>
                  </div>

                  {/* Feedback de Status do WhatsApp */}
                  {whatsappStatus && (
                    <div className={`mt-3 p-3 rounded-xl text-xs font-semibold flex items-center gap-2.5 animate-in fade-in shadow-xs ${
                      whatsappStatus.tipo === 'sucesso'
                        ? 'bg-emerald-100/90 text-emerald-950 border border-emerald-300'
                        : whatsappStatus.tipo === 'erro'
                        ? 'bg-rose-50 text-rose-900 border border-rose-200'
                        : 'bg-indigo-50 text-indigo-900 border border-indigo-200'
                    }`}>
                      {whatsappStatus.tipo === 'sucesso' && <CheckCircle2 size={16} className="text-emerald-700 shrink-0" />}
                      {whatsappStatus.tipo === 'erro' && <AlertTriangle size={16} className="text-rose-600 shrink-0" />}
                      {whatsappStatus.tipo === 'info' && <Loader2 size={16} className="text-indigo-600 animate-spin shrink-0" />}
                      <span className="leading-snug">{whatsappStatus.texto}</span>
                    </div>
                  )}

                  {/* Ação de Disparo Imediato via API do Resend (E-mail) */}
                  <div className="mt-3.5 pt-3 border-t border-emerald-200/50 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="text-left">
                      <span className="text-[11px] font-bold text-slate-800 flex items-center gap-1.5">
                        <Mail size={13} className="text-indigo-600" />
                        Disparo Imediato via API do Resend (E-mail):
                      </span>
                      <span className="text-[10px] text-slate-500 block mt-0.5">
                        {prefs.envioEmail
                          ? `Transmitir resumo + ZIP para: ${prefs.envioEmail}`
                          : destinatariosCadastrados?.emails?.length
                          ? `Transmitir resumo + ZIP para ${destinatariosCadastrados.emails.length} e-mail(s) cadastrado(s)`
                          : 'Preencha o e-mail de destino ou cadastre contatos na Contabilidade/Cliente.'}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleEnviarEmail()}
                      disabled={
                        enviandoEmail ||
                        (!(prefs.envioEmail || '').includes('@') && !(destinatariosCadastrados?.emails?.length))
                      }
                      className="w-full sm:w-auto px-4 py-2 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 disabled:from-slate-300 disabled:to-slate-400 text-white rounded-xl text-xs font-bold shadow-sm hover:shadow transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                    >
                      {enviandoEmail ? (
                        <>
                          <Loader2 size={14} className="animate-spin" />
                          Transmitindo via Resend...
                        </>
                      ) : (
                        <>
                          <Mail size={13} />
                          Enviar no E-mail Agora
                        </>
                      )}
                    </button>
                  </div>

                  {/* Feedback de Status do E-mail */}
                  {emailStatus && (
                    <div className={`mt-3 p-3 rounded-xl text-xs font-semibold flex items-center gap-2.5 animate-in fade-in shadow-xs ${
                      emailStatus.tipo === 'sucesso'
                        ? 'bg-emerald-100/90 text-emerald-950 border border-emerald-300'
                        : emailStatus.tipo === 'erro'
                        ? 'bg-rose-50 text-rose-900 border border-rose-200'
                        : 'bg-indigo-50 text-indigo-900 border border-indigo-200'
                    }`}>
                      {emailStatus.tipo === 'sucesso' && <CheckCircle2 size={16} className="text-emerald-700 shrink-0" />}
                      {emailStatus.tipo === 'erro' && <AlertTriangle size={16} className="text-rose-600 shrink-0" />}
                      {emailStatus.tipo === 'info' && <Loader2 size={16} className="text-indigo-600 animate-spin shrink-0" />}
                      <span className="leading-snug">{emailStatus.texto}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* SEÇÃO 1: ESCOLHA DOS RELATÓRIOS A ANEXAR */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
                <FileText size={15} className="text-indigo-600" />
                1. Relatórios Fiscais a Anexar ao ZIP
              </label>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    if (!diagnostico) return
                    setPrefs(p => ({
                      ...p,
                      relNfeEntrada: Boolean(diagnostico.nfe_entradas > 0),
                      relNfseEntrada: Boolean(diagnostico.nfse_entradas > 0),
                      relNfeSaida: Boolean(diagnostico.nfe_saidas > 0),
                      relNfseSaida: Boolean(diagnostico.nfse_saidas > 0),
                      relNfceSaida: Boolean(diagnostico.nfce_saidas > 0),
                      relMonofasicos: Boolean(diagnostico.tem_monofasicos),
                      relQuebraSequencia: Boolean((diagnostico.quebras_total || 0) > 0),
                      relNotasInutilizadas: Boolean((diagnostico.inutilizadas_total || 0) > 0)
                    }))
                  }}
                  className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded-md font-bold transition shadow-xs cursor-pointer"
                  title="Marca apenas os relatórios que possuem notas no mês e desmarca os vazios para evitar páginas em branco"
                >
                  <Sparkles size={12} className="text-emerald-600" />
                  Sugerir Inteligente
                </button>
                <span className="text-slate-300">•</span>
                <button
                  type="button"
                  onClick={() => setPrefs(p => ({
                    ...p,
                    relNfeEntrada: true,
                    relNfseEntrada: true,
                    relNfeSaida: true,
                    relNfseSaida: true,
                    relNfceSaida: true,
                    relMonofasicos: true,
                    relQuebraSequencia: true,
                    relNotasInutilizadas: true
                  }))}
                  className="text-indigo-600 hover:underline font-semibold"
                >
                  Marcar Todos
                </button>
                <span className="text-slate-300">•</span>
                <button
                  type="button"
                  onClick={() => setPrefs(p => ({
                    ...p,
                    relNfeEntrada: false,
                    relNfseEntrada: false,
                    relNfeSaida: false,
                    relNfseSaida: false,
                    relNfceSaida: false,
                    relMonofasicos: false,
                    relQuebraSequencia: false,
                    relNotasInutilizadas: false
                  }))}
                  className="text-slate-400 hover:underline font-semibold"
                >
                  Desmarcar
                </button>
              </div>
            </div>

            {/* Banner Informativo de Sugestão Inteligente */}
            {diagnostico && (
              <div className="mb-3 px-3 py-2 bg-indigo-50/90 border border-indigo-200/80 rounded-xl flex items-center justify-between text-xs text-indigo-950">
                <div className="flex items-center gap-2">
                  <Sparkles size={15} className="text-amber-500 shrink-0" />
                  <span>
                    <strong>Sugestão Inteligente Ativa:</strong> Marcamos automaticamente apenas os relatórios com documentos reais neste mês. Relatórios sem XML não geram páginas em branco no ZIP.
                  </span>
                </div>
                {carregandoDiagnostico && (
                  <span className="flex items-center gap-1 text-[11px] text-indigo-600 font-semibold shrink-0">
                    <Loader2 size={12} className="animate-spin" /> Atualizando...
                  </span>
                )}
              </div>
            )}

            <div className="space-y-3">
              
              {/* Bloco 1: ENTRADAS & SERVIÇOS RECEBIDOS */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* Opção 1: Compras NF-e */}
                <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition select-none ${
                  prefs.relNfeEntrada ? 'bg-indigo-50/50 border-indigo-200' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                }`}>
                  <input
                    type="checkbox"
                    checked={prefs.relNfeEntrada}
                    onChange={e => setPrefs(p => ({ ...p, relNfeEntrada: e.target.checked }))}
                    className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="w-full">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-800 text-xs block">
                        Resumo de Entradas (Compras - NF-e)
                      </span>
                      {diagnostico && (
                        diagnostico.nfe_entradas > 0 ? (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 shrink-0">
                            🟢 {diagnostico.nfe_entradas} XML(s)
                          </span>
                        ) : (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 shrink-0">
                            ⚪ 0 XMLs (Omitido)
                          </span>
                        )
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500 leading-tight block mt-0.5">
                      Número, Data da Nota, Data Entrada, Fornecedor, Cidade/UF, Valor, Chave + Total Geral.
                    </span>
                  </div>
                </label>

                {/* Opção 2: Serviços Recebidos NFS-e */}
                <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition select-none ${
                  prefs.relNfseEntrada ? 'bg-indigo-50/50 border-indigo-200' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                }`}>
                  <input
                    type="checkbox"
                    checked={prefs.relNfseEntrada}
                    onChange={e => setPrefs(p => ({ ...p, relNfseEntrada: e.target.checked }))}
                    className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="w-full">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-800 text-xs block">
                        Resumo de Serviços Recebidos (NFS-e Tomados)
                      </span>
                      {diagnostico && (
                        diagnostico.nfse_entradas > 0 ? (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 shrink-0">
                            🟢 {diagnostico.nfse_entradas} nota(s)
                          </span>
                        ) : (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 shrink-0">
                            ⚪ 0 notas (Omitido)
                          </span>
                        )
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500 leading-tight block mt-0.5">
                      Número, Data Nota, Data Entrada, Prestador, Cidade/UF, Valor, Chave/Código + Total Geral.
                    </span>
                  </div>
                </label>
              </div>

              {/* Toggle: Trazer notas de entrada da SEFAZ para o Hub */}
              <div
                className={`p-3 rounded-xl border transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  prefs.trazerEntradasSefazParaHub
                    ? 'bg-emerald-50/70 border-emerald-300'
                    : 'bg-slate-50/90 border-slate-200'
                }`}
              >
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-800 text-xs">
                      Trazer notas de entrada da SEFAZ para o Hub
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                        prefs.trazerEntradasSefazParaHub
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {prefs.trazerEntradasSefazParaHub
                        ? 'Ativo • SEFAZ DF-e + Ciência automática'
                        : 'Desativado • Apenas Hub / DF-e manual'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-snug mt-1">
                    {prefs.trazerEntradasSefazParaHub
                      ? 'Ao fechar o mês, baixa todas as NF-es destinadas na SEFAZ, dá Ciência da Emissão automaticamente, salva no Hub e inclui no relatório de Entradas.'
                      : 'Não baixa automaticamente da SEFAZ. Usa somente as notas recebidas pelo Hub local ou trazidas manualmente na aba Distribuição de DF-e.'}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(prefs.trazerEntradasSefazParaHub)}
                  onClick={() =>
                    setPrefs(p => {
                      const next = !p.trazerEntradasSefazParaHub
                      return {
                        ...p,
                        trazerEntradasSefazParaHub: next,
                        relNfeEntrada: next ? true : p.relNfeEntrada
                      }
                    })
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-1 ${
                    prefs.trazerEntradasSefazParaHub ? 'bg-emerald-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                      prefs.trazerEntradasSefazParaHub ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Bloco 2: RESUMO DE VENDAS & SAÍDAS EMITIDAS (UNIFICADO / CONSOLIDADO / SEPARADO) */}
              <div className="p-3.5 rounded-xl border border-indigo-200/90 bg-indigo-50/30">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2 pb-2 border-b border-indigo-100">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-indigo-950 uppercase tracking-wider flex items-center gap-1.5">
                      <Package size={14} className="text-indigo-600" />
                      Resumo de Vendas e Saídas Emitidas
                    </span>
                    <span className="text-[11px] text-slate-500 font-medium">
                      (NFC-e, NF-e e NFS-e)
                    </span>
                  </div>
                  {diagnostico && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-900">
                      Total: {(diagnostico.nfce_saidas || 0) + (diagnostico.nfe_saidas || 0) + (diagnostico.nfse_saidas || 0)} nota(s) emitida(s)
                    </span>
                  )}
                </div>

                {/* Seleção dos modelos incluídos no resumo de vendas */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">
                  {/* NFC-e Mod 65 */}
                  <label className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition select-none ${
                    prefs.relNfceSaida ? 'bg-white border-indigo-300 shadow-2xs' : 'bg-slate-50/80 border-slate-200 hover:bg-white'
                  }`}>
                    <input
                      type="checkbox"
                      checked={prefs.relNfceSaida}
                      onChange={e => setPrefs(p => ({ ...p, relNfceSaida: e.target.checked }))}
                      className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500"
                    />
                    <div className="w-full">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-slate-800 text-[11px] block">
                          NFC-e (Mod 65)
                        </span>
                        {diagnostico && (
                          <span className={`text-[9px] font-bold px-1 py-0.2 rounded ${
                            diagnostico.nfce_saidas > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
                          }`}>
                            {diagnostico.nfce_saidas} XML(s)
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-500 block leading-tight mt-0.5">
                        Consumidor / Cupom PDV
                      </span>
                    </div>
                  </label>

                  {/* NF-e Mod 55 */}
                  <label className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition select-none ${
                    prefs.relNfeSaida ? 'bg-white border-indigo-300 shadow-2xs' : 'bg-slate-50/80 border-slate-200 hover:bg-white'
                  }`}>
                    <input
                      type="checkbox"
                      checked={prefs.relNfeSaida}
                      onChange={e => setPrefs(p => ({ ...p, relNfeSaida: e.target.checked }))}
                      className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500"
                    />
                    <div className="w-full">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-slate-800 text-[11px] block">
                          NF-e (Mod 55)
                        </span>
                        {diagnostico && (
                          <span className={`text-[9px] font-bold px-1 py-0.2 rounded ${
                            diagnostico.nfe_saidas > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
                          }`}>
                            {diagnostico.nfe_saidas} XML(s)
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-500 block leading-tight mt-0.5">
                        Mercantil / Grandes Vendas
                      </span>
                    </div>
                  </label>

                  {/* NFS-e Serviços Prestados */}
                  <label className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition select-none ${
                    prefs.relNfseSaida ? 'bg-white border-indigo-300 shadow-2xs' : 'bg-slate-50/80 border-slate-200 hover:bg-white'
                  }`}>
                    <input
                      type="checkbox"
                      checked={prefs.relNfseSaida}
                      onChange={e => setPrefs(p => ({ ...p, relNfseSaida: e.target.checked }))}
                      className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500"
                    />
                    <div className="w-full">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-slate-800 text-[11px] block">
                          NFS-e (Serviços)
                        </span>
                        {diagnostico && (
                          <span className={`text-[9px] font-bold px-1 py-0.2 rounded ${
                            diagnostico.nfse_saidas > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
                          }`}>
                            {diagnostico.nfse_saidas} nota(s)
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-500 block leading-tight mt-0.5">
                        Serviços Emitidos
                      </span>
                    </div>
                  </label>
                </div>

                {/* Seletor de Modo de Agrupamento das Vendas (Separado x Consolidado x Ambos) */}
                <div className="pt-2 border-t border-indigo-100/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="text-[11px] text-slate-700">
                    <span className="font-bold text-indigo-950">Apresentação das Vendas na Contabilidade:</span>
                    <span className="text-slate-500 block sm:inline sm:ml-1">
                      {prefs.agrupamentoSaidas === 'consolidado' && '(Unifica e soma NF-e + NFC-e + NFS-e no mesmo relatório com subtotais por modelo)'}
                      {prefs.agrupamentoSaidas === 'separado' && '(Gera relatórios individuais distintos para cada modelo fiscal)'}
                      {prefs.agrupamentoSaidas === 'ambos' && '(Gera os relatórios separados e também o relatório consolidado unificado)'}
                    </span>
                  </div>

                  <div className="inline-flex rounded-lg border border-indigo-200 bg-white p-0.5 shrink-0 shadow-2xs">
                    <button
                      type="button"
                      onClick={() => setPrefs(p => ({ ...p, agrupamentoSaidas: 'consolidado' }))}
                      className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition cursor-pointer ${
                        prefs.agrupamentoSaidas === 'consolidado'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-indigo-700 hover:bg-indigo-50/50'
                      }`}
                      title="Soma e consolida todas as notas emitidas em um único relatório de faturamento"
                    >
                      Somar (Consolidado)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrefs(p => ({ ...p, agrupamentoSaidas: 'separado' }))}
                      className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition cursor-pointer ${
                        prefs.agrupamentoSaidas === 'separado'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-indigo-700 hover:bg-indigo-50/50'
                      }`}
                      title="Gera um relatório isolado para cada modalidade (NF-e, NFC-e, NFS-e)"
                    >
                      Deixar Separado
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrefs(p => ({ ...p, agrupamentoSaidas: 'ambos' }))}
                      className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition cursor-pointer ${
                        prefs.agrupamentoSaidas === 'ambos'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-indigo-700 hover:bg-indigo-50/50'
                      }`}
                      title="Gera tanto os relatórios separados quanto o relatório consolidado no ZIP"
                    >
                      Ambos
                    </button>
                  </div>
                </div>
              </div>

              {/* Bloco 3: RELATÓRIO DE PRODUTOS MONOFÁSICOS (PIS/COFINS) */}
              <div className={`p-3 rounded-xl border transition ${
                prefs.relMonofasicos ? 'bg-indigo-50/50 border-indigo-200' : 'bg-slate-50 border-slate-200'
              }`}>
                <label className="flex items-start gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={prefs.relMonofasicos}
                    onChange={e => setPrefs(p => ({ ...p, relMonofasicos: e.target.checked }))}
                    className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="w-full">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-800 text-xs block flex items-center gap-1">
                        Relatório de Produtos Monofásicos (PIS/COFINS)
                        <Sparkles size={13} className="text-amber-500" />
                      </span>
                      {diagnostico && (
                        diagnostico.tem_monofasicos ? (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 shrink-0">
                            🟢 Monofásicos identificados
                          </span>
                        ) : (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 shrink-0">
                            ⚪ Sem monofásicos (Omitido)
                          </span>
                        )
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500 leading-tight block mt-0.5">
                      Segregação por NCM e Alíquotas PIS/COFINS (Bebidas, Autopeças, Farmácia) + Somatório para abatimento do DAS.
                    </span>
                  </div>
                </label>
              </div>

              {/* Bloco 4: AUDITORIA DE QUEBRAS DE SEQUÊNCIA (GAPS) */}
              <div className={`p-3.5 rounded-xl border transition ${
                prefs.relQuebraSequencia ? 'border-amber-200/90 bg-amber-50/30' : 'border-slate-200 bg-slate-50'
              }`}>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2 pb-2 border-b border-amber-100">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={prefs.relQuebraSequencia}
                      onChange={e => setPrefs(p => ({ ...p, relQuebraSequencia: e.target.checked }))}
                      className="rounded text-amber-600 focus:ring-amber-500"
                    />
                    <span className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                      <ShieldAlert size={14} className="text-amber-600" />
                      Auditoria de Quebras de Sequência de Numeração (Gaps)
                    </span>
                  </label>
                  {diagnostico && (
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                      (diagnostico.quebras_total || 0) > 0 ? 'bg-amber-100 text-amber-900' : 'bg-slate-200 text-slate-600'
                    }`}>
                      {(diagnostico.quebras_total || 0) > 0
                        ? `⚠️ ${diagnostico.quebras_total} intervalo(s) faltante(s)`
                        : '🟢 Sequência 100% íntegra (0 quebras)'}
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-slate-500 leading-tight mb-2.5">
                  Detecta notas puladas na numeração do emissor fiscal (PDV) antes do fechamento para evitar autuações fiscais.
                </p>

                {prefs.relQuebraSequencia && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
                      {/* NFC-e */}
                      <label className={`flex items-start gap-2.5 p-2 rounded-lg border cursor-pointer transition select-none ${
                        prefs.quebraModelos?.nfce ? 'bg-white border-amber-300 shadow-2xs' : 'bg-slate-50/80 border-slate-200 hover:bg-white'
                      }`}>
                        <input
                          type="checkbox"
                          checked={prefs.quebraModelos?.nfce}
                          onChange={e => setPrefs(p => ({
                            ...p,
                            quebraModelos: { ...(p.quebraModelos || { nfe: true, nfce: true }), nfce: e.target.checked }
                          }))}
                          className="mt-0.5 rounded text-amber-600 focus:ring-amber-500"
                        />
                        <div className="w-full">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-slate-800 text-[11px] block">
                              NFC-e (Mod 65)
                            </span>
                            {diagnostico && (
                              <span className={`text-[9px] font-bold px-1 py-0.2 rounded ${
                                (diagnostico.quebras_nfce || 0) > 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'
                              }`}>
                                {diagnostico.quebras_nfce || 0} quebra(s)
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-500 block leading-tight mt-0.5">
                            Gaps em Cupons PDV
                          </span>
                        </div>
                      </label>

                      {/* NF-e */}
                      <label className={`flex items-start gap-2.5 p-2 rounded-lg border cursor-pointer transition select-none ${
                        prefs.quebraModelos?.nfe ? 'bg-white border-amber-300 shadow-2xs' : 'bg-slate-50/80 border-slate-200 hover:bg-white'
                      }`}>
                        <input
                          type="checkbox"
                          checked={prefs.quebraModelos?.nfe}
                          onChange={e => setPrefs(p => ({
                            ...p,
                            quebraModelos: { ...(p.quebraModelos || { nfe: true, nfce: true }), nfe: e.target.checked }
                          }))}
                          className="mt-0.5 rounded text-amber-600 focus:ring-amber-500"
                        />
                        <div className="w-full">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-slate-800 text-[11px] block">
                              NF-e (Mod 55)
                            </span>
                            {diagnostico && (
                              <span className={`text-[9px] font-bold px-1 py-0.2 rounded ${
                                (diagnostico.quebras_nfe || 0) > 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'
                              }`}>
                                {diagnostico.quebras_nfe || 0} quebra(s)
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-500 block leading-tight mt-0.5">
                            Gaps em Notas Grandes / PJ
                          </span>
                        </div>
                      </label>
                    </div>

                    <div className="pt-2 border-t border-amber-100/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="text-[11px] text-slate-700">
                        <span className="font-bold text-amber-950">Apresentação das Quebras:</span>
                        <span className="text-slate-500 block sm:inline sm:ml-1">
                          {prefs.agrupamentoQuebras === 'consolidado' && '(Unifica as quebras de NF-e e NFC-e no mesmo relatório com coluna de modelo)'}
                          {prefs.agrupamentoQuebras === 'separado' && '(Gera relatórios de quebra distintos para cada modelo fiscal)'}
                          {prefs.agrupamentoQuebras === 'ambos' && '(Gera relatórios separados e também o relatório consolidado unificado)'}
                        </span>
                      </div>

                      <div className="inline-flex rounded-lg border border-amber-200 bg-white p-0.5 shrink-0 shadow-2xs">
                        <button
                          type="button"
                          onClick={() => setPrefs(p => ({ ...p, agrupamentoQuebras: 'consolidado' }))}
                          className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition cursor-pointer ${
                            prefs.agrupamentoQuebras === 'consolidado'
                              ? 'bg-amber-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-amber-700 hover:bg-amber-50/50'
                          }`}
                        >
                          Unificado
                        </button>
                        <button
                          type="button"
                          onClick={() => setPrefs(p => ({ ...p, agrupamentoQuebras: 'separado' }))}
                          className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition cursor-pointer ${
                            prefs.agrupamentoQuebras === 'separado'
                              ? 'bg-amber-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-amber-700 hover:bg-amber-50/50'
                          }`}
                        >
                          Deixar Separado
                        </button>
                        <button
                          type="button"
                          onClick={() => setPrefs(p => ({ ...p, agrupamentoQuebras: 'ambos' }))}
                          className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition cursor-pointer ${
                            prefs.agrupamentoQuebras === 'ambos'
                              ? 'bg-amber-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-amber-700 hover:bg-amber-50/50'
                          }`}
                        >
                          Ambos
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Bloco 5: NOTAS INUTILIZADAS NA SEFAZ */}
              <div className={`p-3.5 rounded-xl border transition ${
                prefs.relNotasInutilizadas ? 'border-emerald-200/90 bg-emerald-50/30' : 'border-slate-200 bg-slate-50'
              }`}>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2 pb-2 border-b border-emerald-100">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={prefs.relNotasInutilizadas}
                      onChange={e => setPrefs(p => ({ ...p, relNotasInutilizadas: e.target.checked }))}
                      className="rounded text-emerald-600 focus:ring-emerald-500"
                    />
                    <span className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                      <FileX size={14} className="text-emerald-600" />
                      Relatório de Notas Inutilizadas na SEFAZ
                    </span>
                  </label>
                  {diagnostico && (
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                      (diagnostico.inutilizadas_total || 0) > 0 ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-200 text-slate-600'
                    }`}>
                      {(diagnostico.inutilizadas_total || 0) > 0
                        ? `🟢 ${diagnostico.inutilizadas_total} faixa(s) homologada(s)`
                        : '⚪ 0 inutilizações no mês'}
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-slate-500 leading-tight mb-2.5">
                  Relação oficial de faixas e números inutilizados homologados pela SEFAZ com número de protocolo para auditoria contábil.
                </p>

                {prefs.relNotasInutilizadas && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
                      {/* NFC-e */}
                      <label className={`flex items-start gap-2.5 p-2 rounded-lg border cursor-pointer transition select-none ${
                        prefs.inutilizadasModelos?.nfce ? 'bg-white border-emerald-300 shadow-2xs' : 'bg-slate-50/80 border-slate-200 hover:bg-white'
                      }`}>
                        <input
                          type="checkbox"
                          checked={prefs.inutilizadasModelos?.nfce}
                          onChange={e => setPrefs(p => ({
                            ...p,
                            inutilizadasModelos: { ...(p.inutilizadasModelos || { nfe: true, nfce: true }), nfce: e.target.checked }
                          }))}
                          className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500"
                        />
                        <div className="w-full">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-slate-800 text-[11px] block">
                              NFC-e (Mod 65)
                            </span>
                            {diagnostico && (
                              <span className={`text-[9px] font-bold px-1 py-0.2 rounded ${
                                (diagnostico.inutilizadas_nfce || 0) > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
                              }`}>
                                {diagnostico.inutilizadas_nfce || 0} faixa(s)
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-500 block leading-tight mt-0.5">
                            Inutilizações de Cupons PDV
                          </span>
                        </div>
                      </label>

                      {/* NF-e */}
                      <label className={`flex items-start gap-2.5 p-2 rounded-lg border cursor-pointer transition select-none ${
                        prefs.inutilizadasModelos?.nfe ? 'bg-white border-emerald-300 shadow-2xs' : 'bg-slate-50/80 border-slate-200 hover:bg-white'
                      }`}>
                        <input
                          type="checkbox"
                          checked={prefs.inutilizadasModelos?.nfe}
                          onChange={e => setPrefs(p => ({
                            ...p,
                            inutilizadasModelos: { ...(p.inutilizadasModelos || { nfe: true, nfce: true }), nfe: e.target.checked }
                          }))}
                          className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500"
                        />
                        <div className="w-full">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-slate-800 text-[11px] block">
                              NF-e (Mod 55)
                            </span>
                            {diagnostico && (
                              <span className={`text-[9px] font-bold px-1 py-0.2 rounded ${
                                (diagnostico.inutilizadas_nfe || 0) > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
                              }`}>
                                {diagnostico.inutilizadas_nfe || 0} faixa(s)
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-500 block leading-tight mt-0.5">
                            Inutilizações de Notas Grandes / PJ
                          </span>
                        </div>
                      </label>
                    </div>

                    <div className="pt-2 border-t border-emerald-100/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="text-[11px] text-slate-700">
                        <span className="font-bold text-emerald-950">Apresentação das Inutilizações:</span>
                        <span className="text-slate-500 block sm:inline sm:ml-1">
                          {prefs.agrupamentoInutilizadas === 'consolidado' && '(Unifica as inutilizações de NF-e e NFC-e no mesmo relatório com coluna de modelo)'}
                          {prefs.agrupamentoInutilizadas === 'separado' && '(Gera relatórios de inutilização distintos para cada modelo fiscal)'}
                          {prefs.agrupamentoInutilizadas === 'ambos' && '(Gera relatórios separados e também o relatório consolidado unificado)'}
                        </span>
                      </div>

                      <div className="inline-flex rounded-lg border border-emerald-200 bg-white p-0.5 shrink-0 shadow-2xs">
                        <button
                          type="button"
                          onClick={() => setPrefs(p => ({ ...p, agrupamentoInutilizadas: 'consolidado' }))}
                          className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition cursor-pointer ${
                            prefs.agrupamentoInutilizadas === 'consolidado'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/50'
                          }`}
                        >
                          Unificado
                        </button>
                        <button
                          type="button"
                          onClick={() => setPrefs(p => ({ ...p, agrupamentoInutilizadas: 'separado' }))}
                          className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition cursor-pointer ${
                            prefs.agrupamentoInutilizadas === 'separado'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/50'
                          }`}
                        >
                          Deixar Separado
                        </button>
                        <button
                          type="button"
                          onClick={() => setPrefs(p => ({ ...p, agrupamentoInutilizadas: 'ambos' }))}
                          className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition cursor-pointer ${
                            prefs.agrupamentoInutilizadas === 'ambos'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/50'
                          }`}
                        >
                          Ambos
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

            </div>
          </div>

          {/* SEÇÃO 2: LOCAL ONDE SALVAR OS RELATÓRIOS NO ZIP */}
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-1.5 mb-2.5">
              <FolderArchive size={15} className="text-indigo-600" />
              2. Local Onde Salvar os Relatórios Dentro do Pacote ZIP
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPrefs(p => ({ ...p, localRelatorios: 'pasta_relatorios' }))}
                className={`p-3.5 rounded-xl border text-left transition flex items-start gap-3 ${
                  prefs.localRelatorios === 'pasta_relatorios'
                    ? 'bg-indigo-50/80 border-indigo-500 ring-1 ring-indigo-500'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className={`p-2 rounded-lg shrink-0 ${
                  prefs.localRelatorios === 'pasta_relatorios' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'
                }`}>
                  <FolderArchive size={18} />
                </div>
                <div>
                  <span className="font-bold text-slate-900 text-xs block">
                    Pasta Central Dedicada (Relatorios/)
                  </span>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Cria uma pasta única <strong className="text-slate-700">Relatorios/</strong> na raiz do ZIP reunindo todos os relatórios emitidos.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setPrefs(p => ({ ...p, localRelatorios: 'pasta_modalidade' }))}
                className={`p-3.5 rounded-xl border text-left transition flex items-start gap-3 ${
                  prefs.localRelatorios === 'pasta_modalidade'
                    ? 'bg-indigo-50/80 border-indigo-500 ring-1 ring-indigo-500'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className={`p-2 rounded-lg shrink-0 ${
                  prefs.localRelatorios === 'pasta_modalidade' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'
                }`}>
                  <FolderSync size={18} />
                </div>
                <div>
                  <span className="font-bold text-slate-900 text-xs block">
                    Na Pasta de Cada Modalidade
                  </span>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Grava cada relatório junto aos XMLs de sua pasta (<code className="text-[10px] bg-slate-100 px-1 py-0.5 rounded">NFE_Saidas</code>, etc.).
                  </p>
                </div>
              </button>
            </div>
          </div>

          {/* SEÇÃO 3: ORDENAÇÃO E FORMATO DE SAÍDA */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            
            {/* Ordenação */}
            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-1.5 mb-2">
                <ArrowUpDown size={14} className="text-indigo-600" />
                3. Organizar Relatórios Por
              </label>
              <select
                value={prefs.ordenacao}
                onChange={e => setPrefs(p => ({ ...p, ordenacao: e.target.value as any }))}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none"
              >
                <option value="data">📅 Por Data / Hora de Emissão</option>
                <option value="numero">🔢 Por Número do Documento</option>
                <option value="contato">🏢 Por Emissor / Fornecedor (Entrada) ou Cliente (Saída)</option>
              </select>
            </div>

            {/* Formatos de Saída */}
            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-1.5 mb-2">
                <Layers size={14} className="text-indigo-600" />
                4. Formatos de Saída dos Relatórios
              </label>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { id: 'pdf', label: 'PDF', icon: FileText, cor: 'text-red-500' },
                  { id: 'xlsx', label: 'XLSX', icon: FileSpreadsheet, cor: 'text-emerald-600' },
                  { id: 'csv', label: 'CSV', icon: FileText, cor: 'text-amber-600' },
                  { id: 'json', label: 'JSON', icon: FileCode, cor: 'text-blue-500' }
                ].map(fmt => {
                  const active = prefs.formatos.includes(fmt.id as any)
                  const Icon = fmt.icon
                  return (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() => toggleFormato(fmt.id as any)}
                      className={`p-2 rounded-xl border text-center transition flex flex-col items-center gap-1 ${
                        active 
                          ? 'bg-indigo-50 border-indigo-400 font-bold text-indigo-900 shadow-xs' 
                          : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                      }`}
                    >
                      <Icon size={16} className={active ? fmt.cor : 'text-slate-400'} />
                      <span className="text-[11px]">{fmt.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

          </div>

          {/* SEÇÃO 4: CONFIGURAÇÃO DE PRODUTOS MONOFÁSICOS */}
          {prefs.relMonofasicos && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <Sparkles size={14} className="text-amber-500" />
                  Opções do Relatório de Produtos Monofásicos
                </span>
                <span className="text-[10px] bg-amber-100 text-amber-800 font-bold px-2 py-0.5 rounded-full">
                  PIS & COFINS Monofásicos
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Escopo */}
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Escopo de Produtos:
                  </label>
                  <select
                    value={prefs.monofasicosEscopo}
                    onChange={e => setPrefs(p => ({ ...p, monofasicosEscopo: e.target.value as any }))}
                    className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-800 font-medium focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="apenas_monofasicos">Apenas Produtos Monofásicos (PIS/COFINS)</option>
                    <option value="todos_produtos">Gerar com Todos os Produtos Comercializados</option>
                  </select>
                </div>

                {/* Tipo de visualização */}
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Modelo de Apresentação:
                  </label>
                  <select
                    value={prefs.monofasicosTipo}
                    onChange={e => setPrefs(p => ({ ...p, monofasicosTipo: e.target.value as any }))}
                    className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-800 font-medium focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="detalhado">Detalhado (Nota, Data/Hora, Produto, NCM, Alíquota, Qtd, Total)</option>
                    <option value="agrupado">Agrupado / Sintético (Qtd Total, Produto, NCM, PIS/COFINS, Valor)</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* SEÇÃO 5: CONFIGURAÇÕES DE ENVIO VIA WHATSAPP & E-MAIL (FUNÇÕES 1 E 2) */}
          <div className="p-4 bg-gradient-to-br from-indigo-50/70 via-white to-slate-50 border border-indigo-200/80 rounded-2xl space-y-3.5 shadow-xs">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={prefs.envioAutomaticoAtivo}
                  onChange={e => setPrefs(p => ({ ...p, envioAutomaticoAtivo: e.target.checked }))}
                  className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                />
                <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5 uppercase tracking-wider">
                  <Send size={14} className="text-indigo-600" />
                  Enviar automaticamente o fechamento todo mês (Função 2)
                </span>
              </label>

              <span className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border transition ${
                prefs.envioAutomaticoAtivo 
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300' 
                  : 'bg-slate-100 text-slate-500 border-slate-200'
              }`}>
                {prefs.envioAutomaticoAtivo ? 'Agendamento Habilitado' : 'Agendamento Desabilitado'}
              </span>
            </div>

            <p className="text-[11px] text-slate-500 leading-tight">
              O sistema consolida os XMLs e relatórios fiscais do mês anterior e transmite automaticamente pelo WhatsApp e E-mail (propagando alterações nos dois sentidos com o cadastro do cliente).
            </p>

            {destinatariosCadastrados?.sem_conexao_fiscal && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-start gap-2">
                <AlertTriangle size={15} className="text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="block text-amber-950">Cliente marcado como &quot;Sem Conexão Fiscal&quot;</strong>
                  <span>
                    O envio de fechamentos contábeis (WhatsApp e E-mail) e os avisos fiscais estão bloqueados no cadastro desta empresa. Desmarque a opção &quot;Sem Conexão Fiscal&quot; no cadastro do cliente para liberar os disparos.
                  </span>
                </div>
              </div>
            )}

            {/* SELEÇÃO DE DESTINATÁRIOS: CONTABILIDADE E/OU PRÓPRIOS DO CLIENTE */}
            <div className="p-3 bg-white/90 border border-indigo-100 rounded-xl space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                  <Building2 size={13} className="text-indigo-600" />
                  Destinatários do Fechamento Contábil
                </span>
                {clienteId && (
                  <Link
                    href={`/dashboard/clientes/${clienteId}/editar`}
                    className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-1"
                  >
                    <span>Gerenciar múltiplos contatos no Cliente</span>
                    <ExternalLink size={11} />
                  </Link>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <label className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer transition ${
                  usarContabilidadeDash ? 'bg-indigo-50/70 border-indigo-300' : 'bg-slate-50/70 border-slate-200'
                }`}>
                  <input
                    type="checkbox"
                    checked={usarContabilidadeDash}
                    onChange={e => setUsarContabilidadeDash(e.target.checked)}
                    className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                  />
                  <div className="text-xs min-w-0">
                    <div className="font-bold text-slate-800 flex items-center gap-1">
                      <Building2 size={12} className="text-indigo-600 shrink-0" />
                      <span>Contatos da Contabilidade</span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      {destinatariosCadastrados?.contabilidade_nome
                        ? `${destinatariosCadastrados.contabilidade_nome} (${destinatariosCadastrados.contatos_contabilidade?.length || 0} contato(s))`
                        : 'Nenhuma contabilidade vinculada'}
                    </p>
                  </div>
                </label>

                <label className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer transition ${
                  usarPropriosDash ? 'bg-emerald-50/70 border-emerald-300' : 'bg-slate-50/70 border-slate-200'
                }`}>
                  <input
                    type="checkbox"
                    checked={usarPropriosDash}
                    onChange={e => setUsarPropriosDash(e.target.checked)}
                    className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer"
                  />
                  <div className="text-xs min-w-0">
                    <div className="font-bold text-slate-800 flex items-center gap-1">
                      <Users size={12} className="text-emerald-600 shrink-0" />
                      <span>Contatos Próprios / Diferentes</span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      {(destinatariosCadastrados?.contatos_proprios?.length || 0) > 0
                        ? `${destinatariosCadastrados?.contatos_proprios?.length} contato(s) próprios no cadastro`
                        : 'Use os campos abaixo para definir'}
                    </p>
                  </div>
                </label>
              </div>

              {/* Prévia dos contatos herdados da Contabilidade e Próprios quando ativos */}
              {usarContabilidadeDash && destinatariosCadastrados?.contatos_contabilidade && destinatariosCadastrados.contatos_contabilidade.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {destinatariosCadastrados.contatos_contabilidade.map((cc, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-900 border border-indigo-200 text-[10px] font-semibold"
                    >
                      <strong>{cc.nome}</strong>
                      {cc.whatsapp ? `• ${formatarWhatsappFechamentoVisual(cc.whatsapp)}` : ''}
                      {cc.email ? `• ${cc.email}` : ''}
                      <span className="text-indigo-600 font-bold">(Dia {cc.dia_envio})</span>
                    </span>
                  ))}
                </div>
              )}

              {usarPropriosDash && destinatariosCadastrados?.contatos_proprios && destinatariosCadastrados.contatos_proprios.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {destinatariosCadastrados.contatos_proprios.map((cp, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-900 border border-emerald-200 text-[10px] font-semibold"
                    >
                      <strong>{cp.nome}</strong>
                      {cp.whatsapp ? `• ${formatarWhatsappFechamentoVisual(cp.whatsapp)}` : ''}
                      {cp.email ? `• ${cp.email}` : ''}
                      <span className="text-emerald-700 font-bold">(Dia {cp.dia_envio})</span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Campos de Contato e Dia (Exibidos sempre para permitir configurar tanto o envio imediato quanto o agendado) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-indigo-100/70">
              {/* Dia do mês */}
              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  Dia do Fechamento Automático:
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min={1}
                    max={31}
                    disabled={!prefs.envioAutomaticoAtivo}
                    placeholder="Ex: 5"
                    value={prefs.envioDiaMes || ''}
                    onChange={e => setPrefs(p => ({ ...p, envioDiaMes: e.target.value }))}
                    className="w-full bg-white border border-slate-300 disabled:bg-slate-100 disabled:text-slate-400 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                  />
                  <span className="absolute right-3 top-2 text-[10px] text-slate-400 font-bold uppercase">
                    todo dia às 09h
                  </span>
                </div>
                <span className="text-[10px] text-slate-500 block mt-1">
                  Disparo automático às 09:00 (Brasília) • 20s entre mensagens
                </span>
              </div>

              {/* WhatsApp */}
              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  WhatsApp (sem o +55):
                </label>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Ex: 37999998888"
                    value={prefs.envioWhatsapp || ''}
                    onChange={e => {
                      const clean = e.target.value.replace(/\D/g, '').slice(0, 13)
                      setPrefs(p => ({ ...p, envioWhatsapp: clean }))
                      if (clean.length >= 10) setUsarPropriosDash(true)
                    }}
                    className="w-full bg-white border border-slate-300 rounded-xl pl-8 pr-3 py-2 text-xs font-mono font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                  />
                  <Phone size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
                </div>
              </div>

              {/* E-mail */}
              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  E-mail de Destino:
                </label>
                <div className="relative">
                  <input
                    type="email"
                    placeholder="Ex: fiscal@empresa.com.br"
                    value={prefs.envioEmail || ''}
                    onChange={e => setPrefs(p => ({ ...p, envioEmail: e.target.value.toLowerCase() }))}
                    onBlur={e => setPrefs(p => ({ ...p, envioEmail: (p.envioEmail || '').trim().toLowerCase() }))}
                    autoCapitalize="none"
                    spellCheck={false}
                    className="w-full bg-white border border-slate-300 rounded-xl pl-8 pr-3 py-2 text-xs font-medium text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none lowercase"
                  />
                  <Mail size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
                </div>
              </div>
            </div>

            {/* Checkboxes para disparo imediato na geração deste fechamento (WhatsApp e E-mail) */}
            <div className="pt-2 border-t border-indigo-100/70 space-y-2">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={Boolean(prefs.dispararWhatsappAoGerar)}
                  onChange={e => setPrefs(p => ({ ...p, dispararWhatsappAoGerar: e.target.checked }))}
                  className="rounded text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer"
                />
                <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Phone size={13} className="text-emerald-600" />
                  <strong>Disparar resumo via WhatsApp imediatamente</strong> ao gerar este fechamento
                </span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={Boolean(prefs.dispararEmailAoGerar)}
                  onChange={e => setPrefs(p => ({ ...p, dispararEmailAoGerar: e.target.checked }))}
                  className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                />
                <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Mail size={13} className="text-indigo-600" />
                  <strong>Disparar resumo por E-mail imediatamente</strong> ao gerar este fechamento
                </span>
              </label>
            </div>
          </div>

          {/* AVISO DA REGRA DE OURO: SEM PASTAS VAZIAS */}
          <div className="flex items-center gap-2 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-[11px]">
            <ShieldCheck size={16} className="text-emerald-600 shrink-0" />
            <span>
              <strong>Garantia de Pastas Limpas:</strong> As pastas de cada modalidade (<code className="font-semibold text-emerald-950">NFE_Entradas</code>, <code className="font-semibold text-emerald-950">NFCE_Saidas</code>, etc.) só serão criadas se existirem arquivos XML emitidos na competência, evitando qualquer pasta vazia no ZIP.
            </span>
          </div>

        </div>

        {/* RODAPÉ DO MODAL COM BOTÕES DE AÇÃO */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3">
          
          {/* Botão Salvar Padrão */}
          <button
            type="button"
            onClick={handleSalvarParaSempre}
            className={`px-4 py-2.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs ${
              salvoSucesso
                ? 'bg-emerald-600 text-white shadow-sm ring-2 ring-emerald-200'
                : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {salvoSucesso ? <CheckCircle2 size={15} /> : <Bookmark size={15} />}
            {salvoSucesso ? mensagemSucesso : 'Salvar Padrão'}
          </button>

          {/* Botões Recolher e Gerar Fechamento */}
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={processando || enviandoWhatsapp}
              className="flex-1 sm:flex-initial px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-100 transition disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              <ChevronUp size={15} />
              Recolher Sanfona
            </button>

            <button
              type="button"
              onClick={() => handleExecutarFechamento()}
              disabled={processando || enviandoWhatsapp}
              className="flex-1 sm:flex-initial px-5 py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white rounded-xl text-xs font-black shadow-md hover:shadow-lg transition flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {processando && modoGeracao !== 'whatsapp' ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  Gerando Fechamento...
                </>
              ) : (
                <>
                  <Download size={15} />
                  Gerar e Baixar Fechamento ZIP
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleExecutarFechamento({ enviarWhatsapp: true })}
              disabled={processando || enviandoWhatsapp}
              className="flex-1 sm:flex-initial px-5 py-2.5 bg-[#25D366] hover:bg-[#1ebe5d] text-white rounded-xl text-xs font-black shadow-md shadow-emerald-600/20 hover:shadow-lg transition flex items-center justify-center gap-2 disabled:opacity-50"
              title="Gera o arquivo ZIP completo e envia imediatamente (Resumo + ZIP) via WhatsApp"
            >
              {(processando && modoGeracao === 'whatsapp') || enviandoWhatsapp ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  Gerando e Enviando...
                </>
              ) : (
                <>
                  <MessageCircle size={15} />
                  Gerar ZIP e Enviar
                </>
              )}
            </button>
          </div>

        </div>

      {/* MODAL DE ERRO CENTRALIZADO (PADRÃO UI/UX HUB PARATECH) */}
      {erroModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl border border-rose-200 w-full max-w-md p-6 text-center animate-in zoom-in-95 duration-200">
            <div className="w-16 h-16 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center mx-auto mb-4 ring-8 ring-rose-50 shadow-inner">
              <AlertTriangle size={32} />
            </div>
            
            <h3 className="text-lg font-black text-slate-900 tracking-tight">
              Falha no Fechamento Fiscal
            </h3>
            
            <div className="mt-3.5 p-3.5 bg-rose-50/80 border border-rose-200/80 rounded-2xl text-left">
              <p className="text-xs text-rose-900 font-semibold leading-relaxed break-words">
                {erroModal}
              </p>
            </div>

            <p className="text-[11px] text-slate-500 mt-3">
              Verifique a conexão ou os parâmetros da empresa e tente novamente.
            </p>

            <div className="mt-5">
              <button
                type="button"
                onClick={() => setErroModal(null)}
                className="w-full py-2.5 px-4 bg-gradient-to-r from-rose-600 to-red-700 hover:from-rose-700 hover:to-red-800 text-white rounded-xl text-xs font-black shadow-md hover:shadow-lg transition"
              >
                Entendido / Fechar Alerta
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
