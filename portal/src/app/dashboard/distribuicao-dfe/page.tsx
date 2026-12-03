'use client'

import { useState, useEffect, useMemo, useRef } from 'react'
import { 
  Inbox, Search, Download, FileText, CheckCircle2, AlertTriangle, 
  RefreshCw, Archive, Calendar, Building2, CheckSquare, Square, 
  Trash2, ExternalLink, Copy, Check, FileDown, Layers, ShieldCheck,
  Eye, FolderArchive, ArrowRight, Zap, Filter, Clock, Timer, Database,
  Sparkles, Play, Pause, CheckCircle, XCircle
} from 'lucide-react'
import toast from 'react-hot-toast'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { createClient } from '@/utils/supabase/client'
import { formatarCnpjCpf } from '@/utils/cnpjAlfanumerico'
import ResizableSortableTh from '@/components/ui/ResizableSortableTh'
import { useTableFeatures } from '@/hooks/useTableFeatures'
import { useGlobalClient } from '@/components/GlobalClientContext'

interface Cliente {
  id: string
  razao_social: string
  nome_fantasia?: string
  cnpj: string
  uf: string
  certificado_url?: string
}

interface InfoSincronizacaoNsu {
  ultimoNsuConsultado: string
  maxNsuSefaz: string
  statusSefaz: string
  motivoSefaz: string
  totalBaixadosUltimaConsulta: number
  dataUltimaConsulta: string
  emConsumoIndevido: boolean
  liberadoEm?: string
  minutosRestantes?: number
  segundosRestantes?: number
  empresaCnpj?: string
  nsuDivergenteExterno?: boolean
  nsuEnviadoAnterior?: string
  filaEsgotadaRecente?: boolean
}

interface DfeNotaItem {
  id: string
  chave: string
  numero: string
  serie: string
  emitente_cnpj: string
  emitente_nome: string
  emitente_ie?: string
  destinatario_cnpj?: string
  valor: number
  data_emissao: string
  tipo_documento: string
  situacao_nfe: 'AUTORIZADA' | 'CANCELADA' | 'DENEGADA'
  manifestacao_status: 'SEM_MANIFESTACAO' | 'CIENCIA' | 'CONFIRMADA' | 'DESCONHECIDA' | 'NAO_REALIZADA'
  protocolo?: string
  tem_xml: boolean
  storage_path?: string
  origem: 'sefaz_dfe' | 'nfe_entradas'
}

interface ConsultaSalvaItem {
  id: string
  cliente_id: string
  competencia: string
  total_notas: number
  valor_total: number
  dados_notas: DfeNotaItem[]
  usuario_responsavel?: string
  observacoes?: string
  created_at: string
  clientes?: {
    razao_social: string
    cnpj: string
  }
}

export default function DistribuicaoDfePage() {
  const supabase = createClient()
  const { 
    userRole, 
    clientes: clientesGlobais, 
    selectedClienteId: globalClienteId, 
    loadingClientes: loadingClientesGlobais 
  } = useGlobalClient()
  const [abaAtiva, setAbaAtiva] = useState<'analise' | 'salvas'>('analise')
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [loadingClientes, setLoadingClientes] = useState(true)
  const [selectedClienteId, setSelectedClienteId] = useState<string>(() => {
    if (globalClienteId) return globalClienteId
    if (typeof window !== 'undefined') {
      return localStorage.getItem('hub_paratech_global_cliente') || ''
    }
    return ''
  })

  // Sincroniza sempre que o cliente ativo global mudar
  useEffect(() => {
    if (globalClienteId) {
      setSelectedClienteId(globalClienteId)
    }
  }, [globalClienteId])
  
  // Mês de Competência padrão (mês atual YYYY-MM)
  const [competencia, setCompetencia] = useState<string>(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })

  // Consulta ao vivo na SEFAZ
  const [consultarAoVivo, setConsultarAoVivo] = useState(true)
  const [loadingConsulta, setLoadingConsulta] = useState(false)
  const [notas, setNotas] = useState<DfeNotaItem[]>([])
  const [selectedChaves, setSelectedChaves] = useState<string[]>([])
  const [chaveCopiada, setChaveCopiada] = useState<string | null>(null)
  const [avisoSefaz, setAvisoSefaz] = useState<string | null>(null)
  const [competenciasDisponiveis, setCompetenciasDisponiveis] = useState<string[]>([])
  const [manifestando, setManifestando] = useState(false)
  const [infoSincronizacao, setInfoSincronizacao] = useState<InfoSincronizacaoNsu | null>(null)

  // Resumo da Consulta
  const [resumo, setResumo] = useState({
    totalNotas: 0,
    valorTotal: 0,
    autorizadas: 0,
    canceladas: 0,
    comXml: 0,
    semManifestacao: 0
  })

  // Filtros Locais da Tabela
  const [filtroSituacao, setFiltroSituacao] = useState<'todas' | 'AUTORIZADA' | 'CANCELADA'>('todas')
  const [termoBusca, setTermoBusca] = useState('')

  // Consultas Salvas
  const [consultasSalvas, setConsultasSalvas] = useState<ConsultaSalvaItem[]>([])
  const [loadingSalvas, setLoadingSalvas] = useState(false)
  const [modalSalvarOpen, setModalSalvarOpen] = useState(false)
  const [observacaoSalvar, setObservacaoSalvar] = useState('')
  const [salvandoConsulta, setSalvandoConsulta] = useState(false)

  // Menu de Exportação de Relatórios da Distribuição DF-e (Excel, PDF, CSV)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const exportMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setExportMenuOpen(false)
      }
    }
    if (exportMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [exportMenuOpen])

  // Estados do recurso "Trazer XMLs para o Hub" (Guia Entradas)
  const [modalTrazerHubOpen, setModalTrazerHubOpen] = useState(false)
  const [processandoTrazerHub, setProcessandoTrazerHub] = useState(false)
  const [cancelarTrazerHub, setCancelarTrazerHub] = useState(false)
  const cancelarRef = useRef(false)
  const logContainerRef = useRef<HTMLDivElement>(null)
  const [notasAlvoTrazerHub, setNotasAlvoTrazerHub] = useState<DfeNotaItem[]>([])
  const [progressoTrazerHub, setProgressoTrazerHub] = useState({
    total: 0,
    atual: 0,
    sucesso: 0,
    manifestadas: 0,
    porcentagem: 0,
    etapa: 'Pronto para iniciar',
    notaAtual: null as DfeNotaItem | null
  })
  const [tempoTrazerHub, setTempoTrazerHub] = useState({
    decorridoSegundos: 0,
    restanteSegundos: null as number | null
  })
  const [logTrazerHub, setLogTrazerHub] = useState<Array<{
    chave: string
    numero?: string
    fornecedor?: string
    valor?: number
    status: 'sucesso' | 'erro' | 'aviso'
    motivo?: string
    valorMonofasico?: number
    hora: string
  }>>([])
  const [resumoFinalTrazerHub, setResumoFinalTrazerHub] = useState<{
    concluido: boolean
    totalProcessadas: number
    totalSucesso: number
    totalManifestadas: number
    valorTotal: number
    totalMonofasicos: number
    tempoTotalFormatado: string
  } | null>(null)

  // Auto-scroll para o final do log de atividades
  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight
    }
  }, [logTrazerHub])

  // Sincronização com o Filtro Global do Topo
  useEffect(() => {
    const handleGlobalChange = (e: any) => {
      const newId = e.detail?.clienteId
      if (newId && clientes.some(c => c.id === newId)) {
        setSelectedClienteId(newId)
      }
    }
    window.addEventListener('hub_global_cliente_changed', handleGlobalChange)
    return () => window.removeEventListener('hub_global_cliente_changed', handleGlobalChange)
  }, [clientes])

  const handleSelectCliente = (id: string) => {
    setSelectedClienteId(id)
    if (typeof window !== 'undefined') {
      if (id) {
        localStorage.setItem('hub_paratech_global_cliente', id)
      } else {
        localStorage.removeItem('hub_paratech_global_cliente')
      }
      window.dispatchEvent(new CustomEvent('hub_global_cliente_changed', { detail: { clienteId: id } }))
    }
  }

  // Sincronização estrita com a lista de clientes permitidos do GlobalClientContext
  useEffect(() => {
    if (clientesGlobais && clientesGlobais.length > 0) {
      setClientes(clientesGlobais as any[])
      setLoadingClientes(false)
      if (globalClienteId && clientesGlobais.some(c => c.id === globalClienteId)) {
        setSelectedClienteId(globalClienteId)
      } else if (userRole === 'cliente') {
        setSelectedClienteId(clientesGlobais[0].id)
      } else if (!selectedClienteId || !clientesGlobais.some(c => c.id === selectedClienteId)) {
        setSelectedClienteId(clientesGlobais[0].id)
      }
    } else if (!loadingClientesGlobais) {
      setClientes([])
      setSelectedClienteId('')
      setLoadingClientes(false)
    }
  }, [clientesGlobais, globalClienteId, userRole, loadingClientesGlobais])

  // Carrega histórico de consultas salvas
  const carregarConsultasSalvas = async () => {
    setLoadingSalvas(true)
    try {
      const url = selectedClienteId 
        ? `/api/sefaz/distribuicao-dfe/historico?cliente_id=${selectedClienteId}`
        : '/api/sefaz/distribuicao-dfe/historico'
      const res = await fetch(url)
      const data = await res.json()
      if (data.success) {
        setConsultasSalvas(data.consultas || [])
      }
    } catch (err) {
      console.warn('Erro ao carregar consultas salvas:', err)
    } finally {
      setLoadingSalvas(false)
    }
  }

  useEffect(() => {
    if (abaAtiva === 'salvas') {
      carregarConsultasSalvas()
    }
  }, [abaAtiva, selectedClienteId])

  const clienteAtual = useMemo(() => {
    return clientes.find(c => c.id === selectedClienteId)
  }, [clientes, selectedClienteId])

  // Ação: Analisar / Consultar Notas Destinadas
  const handleAnalisar = async (compOverride?: string, aoVivoParam?: boolean) => {
    if (!selectedClienteId) {
      toast.error('Selecione uma empresa para analisar.')
      return
    }

    const compParaConsultar = compOverride !== undefined ? compOverride : competencia
    const isLive = aoVivoParam !== undefined ? aoVivoParam : consultarAoVivo
    setLoadingConsulta(true)
    setSelectedChaves([])
    setAvisoSefaz(null)
    const toastId = isLive ? toast.loading('Consultando notas emitidas contra o CNPJ na SEFAZ...') : undefined

    try {
      const res = await fetch('/api/sefaz/distribuicao-dfe/consultar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cliente_id: selectedClienteId,
          competencia: compParaConsultar === 'todas' ? '' : compParaConsultar,
          ao_vivo: isLive
        })
      })

      const data = await res.json()

      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Falha ao consultar distribuição de DF-e.')
      }

      setNotas(data.notas || [])
      if (data.competenciasDisponiveis) {
        setCompetenciasDisponiveis(data.competenciasDisponiveis)
      }
      setResumo(data.resumo || {
        totalNotas: 0,
        valorTotal: 0,
        autorizadas: 0,
        canceladas: 0,
        comXml: 0,
        semManifestacao: 0
      })

      setInfoSincronizacao(data.infoSincronizacao || null)

      if (data.aviso) {
        setAvisoSefaz(data.aviso)
      }

      if (toastId) {
        toast.success(
          data.notas?.length > 0 
            ? `Análise concluída: ${data.notas.length} notas fiscais localizadas!` 
            : (data.aviso || 'Nenhuma nota localizada para esta competência.'),
          { id: toastId }
        )
      }
    } catch (err: any) {
      if (toastId) {
        toast.error('Erro na análise: ' + (err.message || ''), { id: toastId })
      }
    } finally {
      setLoadingConsulta(false)
    }
  }

  // Cronômetro para atualizar tempo restante da trava de 1h da SEFAZ
  useEffect(() => {
    if (!infoSincronizacao?.liberadoEm) return
    const interval = setInterval(() => {
      const agora = Date.now()
      const liberadoMs = new Date(infoSincronizacao.liberadoEm!).getTime()
      const segs = Math.max(0, Math.ceil((liberadoMs - agora) / 1000))
      const mins = Math.ceil(segs / 60)
      if (segs <= 0) {
        setInfoSincronizacao(prev => prev ? { ...prev, emConsumoIndevido: false, minutosRestantes: 0, segundosRestantes: 0 } : null)
      } else {
        setInfoSincronizacao(prev => prev ? { ...prev, minutosRestantes: mins, segundosRestantes: segs } : null)
      }
    }, 1000)
    return () => clearInterval(interval)
  }, [infoSincronizacao?.liberadoEm])

  // Carrega notas salvas no banco imediatamente ao trocar de cliente (limpando trava/estado da empresa anterior)
  useEffect(() => {
    setInfoSincronizacao(null)
    setAvisoSefaz(null)
    setNotas([])
    if (selectedClienteId) {
      handleAnalisar(competencia, false)
    }
  }, [selectedClienteId])

  // Filtragem local das notas
  const notasFiltradas = useMemo(() => {
    return notas.filter(nota => {
      if (filtroSituacao !== 'todas' && nota.situacao_nfe !== filtroSituacao) {
        return false
      }
      if (termoBusca) {
        const termo = termoBusca.toLowerCase().trim()
        const matchChave = nota.chave.toLowerCase().includes(termo)
        const matchNum = nota.numero.includes(termo)
        const matchEmit = nota.emitente_nome.toLowerCase().includes(termo)
        const matchCnpj = nota.emitente_cnpj.includes(termo)
        return matchChave || matchNum || matchEmit || matchCnpj
      }
      return true
    })
  }, [notas, filtroSituacao, termoBusca])

  // Hook de Ordenação Inteligente e Redimensionamento de Colunas
  const {
    sortedData: notasDestinadasOrdenadas,
    sortKey,
    sortDirection,
    handleSort,
    columnWidths,
    handleResizeColumn
  } = useTableFeatures({
    data: notasFiltradas,
    tableId: 'distribuicao_dfe',
    defaultSortKey: 'numero',
    defaultSortDirection: 'desc',
    initialWidths: {
      select: 50,
      doc: 280,
      fornecedor: 280,
      emissao: 130,
      valor: 130,
      situacao: 140,
      manifestacao: 150,
      acoes: 140
    },
    customExtractors: {
      numero: (n: any) => Number(String(n.numero || '0').replace(/\D/g, '')),
      fornecedor: (n: any) => n.emitente_nome || n.emitente_cnpj || '',
      emissao: (n: any) => n.data_emissao || '',
      valor: (n: any) => Number(n.valor || 0),
      situacao: (n: any) => n.situacao_nfe || '',
      manifestacao: (n: any) => n.tipo_manifestacao || ''
    }
  })

  // Copiar chave de acesso
  const handleCopiarChave = (chave: string) => {
    navigator.clipboard.writeText(chave)
    setChaveCopiada(chave)
    toast.success('Chave de acesso copiada!')
    setTimeout(() => setChaveCopiada(null), 2000)
  }

  // Seleção em Lote
  const handleSelectAll = () => {
    if (selectedChaves.length === notasFiltradas.length) {
      setSelectedChaves([])
    } else {
      setSelectedChaves(notasFiltradas.map(n => n.chave))
    }
  }

  const handleToggleSelect = (chave: string) => {
    setSelectedChaves(prev => 
      prev.includes(chave) ? prev.filter(c => c !== chave) : [...prev, chave]
    )
  }

  // Ação: Download de XML Individual
  const handleBaixarXmlIndividual = (nota: DfeNotaItem) => {
    const url = `/api/notas-fiscais/download-xml?tabela=${nota.origem === 'nfe_entradas' ? 'nfe_entradas' : 'dfe_notas_destinadas'}&id=${nota.id}`
    window.open(url, '_blank')
  }

  // Ação: Gerar / Baixar DANFE Individual
  const handleGerarDanfeIndividual = (nota: DfeNotaItem) => {
    const url = `/api/notas-fiscais/danfe?tabela=${nota.origem === 'nfe_entradas' ? 'nfe_entradas' : 'dfe_notas_destinadas'}&id=${nota.id}`
    window.open(url, '_blank')
  }

  // Ação em Lote: Download de XMLs Selecionados em ZIP
  const handleDownloadZipLote = async () => {
    const selecionadas = notas.filter(n => selectedChaves.includes(n.chave))
    if (selecionadas.length === 0) {
      toast.error('Nenhuma nota selecionada.')
      return
    }

    const toastId = toast.loading(`Compactando ${selecionadas.length} arquivos XML em lote...`)
    try {
      const zip = new JSZip()
      let baixadas = 0

      for (const n of selecionadas) {
        try {
          const res = await fetch(`/api/notas-fiscais/download-xml?tabela=${n.origem === 'nfe_entradas' ? 'nfe_entradas' : 'dfe_notas_destinadas'}&id=${n.id}`)
          if (res.ok) {
            const xmlBlob = await res.blob()
            zip.file(`${n.chave || n.numero}.xml`, xmlBlob)
            baixadas++
          }
        } catch (e) {
          console.warn('Erro ao obter XML da nota:', n.chave, e)
        }
      }

      if (baixadas === 0) {
        throw new Error('Não foi possível obter o XML das notas selecionadas.')
      }

      const content = await zip.generateAsync({ type: 'blob' })
      const url = window.URL.createObjectURL(content)
      const a = document.createElement('a')
      a.href = url
      const nomeCliente = clienteAtual?.razao_social ? clienteAtual.razao_social.replace(/[^a-zA-Z0-9]/g, '_') : 'Notas'
      a.download = `Notas_Destinadas_${nomeCliente}_${competencia}.zip`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      document.body.removeChild(a)

      toast.success(`Pacote ZIP gerado com sucesso (${baixadas} notas de compras)!`, { id: toastId })
    } catch (err: any) {
      toast.error('Erro ao gerar pacote ZIP: ' + (err.message || ''), { id: toastId })
    }
  }

  // Ação: Manifestação do Destinatário (Ciência da Emissão)
  const handleManifestarCiencia = async (chavesParaManifestar: string[]) => {
    if (!selectedClienteId) {
      toast.error('Selecione uma empresa.')
      return
    }
    if (!clienteAtual?.certificado_url) {
      toast.error('A empresa selecionada não possui Certificado Digital A1 cadastrado para assinar a manifestação na SEFAZ.')
      return
    }
    if (chavesParaManifestar.length === 0) {
      toast.error('Nenhuma nota fiscal selecionada para manifestar.')
      return
    }

    setManifestando(true)
    const toastId = toast.loading(`Registrando Ciência da Emissão para ${chavesParaManifestar.length} nota(s) na SEFAZ...`)
    try {
      const res = await fetch('/api/sefaz/distribuicao-dfe/manifestar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cliente_id: selectedClienteId,
          chaves: chavesParaManifestar,
          tipo_evento: '210210' // Ciência da Emissão
        })
      })

      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Falha ao registrar manifestação na SEFAZ.')
      }

      toast.success(
        `Ciência registrada na SEFAZ com sucesso! ${data.totalManifestadas} nota(s) atualizadas e ${data.totalComXmlLiberado} XML(s) liberados.`,
        { id: toastId }
      )

      // Atualiza a listagem local para refletir o status
      await handleAnalisar(competencia, false)
    } catch (err: any) {
      toast.error('Erro ao manifestar: ' + (err.message || ''), { id: toastId })
    } finally {
      setManifestando(false)
    }
  }

  // Ação: Abrir Modal "Trazer XMLs para o Hub"
  const handleAbrirModalTrazerHub = (apenasSelecionadas: boolean = false) => {
    if (!selectedClienteId) {
      toast.error('Selecione uma empresa.')
      return
    }

    const listaAlvo = apenasSelecionadas
      ? notas.filter(n => selectedChaves.includes(n.chave))
      : (notasFiltradas.length > 0 ? notasFiltradas : notas)

    if (listaAlvo.length === 0) {
      toast.error('Nenhuma nota fiscal encontrada para trazer para o Hub.')
      return
    }

    setNotasAlvoTrazerHub(listaAlvo)
    setProgressoTrazerHub({
      total: listaAlvo.length,
      atual: 0,
      sucesso: 0,
      manifestadas: 0,
      porcentagem: 0,
      etapa: 'Pronto para iniciar a importação',
      notaAtual: null
    })
    setTempoTrazerHub({ decorridoSegundos: 0, restanteSegundos: null })
    setLogTrazerHub([])
    setResumoFinalTrazerHub(null)
    setCancelarTrazerHub(false)
    cancelarRef.current = false
    setModalTrazerHubOpen(true)
  }

  // Formata segundos em MM:SS
  const formatarTempoMmSs = (segundos: number | null | undefined): string => {
    if (segundos === null || segundos === undefined || isNaN(segundos)) return '--:--'
    const m = Math.floor(segundos / 60)
    const s = segundos % 60
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }

  // Helper para formatar data e hora
  const formatarDataHora = (iso?: string): string => {
    if (!iso) return '—'
    try {
      const d = new Date(iso)
      return d.toLocaleDateString('pt-BR')
    } catch {
      return iso
    }
  }

  // Ação: Exportar Relatório de Notas Fiscais Destinadas (Distribuição de DF-e)
  const handleExportarDfe = (formato: 'xlsx' | 'pdf' | 'csv') => {
    const listaAlvo = selectedChaves.length > 0
      ? notas.filter(n => selectedChaves.includes(n.chave))
      : (notasFiltradas.length > 0 ? notasFiltradas : notas)

    if (listaAlvo.length === 0) {
      toast.error('Nenhuma nota fiscal encontrada para exportar.')
      return
    }

    const nomeEmpresa = clienteAtual?.razao_social || clienteAtual?.nome_fantasia || 'Empresa'
    const cnpjEmpresa = clienteAtual?.cnpj ? formatarCnpjCpf(clienteAtual.cnpj) : '—'
    const totalNotas = listaAlvo.length
    const valorTotal = listaAlvo.reduce((acc, n) => acc + (n.valor || 0), 0)
    const baseFileName = `Relatorio_Distribuicao_DFe_${clienteAtual?.cnpj || 'empresa'}_${competencia.replace('-', '_')}`

    // 1. Exportação em EXCEL (.xlsx)
    if (formato === 'xlsx') {
      const wb = XLSX.utils.book_new()
      const rows = [
        ['HUB PARATECH • RELATÓRIO DE DISTRIBUIÇÃO DE DF-E (SEFAZ NACIONAL)'],
        ['EMPRESA:', nomeEmpresa, 'CNPJ:', cnpjEmpresa, 'COMPETÊNCIA:', competencia],
        ['GERADO EM:', new Date().toLocaleString('pt-BR'), 'TOTAL DE NOTAS:', totalNotas, 'VALOR TOTAL (R$):', valorTotal],
        [],
        ['RESUMO EXECUTIVO:'],
        ['Total de Documentos:', totalNotas],
        ['Valor Total das Compras (R$):', valorTotal],
        ['Situação dos Documentos:', `Apurado para competência ${competencia}`],
        [],
        [
          'Documento Fiscal',
          'Série',
          'Número',
          'Chave de Acesso',
          'Fornecedor / Emitente',
          'CNPJ Fornecedor',
          'IE Fornecedor',
          'Data Emissão',
          'Valor (R$)',
          'Situação SEFAZ',
          'Manifestação do Destinatário',
          'Protocolo SEFAZ',
          'XML Disponível'
        ],
        ...listaAlvo.map(n => [
          `NF-e #${n.numero} Série ${n.serie || '1'}`,
          n.serie || '1',
          n.numero || '—',
          n.chave,
          n.emitente_nome || '—',
          formatarCnpjCpf(n.emitente_cnpj),
          n.emitente_ie || '—',
          formatarDataHora(n.data_emissao),
          n.valor || 0,
          n.situacao_nfe || 'AUTORIZADA',
          n.manifestacao_status === 'CIENCIA' ? 'Ciência Registrada'
            : n.manifestacao_status === 'CONFIRMADA' ? 'Confirmada'
            : n.manifestacao_status === 'DESCONHECIDA' ? 'Desconhecida'
            : n.manifestacao_status === 'NAO_REALIZADA' ? 'Não Realizada'
            : 'Sem Manifestação',
          n.protocolo || '—',
          n.tem_xml ? 'Sim' : 'Não'
        ]),
        [],
        ['', '', '', '', '', '', '', 'TOTAL GERAL:', valorTotal, '', '', '', ''],
        [],
        ['Desenvolvido por Paratech Soluções e Sistemas - www.paratechsolucoes.com.br (https://paratechsolucoes.com.br/)'],
        ['Analista programador Responsável: Regis Alexandre • 37 92000 - 78 57 (https://wa.me/5537920007857?text=Ol%C3%A1%20Regis,%20contato%20atrav%C3%A9s%20do%20HubParatech)']
      ]

      const ws = XLSX.utils.aoa_to_sheet(rows)
      ws['!cols'] = [
        { wch: 22 },
        { wch: 8 },
        { wch: 12 },
        { wch: 48 },
        { wch: 38 },
        { wch: 20 },
        { wch: 16 },
        { wch: 14 },
        { wch: 16 },
        { wch: 16 },
        { wch: 22 },
        { wch: 20 },
        { wch: 12 }
      ]

      XLSX.utils.book_append_sheet(wb, ws, 'Distribuicao_DFe')
      XLSX.writeFile(wb, `${baseFileName}.xlsx`)
      toast.success('Relatório Excel (.xlsx) exportado com sucesso!')
      return
    }

    // 2. Exportação em PDF (.pdf)
    if (formato === 'pdf') {
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
      const pageWidth = doc.internal.pageSize.getWidth()
      const pageHeight = doc.internal.pageSize.getHeight()

      // Header Banner estilo Hub Paratech
      doc.setFillColor(15, 23, 42) // Slate 900
      doc.rect(0, 0, pageWidth, 28, 'F')

      // Linha decorativa Indigo
      doc.setFillColor(79, 70, 229) // Indigo 600
      doc.rect(0, 28, pageWidth, 2, 'F')

      // Título
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(13)
      doc.setTextColor(255, 255, 255)
      doc.text('HUB PARATECH • RELATÓRIO DE DISTRIBUIÇÃO DE DF-E', 14, 11)

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(8.5)
      doc.setTextColor(199, 210, 254)
      doc.text('Documentos Fiscais Eletrônicos Destinados (Compras - NF-e Mod 55) • SEFAZ Nacional', 14, 17)

      // Metadados da Empresa e Resumo
      doc.setFontSize(8)
      doc.setTextColor(226, 232, 240)
      doc.text(`Empresa: ${nomeEmpresa} • CNPJ: ${cnpjEmpresa}`, 14, 23)

      const infoCompetencia = `Competência: ${competencia} | Total: ${totalNotas} nota(s) | Valor Total: R$ ${valorTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      doc.text(infoCompetencia, pageWidth - 14, 23, { align: 'right' })

      // Tabela de Dados
      const colunasPdf = [
        'Doc Fiscal',
        'Fornecedor / Emitente',
        'CNPJ',
        'Emissão',
        'Valor (R$)',
        'Situação',
        'Manifestação',
        'Chave de Acesso'
      ]

      const linhasPdf = listaAlvo.map(n => [
        `NF-e #${n.numero}\nSérie ${n.serie || '1'}`,
        n.emitente_nome ? (n.emitente_nome.length > 32 ? n.emitente_nome.slice(0, 32) + '...' : n.emitente_nome) : '—',
        formatarCnpjCpf(n.emitente_cnpj),
        formatarDataHora(n.data_emissao),
        n.valor ? n.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0,00',
        n.situacao_nfe || 'AUTORIZADA',
        n.manifestacao_status === 'CIENCIA' ? 'Ciência'
          : n.manifestacao_status === 'CONFIRMADA' ? 'Confirmada'
          : n.manifestacao_status === 'DESCONHECIDA' ? 'Desconhecida'
          : n.manifestacao_status === 'NAO_REALIZADA' ? 'Não Realiz.'
          : 'Sem Manif.',
        n.chave ? `${n.chave.slice(0, 16)}...${n.chave.slice(-8)}` : '—'
      ])

      autoTable(doc, {
        head: [colunasPdf],
        body: linhasPdf,
        startY: 34,
        margin: { left: 14, right: 14, bottom: 16 },
        theme: 'striped',
        styles: {
          fontSize: 7.5,
          cellPadding: 2,
          valign: 'middle'
        },
        headStyles: {
          fillColor: [30, 41, 59],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          halign: 'left'
        },
        columnStyles: {
          0: { cellWidth: 26 },
          1: { cellWidth: 58 },
          2: { cellWidth: 34 },
          3: { cellWidth: 20 },
          4: { cellWidth: 26, halign: 'right' },
          5: { cellWidth: 24 },
          6: { cellWidth: 26 },
          7: { cellWidth: 55 }
        },
        foot: [[
          'TOTAL GERAL',
          `${totalNotas} documento(s)`,
          '',
          '',
          `R$ ${valorTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          '',
          '',
          ''
        ]],
        footStyles: {
          fillColor: [241, 245, 249],
          textColor: [15, 23, 42],
          fontStyle: 'bold'
        },
        didDrawPage: (data) => {
          const totalPages = doc.internal.pages.length - 1
          doc.setDrawColor(226, 232, 240)
          doc.line(14, pageHeight - 9.5, pageWidth - 14, pageHeight - 9.5)

          doc.setFont('helvetica', 'normal')
          doc.setFontSize(6.5)
          doc.setTextColor(148, 163, 184)
          doc.text(
            `HUB PARATECH • Relatório Oficial de Distribuição DF-e • Gerado em ${new Date().toLocaleString('pt-BR')}`,
            14,
            pageHeight - 5.5
          )
          doc.text(`Página ${data.pageNumber} de ${totalPages}`, pageWidth - 14, pageHeight - 5.5, { align: 'right' })

          // Linha 2: Desenvolvido por Paratech Soluções e Sistemas... com links ativos
          const txt1 = 'Desenvolvido por Paratech Soluções e Sistemas - '
          const url1 = 'www.paratechsolucoes.com.br'
          const txt2 = ' • Analista programador Responsável: Regis Alexandre • '
          const url2 = '37 92000 - 78 57'

          doc.setFontSize(6.5)
          doc.setTextColor(100, 116, 139)
          doc.text(txt1, 14, pageHeight - 2.5)

          const xUrl1 = 14 + doc.getTextWidth(txt1)
          doc.setTextColor(37, 99, 235)
          doc.textWithLink(url1, xUrl1, pageHeight - 2.5, { url: 'https://paratechsolucoes.com.br/' })

          const xTxt2 = xUrl1 + doc.getTextWidth(url1)
          doc.setTextColor(100, 116, 139)
          doc.text(txt2, xTxt2, pageHeight - 2.5)

          const xUrl2 = xTxt2 + doc.getTextWidth(txt2)
          doc.setTextColor(5, 150, 105)
          doc.textWithLink(url2, xUrl2, pageHeight - 2.5, { url: 'https://wa.me/5537920007857?text=Ol%C3%A1%20Regis,%20contato%20atrav%C3%A9s%20do%20HubParatech' })
        }
      })

      doc.save(`${baseFileName}.pdf`)
      toast.success('Relatório PDF (.pdf) exportado com sucesso!')
      return
    }

    // 3. Exportação em CSV (.csv)
    if (formato === 'csv') {
      let csv = '\uFEFF'
      csv += 'RELATÓRIO FISCAL;Distribuição de DF-e (Notas Destinadas SEFAZ Nacional)\r\n'
      csv += `EMPRESA;${nomeEmpresa};CNPJ;${cnpjEmpresa};COMPETENCIA;${competencia}\r\n`
      csv += `TOTAL DE NOTAS;${totalNotas};VALOR TOTAL;${valorTotal.toFixed(2).replace('.', ',')}\r\n\r\n`
      csv += 'DOCUMENTO;SERIE;NUMERO;CHAVE DE ACESSO;FORNECEDOR;CNPJ FORNECEDOR;DATA EMISSAO;VALOR (R$);SITUACAO SEFAZ;MANIFESTACAO;PROTOCOLO;TEM XML\r\n'

      listaAlvo.forEach(n => {
        csv += `"NF-e #${n.numero}";"${n.serie || '1'}";"${n.numero || '—'}";"${n.chave}";"${(n.emitente_nome || '—').replace(/"/g, '""')}";"${formatarCnpjCpf(n.emitente_cnpj)}";"${formatarDataHora(n.data_emissao)}";"${(n.valor || 0).toFixed(2).replace('.', ',')}";"${n.situacao_nfe || 'AUTORIZADA'}";"${n.manifestacao_status || 'SEM_MANIFESTACAO'}";"${n.protocolo || '—'}";"${n.tem_xml ? 'SIM' : 'NAO'}"\r\n`
      })

      csv += `;;;;;;TOTAL GERAL;${valorTotal.toFixed(2).replace('.', ',')};;;;\r\n\r\n`
      csv += 'Desenvolvido por Paratech Soluções e Sistemas - www.paratechsolucoes.com.br (https://paratechsolucoes.com.br/)\r\n'
      csv += 'Analista programador Responsável: Regis Alexandre • 37 92000 - 78 57 (https://wa.me/5537920007857?text=Ol%C3%A1%20Regis,%20contato%20atrav%C3%A9s%20do%20HubParatech)\r\n'

      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${baseFileName}.csv`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

      toast.success('Relatório CSV (.csv) exportado com sucesso!')
    }
  }

  // Ação: Executar Trazer XMLs para o Hub com barra de progresso em tempo real
  const handleIniciarTrazerHub = async () => {
    if (processandoTrazerHub || notasAlvoTrazerHub.length === 0) return

    setProcessandoTrazerHub(true)
    setCancelarTrazerHub(false)
    cancelarRef.current = false
    setResumoFinalTrazerHub(null)

    const total = notasAlvoTrazerHub.length
    let processadas = 0
    let sucessoCount = 0
    let manifestadasCount = 0
    let valorTotalAcumulado = 0
    let monofasicosTotal = 0
    const tempoInicio = Date.now()

    // Cronômetro de tempo real e cálculo da previsão de término
    const intervalTimer = setInterval(() => {
      const agora = Date.now()
      const decorridoSec = Math.max(1, Math.floor((agora - tempoInicio) / 1000))
      let restanteSec: number | null = null

      if (processadas > 0 && total > processadas) {
        const segPorNota = decorridoSec / processadas
        restanteSec = Math.ceil(segPorNota * (total - processadas))
      }

      setTempoTrazerHub({
        decorridoSegundos: decorridoSec,
        restanteSegundos: restanteSec
      })
    }, 1000)

    let interrompido = false

    try {
      for (let i = 0; i < total; i++) {
        if (cancelarRef.current) {
          interrompido = true
          break
        }

        const nota = notasAlvoTrazerHub[i]
        const horaAtual = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

        setProgressoTrazerHub(prev => ({
          ...prev,
          atual: i + 1,
          porcentagem: Math.round((i / total) * 100),
          etapa: `Processando NF-e #${nota.numero || nota.chave.substring(25, 34)}...`,
          notaAtual: nota
        }))

        try {
          const res = await fetch('/api/sefaz/distribuicao-dfe/trazer-para-hub', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              cliente_id: selectedClienteId,
              chave: nota.chave
            })
          })

          const data = await res.json()
          const itemRes = data.resultados?.[0] || data

          if (res.ok && data.success) {
            sucessoCount++
            if (itemRes.manifestado) manifestadasCount++
            valorTotalAcumulado += (itemRes.valor || nota.valor || 0)
            monofasicosTotal += (itemRes.valorMonofasico || 0)

            setLogTrazerHub(prev => [
              ...prev,
              {
                chave: nota.chave,
                numero: nota.numero || itemRes.numero,
                fornecedor: nota.emitente_nome || itemRes.fornecedor,
                valor: nota.valor || itemRes.valor,
                valorMonofasico: itemRes.valorMonofasico,
                status: 'sucesso',
                motivo: itemRes.motivo || 'Importada com sucesso para Entradas',
                hora: horaAtual
              }
            ])
          } else {
            setLogTrazerHub(prev => [
              ...prev,
              {
                chave: nota.chave,
                numero: nota.numero,
                fornecedor: nota.emitente_nome,
                valor: nota.valor,
                status: 'erro',
                motivo: data.error || itemRes?.motivo || 'Falha ao processar nota',
                hora: horaAtual
              }
            ])
          }
        } catch (fetchErr: any) {
          setLogTrazerHub(prev => [
            ...prev,
            {
              chave: nota.chave,
              numero: nota.numero,
              fornecedor: nota.emitente_nome,
              valor: nota.valor,
              status: 'erro',
              motivo: fetchErr?.message || 'Erro de conexão',
              hora: horaAtual
            }
          ])
        }

        processadas++
        setProgressoTrazerHub(prev => ({
          ...prev,
          atual: processadas,
          sucesso: sucessoCount,
          manifestadas: manifestadasCount,
          porcentagem: Math.round((processadas / total) * 100),
          etapa: processadas === total ? 'Processamento concluído com sucesso!' : `Aguardando próxima nota (${processadas}/${total})...`
        }))
      }
    } finally {
      clearInterval(intervalTimer)
      setProcessandoTrazerHub(false)

      const decorridoFinal = Math.max(1, Math.floor((Date.now() - tempoInicio) / 1000))
      setTempoTrazerHub({
        decorridoSegundos: decorridoFinal,
        restanteSegundos: 0
      })

      setResumoFinalTrazerHub({
        concluido: !interrompido,
        totalProcessadas: processadas,
        totalSucesso: sucessoCount,
        totalManifestadas: manifestadasCount,
        valorTotal: valorTotalAcumulado,
        totalMonofasicos: monofasicosTotal,
        tempoTotalFormatado: formatarTempoMmSs(decorridoFinal)
      })

      // Atualiza os dados de DF-e na tela de análise
      await handleAnalisar(competencia, false)
      if (sucessoCount > 0) {
        toast.success(`Trazer XMLs finalizado! ${sucessoCount} notas importadas para a Guia Entradas.`)
      }
    }
  }

  // Interrompe o loop após a nota atual
  const handleInterromperTrazerHub = () => {
    cancelarRef.current = true
    setCancelarTrazerHub(true)
    toast('Interrompendo processo... Concluindo a nota em andamento.')
  }

  // Ação: Salvar Consulta para o Histórico
  const handleSalvarConsulta = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedClienteId || notas.length === 0) {
      toast.error('Nenhuma nota disponível para salvar.')
      return
    }

    setSalvandoConsulta(true)
    const toastId = toast.loading('Salvando consulta no histórico organizado...')
    try {
      const res = await fetch('/api/sefaz/distribuicao-dfe/salvar-consulta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cliente_id: selectedClienteId,
          competencia,
          total_notas: notas.length,
          valor_total: resumo.valorTotal,
          dados_notas: notas,
          observacoes: observacaoSalvar
        })
      })

      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Falha ao salvar consulta.')
      }

      toast.success('Consulta arquivada com sucesso nas Consultas Salvas!', { id: toastId })
      setModalSalvarOpen(false)
      setObservacaoSalvar('')
      await carregarConsultasSalvas()
    } catch (err: any) {
      toast.error('Erro ao salvar: ' + (err.message || ''), { id: toastId })
    } finally {
      setSalvandoConsulta(false)
    }
  }

  // Ação: Reabrir Consulta Salva na Tela de Análise
  const handleAbrirConsultaSalva = (consulta: ConsultaSalvaItem) => {
    setSelectedClienteId(consulta.cliente_id)
    setCompetencia(consulta.competencia)
    setNotas(consulta.dados_notas || [])
    
    const notasList = consulta.dados_notas || []
    setResumo({
      totalNotas: consulta.total_notas,
      valorTotal: consulta.valor_total,
      autorizadas: notasList.filter(n => n.situacao_nfe === 'AUTORIZADA').length,
      canceladas: notasList.filter(n => n.situacao_nfe === 'CANCELADA').length,
      comXml: notasList.filter(n => n.tem_xml).length,
      semManifestacao: notasList.filter(n => n.manifestacao_status === 'SEM_MANIFESTACAO').length
    })

    setAbaAtiva('analise')
    toast.success(`Consulta de ${consulta.competencia} carregada com ${notasList.length} notas!`)
  }

  // Ação: Excluir Consulta Salva
  const handleExcluirConsultaSalva = async (id: string) => {
    if (!confirm('Deseja realmente remover esta consulta salva do histórico?')) return
    const toastId = toast.loading('Removendo consulta...')
    try {
      const res = await fetch(`/api/sefaz/distribuicao-dfe/historico?id=${id}`, {
        method: 'DELETE'
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Falha ao remover.')
      }
      toast.success('Consulta removida com sucesso!', { id: toastId })
      setConsultasSalvas(prev => prev.filter(c => c.id !== id))
    } catch (err: any) {
      toast.error('Erro ao excluir: ' + (err.message || ''), { id: toastId })
    }
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-indigo-600 text-white rounded-xl shadow-md shadow-indigo-600/20">
              <Inbox size={24} />
            </div>
            <div>
              <h1 className="text-2xl font-black text-slate-900 tracking-tight">
                Distribuição de DF-e
              </h1>
              <p className="text-xs text-slate-500 font-medium">
                Consulta Oficial de Notas Fiscais Emitidas contra o CNPJ da Empresa (SEFAZ Nacional)
              </p>
            </div>
          </div>
        </div>

        {/* Abas de Navegação */}
        <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl">
          <button
            type="button"
            onClick={() => setAbaAtiva('analise')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition ${
              abaAtiva === 'analise'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Search size={14} />
            Consulta em Tempo Real
          </button>

          <button
            type="button"
            onClick={() => setAbaAtiva('salvas')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition ${
              abaAtiva === 'salvas'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FolderArchive size={14} />
            Consultas Salvas ({consultasSalvas.length})
          </button>
        </div>
      </div>

      {/* ABA 1: CONSULTA EM TEMPO REAL / ANALISAR */}
      {abaAtiva === 'analise' && (
        <div className="space-y-5 animate-in fade-in duration-200">
          {/* Card de Filtro e Disparo da Consulta */}
          <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-sm space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              {/* Mês de Competência */}
              <div className="md:col-span-5">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase">
                    Mês de Competência:
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const nova = competencia === 'todas' ? new Date().toISOString().substring(0, 7) : 'todas'
                      setCompetencia(nova)
                      handleAnalisar(nova, false)
                    }}
                    className="text-[10px] text-indigo-600 hover:text-indigo-800 font-bold underline transition"
                  >
                    {competencia === 'todas' ? 'Filtrar por Mês' : 'Ver Todos os Meses'}
                  </button>
                </div>
                <div className="relative">
                  {competencia === 'todas' ? (
                    <div className="w-full flex items-center justify-between text-xs font-bold font-mono text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-xl px-3.5 py-2.5">
                      <span>Todas as Competências</span>
                      <button
                        type="button"
                        onClick={() => {
                          const atual = new Date().toISOString().substring(0, 7)
                          setCompetencia(atual)
                          handleAnalisar(atual, false)
                        }}
                        className="text-[10px] bg-white text-indigo-700 px-2 py-0.5 rounded border border-indigo-200 hover:bg-indigo-50 font-sans font-semibold transition"
                      >
                        Filtrar Mês
                      </button>
                    </div>
                  ) : (
                    <input
                      type="month"
                      value={competencia}
                      onChange={(e) => {
                        const val = e.target.value
                        setCompetencia(val)
                        if (val) handleAnalisar(val, false)
                      }}
                      disabled={loadingConsulta}
                      className="w-full text-xs font-bold font-mono text-slate-800 bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 focus:ring-2 focus:ring-indigo-500 outline-none transition"
                    />
                  )}
                </div>
              </div>

              {/* Botão Primário: Analisar */}
              <div className="md:col-span-7 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (consultarAoVivo && infoSincronizacao?.emConsumoIndevido) {
                      const minRestantes = infoSincronizacao.minutosRestantes || 1
                      const liberarTxt = infoSincronizacao.liberadoEm 
                        ? new Date(infoSincronizacao.liberadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
                        : ''
                      const cnpjExib = clienteAtual?.cnpj ? formatarCnpjCpf(clienteAtual.cnpj) : (infoSincronizacao.empresaCnpj || '')
                      const motivoExt = infoSincronizacao.nsuDivergenteExterno
                        ? `\nMotivo detectado: Outro software (contabilidade/ERP/sistema externo) consultou o DF-e deste CNPJ até o NSU #${infoSincronizacao.ultimoNsuConsultado} enquanto o Hub tinha #${infoSincronizacao.nsuEnviadoAnterior || '0'}. O ponteiro já foi realinhado.`
                        : ''
                      const prosseguir = window.confirm(
                        `⚠️ ATENÇÃO: TRAVA DE INTERVALO DA SEFAZ ATIVA PARA ESTA EMPRESA (cStat 656)\n\n` +
                        `Empresa / CNPJ: ${clienteAtual?.razao_social || 'Selecionada'}${cnpjExib ? ` (${cnpjExib})` : ''}\n` +
                        `A trava da SEFAZ é exclusiva deste CNPJ/Certificado e não bloqueia outras empresas do Hub.${motivoExt}\n\n` +
                        `Tempo restante estimado: ${minRestantes} minuto(s)${liberarTxt ? ` (liberação prevista às ${liberarTxt})` : ''}.\n` +
                        `Efetuar nova consulta antes do horário pode reiniciar a trava de 1 hora para este CNPJ!\n\n` +
                        `Deseja forçar a consulta na SEFAZ mesmo assim?`
                      )
                      if (!prosseguir) return
                    }
                    handleAnalisar(competencia, true)
                  }}
                  disabled={loadingConsulta || !selectedClienteId}
                  className={`w-full flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold transition disabled:opacity-50 ${
                    infoSincronizacao?.emConsumoIndevido
                      ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-md shadow-amber-600/20'
                      : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-md shadow-indigo-600/20'
                  }`}
                >
                  {loadingConsulta ? (
                    <>
                      <RefreshCw size={15} className="animate-spin" />
                      Consultando SEFAZ...
                    </>
                  ) : infoSincronizacao?.emConsumoIndevido ? (
                    <>
                      <Clock size={15} className="animate-pulse" />
                      Trava SEFAZ ({infoSincronizacao.minutosRestantes || 1} min) - Forçar
                    </>
                  ) : (
                    <>
                      <Search size={15} />
                      Analisar Notas Destinadas (Ao Vivo)
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Atalhos Rápidos por Competência Encontrada */}
            {competenciasDisponiveis.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 text-xs">
                <span className="text-[11px] font-bold text-slate-500">Compras registradas por mês:</span>
                <button
                  type="button"
                  onClick={() => {
                    setCompetencia('todas')
                    handleAnalisar('todas', false)
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${competencia === 'todas' ? 'bg-indigo-600 text-white shadow-xs' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}
                >
                  Ver Todas ({resumo.totalNotas})
                </button>
                {competenciasDisponiveis.map(c => {
                  const parts = c.split('-')
                  const rotulo = parts.length === 2 ? `${parts[1]}/${parts[0]}` : c
                  const isSel = competencia === c
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        setCompetencia(c)
                        handleAnalisar(c, false)
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${isSel ? 'bg-indigo-600 text-white shadow-xs' : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80'}`}
                    >
                      {rotulo}
                    </button>
                  )
                })}
              </div>
            )}

            {/* Status do Certificado e Opção de Consulta ao Vivo */}
            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                {clienteAtual?.certificado_url ? (
                  <span className="flex items-center gap-1.5 text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full font-medium border border-emerald-200/60">
                    <ShieldCheck size={13} className="text-emerald-600" />
                    Certificado Digital A1 Conectado ({clienteAtual.uf || 'MG'})
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-amber-800 bg-amber-50 px-2.5 py-1 rounded-full font-medium border border-amber-200/60">
                    <AlertTriangle size={13} className="text-amber-600" />
                    Sem Certificado A1 cadastrado (a SEFAZ exige certificado para consultar em tempo real)
                  </span>
                )}
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-slate-600 select-none font-medium">
                <input
                  type="checkbox"
                  checked={consultarAoVivo}
                  onChange={(e) => setConsultarAoVivo(e.target.checked)}
                  disabled={!clienteAtual?.certificado_url}
                  className="rounded text-indigo-600 focus:ring-indigo-500"
                />
                <span>Sincronizar ao vivo com WebService SEFAZ Nacional</span>
              </label>
            </div>
          </div>

          {/* PAINEL DE MONITORAMENTO DO NSU E TRAVA DA SEFAZ */}
          {infoSincronizacao && (
            <div className="space-y-3 animate-in fade-in">
              {/* Alerta de Consumo Indevido / Trava Ativa de 1 hora */}
              {infoSincronizacao.emConsumoIndevido ? (
                <div className="p-4 bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-300 rounded-2xl shadow-xs">
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-amber-500 text-white rounded-xl shadow-xs shrink-0 mt-0.5">
                      <Clock size={20} className="animate-pulse" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <h4 className="text-sm font-black text-amber-950 flex flex-wrap items-center gap-2">
                          <span>Trava de Intervalo da SEFAZ para este CNPJ</span>
                          <span className="text-[11px] font-bold bg-amber-200 text-amber-900 px-2 py-0.5 rounded-md">
                            cStat 656 - Consumo Indevido
                          </span>
                          {(clienteAtual?.cnpj || infoSincronizacao.empresaCnpj) && (
                            <span className="text-[11px] font-mono font-bold bg-white/80 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-md">
                              CNPJ {formatarCnpjCpf(clienteAtual?.cnpj || infoSincronizacao.empresaCnpj || '')}
                            </span>
                          )}
                        </h4>
                        <div className="flex items-center gap-1.5 px-3 py-1 bg-white/95 border border-amber-300 rounded-xl text-xs font-black text-amber-900 shadow-xs">
                          <Timer size={14} className="text-amber-600" />
                          <span>
                            Próxima busca recomendada em: {infoSincronizacao.minutosRestantes || 1} min
                            {infoSincronizacao.liberadoEm && ` (~${new Date(infoSincronizacao.liberadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })})`}
                          </span>
                        </div>
                      </div>
                      <p className="text-xs text-amber-900 leading-relaxed">
                        {infoSincronizacao.nsuDivergenteExterno ? (
                          <>
                            <strong>Conflito de NSU com sistema externo neste CNPJ:</strong> outro software (contabilidade, ERP ou app local com este certificado) já havia consultado até o <strong>NSU #{infoSincronizacao.ultimoNsuConsultado}</strong>, enquanto o Hub estava no <strong>NSU #{infoSincronizacao.nsuEnviadoAnterior || '0'}</strong>. O ponteiro desta empresa foi realinhado para <strong>NSU #{infoSincronizacao.ultimoNsuConsultado}</strong>. Aguarde 1 hora sem consultas externas neste CNPJ (as demais empresas do Hub permanecem independentes).
                          </>
                        ) : (
                          <>
                            A SEFAZ exige intervalo de <strong>1 hora por CNPJ/Certificado</strong> quando todos os lotes já foram lidos ou quando outro sistema consultou recentemente. Novas tentativas antes do prazo podem <strong>reiniciar a penalidade de 1 hora apenas para esta empresa</strong>. Ponteiro seguro no <strong>NSU #{infoSincronizacao.ultimoNsuConsultado}</strong> (outras empresas do Hub não são bloqueadas).
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                </div>
              ) : infoSincronizacao.statusSefaz === '137' ? (
                <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between gap-3 text-xs text-emerald-950 shadow-xs">
                  <div className="flex items-center gap-2.5">
                    <div className="p-1.5 bg-emerald-600 text-white rounded-lg shrink-0">
                      <CheckCircle2 size={16} />
                    </div>
                    <div>
                      <span className="font-bold block">Fila de Notas SEFAZ 100% Atualizada (cStat 137)</span>
                      <span className="text-emerald-700 text-[11px]">Nenhum novo documento pendente de download na SEFAZ Nacional até o NSU #{infoSincronizacao.ultimoNsuConsultado}.</span>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold bg-white text-emerald-800 border border-emerald-200 px-2.5 py-1 rounded-lg">
                    Sincronizado
                  </span>
                </div>
              ) : null}

              {/* Grid com 4 Indicadores Estruturados do NSU */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-white rounded-xl p-3.5 border border-slate-200/80 shadow-xs">
                  <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                    <span>NSU Consultado</span>
                    <Database size={13} className="text-slate-400" />
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-xl font-black text-slate-900">#{infoSincronizacao.ultimoNsuConsultado}</span>
                    {parseInt(infoSincronizacao.maxNsuSefaz || '0', 10) > parseInt(infoSincronizacao.ultimoNsuConsultado || '0', 10) && (
                      <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded">
                        Fila: #{infoSincronizacao.maxNsuSefaz}
                      </span>
                    )}
                  </div>
                </div>

                <div className="bg-white rounded-xl p-3.5 border border-slate-200/80 shadow-xs">
                  <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                    <span>Último Lote Baixado</span>
                    <Download size={13} className="text-indigo-500" />
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-xl font-black text-indigo-700">+{infoSincronizacao.totalBaixadosUltimaConsulta}</span>
                    <span className="text-xs text-slate-500 font-medium">documentos</span>
                  </div>
                </div>

                <div className="bg-white rounded-xl p-3.5 border border-slate-200/80 shadow-xs">
                  <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                    <span>Última Verificação</span>
                    <Calendar size={13} className="text-slate-400" />
                  </div>
                  <div className="text-xs font-bold text-slate-800 truncate">
                    {infoSincronizacao.dataUltimaConsulta
                      ? new Date(infoSincronizacao.dataUltimaConsulta).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
                      : 'Não consultado'}
                  </div>
                </div>

                <div className="bg-white rounded-xl p-3.5 border border-slate-200/80 shadow-xs">
                  <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                    <span>Status SEFAZ</span>
                    <Zap size={13} className="text-slate-400" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${infoSincronizacao.emConsumoIndevido ? 'bg-amber-500 animate-ping' : infoSincronizacao.statusSefaz === '137' ? 'bg-emerald-500' : 'bg-blue-500'}`} />
                    <span className="text-xs font-black text-slate-900">
                      cStat {infoSincronizacao.statusSefaz}
                    </span>
                    <span className="text-[10px] text-slate-500 truncate" title={infoSincronizacao.motivoSefaz}>
                      {infoSincronizacao.emConsumoIndevido ? 'Trava 1h' : infoSincronizacao.statusSefaz === '137' ? 'Em dia' : 'Ativo'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Aviso SEFAZ Textual (se houver aviso customizado) */}
          {avisoSefaz && !infoSincronizacao?.emConsumoIndevido && (
            <div className="p-3.5 bg-blue-50 border border-blue-200/80 rounded-xl text-xs text-blue-900 flex items-start gap-2.5">
              <AlertTriangle size={16} className="text-blue-600 shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <span className="font-bold block mb-0.5">Informativo do WebService SEFAZ:</span>
                <p>{avisoSefaz}</p>
              </div>
            </div>
          )}

          {/* Card Explicativo: Regras Oficiais de Compras SEFAZ Nacional */}
          <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl text-xs text-slate-700 flex items-start gap-2.5">
            <Zap size={16} className="text-amber-500 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <span className="font-bold text-slate-900 block mb-0.5">
                Regras Fiscais da Distribuição DF-e (SEFAZ Nacional):
              </span>
              <p className="text-[11px] text-slate-600">
                • <strong>Exclusividade de NF-e (Modelo 55)</strong>: A SEFAZ Nacional disponibiliza exclusivamente Notas Fiscais Eletrônicas mercantis (Modelo 55) faturadas contra o CNPJ da empresa.
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5">
                • <strong>Compras em Atacarejos e Supermercados</strong>: Compras com emissão de <em>Cupom Fiscal / NFC-e (Modelo 65)</em> no caixa de balcão (mesmo com CNPJ impresso) não entram no Ambiente Nacional de Distribuição DF-e por determinação do ENCAT/Receita Federal e devem ser importadas via XML pelo menu Entradas ou pelo Hub Desktop.
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5">
                • <strong>Sincronização Contínua em Lotes</strong>: O sistema agora sincroniza até 300 documentos por clique de forma sequencial até o NSU mais recente. Caso a SEFAZ informe intervalo temporário de segurança (limite de requisições por hora), o ponteiro fica salvo e novas buscas externas são liberadas pela SEFAZ após 1 hora.
              </p>
            </div>
          </div>

          {/* Cards de Resumo KPI */}
          {notas.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 animate-in fade-in">
              <div className="bg-white rounded-xl p-4 border border-slate-200/80 shadow-xs">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                  Notas Localizadas
                </span>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-black text-slate-900">{resumo.totalNotas}</span>
                  <span className="text-xs text-slate-400 font-medium">NF-e Mod 55</span>
                </div>
              </div>

              <div className="bg-emerald-50/50 rounded-xl p-4 border border-emerald-200/70 shadow-xs">
                <span className="text-[10px] font-bold text-emerald-800 uppercase tracking-wider block mb-1">
                  Valor Total das Compras
                </span>
                <div className="flex items-baseline gap-1">
                  <span className="text-xl font-black text-emerald-900">
                    {resumo.valorTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                  </span>
                </div>
              </div>

              <div className="bg-blue-50/50 rounded-xl p-4 border border-blue-200/70 shadow-xs">
                <span className="text-[10px] font-bold text-blue-800 uppercase tracking-wider block mb-1">
                  XMLs Disponíveis
                </span>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-black text-blue-900">{resumo.comXml}</span>
                  <span className="text-xs text-blue-600 font-medium">prontos p/ download</span>
                </div>
              </div>

              <div className="bg-amber-50/50 rounded-xl p-4 border border-amber-200/70 shadow-xs">
                <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block mb-1">
                  Sem Manifestação
                </span>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-black text-amber-900">{resumo.semManifestacao}</span>
                  <span className="text-xs text-amber-600 font-medium">aguardando ciência</span>
                </div>
              </div>
            </div>
          )}

          {/* Barra de Ações em Lote e Filtros Locais */}
          {notas.length > 0 && (
            <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
              {/* Barra de Seleção em Lote */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                >
                  {selectedChaves.length === notasFiltradas.length && notasFiltradas.length > 0 ? (
                    <CheckSquare size={14} className="text-indigo-600" />
                  ) : (
                    <Square size={14} className="text-slate-400" />
                  )}
                  {selectedChaves.length === notasFiltradas.length && notasFiltradas.length > 0
                    ? 'Desmarcar Todas'
                    : `Escolher Todas (${notasFiltradas.length})`}
                </button>

                {selectedChaves.length > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleAbrirModalTrazerHub(true)}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white rounded-lg text-xs font-bold transition shadow-xs"
                      title="Manifestar ciência, baixar XMLs e importar as notas selecionadas para a Guia Entradas do Hub"
                    >
                      <Sparkles size={13} className="text-emerald-200" />
                      Trazer Selecionadas para o Hub ({selectedChaves.length})
                    </button>

                    <button
                      type="button"
                      onClick={() => handleManifestarCiencia(selectedChaves)}
                      disabled={manifestando || !clienteAtual?.certificado_url}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition shadow-xs disabled:opacity-50"
                      title="Registrar Ciência da Emissão na SEFAZ e obter XML completo com itens"
                    >
                      <Zap size={13} className={manifestando ? 'animate-spin' : ''} />
                      Dar Ciência nos Selecionados ({selectedChaves.length})
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadZipLote}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition shadow-xs"
                    >
                      <Download size={13} />
                      Baixar XMLs Selecionados ({selectedChaves.length}) .ZIP
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleAbrirModalTrazerHub(false)}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white rounded-lg text-xs font-bold transition shadow-xs hover:shadow"
                    title="Manifestar ciência automaticamente, baixar XMLs da SEFAZ e importar para a Guia Entradas do Hub"
                  >
                    <Sparkles size={13} className="text-emerald-200" />
                    Trazer XMLs para o Hub ({notasFiltradas.length})
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setModalSalvarOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-bold transition"
                >
                  <Archive size={13} />
                  Salvar Consulta no Histórico
                </button>

                {/* Botão Exportar Relatório DF-e */}
                <div className="relative" ref={exportMenuRef}>
                  <button
                    type="button"
                    onClick={() => setExportMenuOpen(prev => !prev)}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-bold transition shadow-xs"
                    title="Exportar relatório de notas fiscais da Distribuição de DF-e"
                  >
                    <FileDown size={13} className="text-indigo-600" />
                    Exportar {selectedChaves.length > 0 ? `(${selectedChaves.length})` : ''}
                  </button>

                  {exportMenuOpen && (
                    <div className="absolute right-0 top-full mt-1.5 w-52 bg-white rounded-xl shadow-xl border border-slate-200 py-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                      <div className="px-3 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-100 mb-1">
                        Exportar {selectedChaves.length > 0 ? `${selectedChaves.length} Selecionadas` : 'Todas Filtradas'}
                      </div>
                      <button
                        type="button"
                        onClick={() => { handleExportarDfe('xlsx'); setExportMenuOpen(false); }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 transition text-left"
                      >
                        <FileText size={14} className="text-emerald-600" />
                        Planilha Excel (.xlsx)
                      </button>
                      <button
                        type="button"
                        onClick={() => { handleExportarDfe('pdf'); setExportMenuOpen(false); }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-700 transition text-left"
                      >
                        <FileText size={14} className="text-rose-600" />
                        Relatório PDF (.pdf)
                      </button>
                      <button
                        type="button"
                        onClick={() => { handleExportarDfe('csv'); setExportMenuOpen(false); }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition text-left"
                      >
                        <FileDown size={14} className="text-slate-600" />
                        Arquivo CSV (.csv)
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Filtro de Busca e Situação */}
              <div className="flex items-center gap-2">
                <select
                  value={filtroSituacao}
                  onChange={(e) => setFiltroSituacao(e.target.value as any)}
                  className="text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 outline-none"
                >
                  <option value="todas">Todas as Situações</option>
                  <option value="AUTORIZADA">Apenas Autorizadas</option>
                  <option value="CANCELADA">Apenas Canceladas</option>
                </select>

                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Filtrar por chave, número ou fornecedor..."
                    value={termoBusca}
                    onChange={(e) => setTermoBusca(e.target.value)}
                    className="text-xs pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500 w-52"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Tabela de Notas Fiscais Destinadas */}
          <div className="bg-white dark:bg-[#0B1120] rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden w-full">
            <div className="overflow-x-auto custom-scrollbar w-full">
              <table className="w-full text-left text-xs border-collapse min-w-[1050px]">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 shadow-2xs">
                  <tr className="bg-slate-50/80 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                    <ResizableSortableTh
                      columnId="select"
                      label={
                        <button
                          type="button"
                          onClick={handleSelectAll}
                          title={selectedChaves.length === notasFiltradas.length && notasFiltradas.length > 0 ? "Desmarcar Todas as Notas" : "Escolher Todas as Notas Fiscais"}
                          className="text-slate-400 hover:text-indigo-600 transition flex items-center justify-center mx-auto"
                        >
                          {selectedChaves.length === notasFiltradas.length && notasFiltradas.length > 0 ? (
                            <CheckSquare size={16} className="text-indigo-600" />
                          ) : selectedChaves.length > 0 ? (
                            <div className="w-4 h-4 rounded border-2 border-indigo-600 bg-indigo-50 flex items-center justify-center">
                              <div className="w-2 h-0.5 bg-indigo-600 rounded"></div>
                            </div>
                          ) : (
                            <Square size={16} />
                          )}
                        </button>
                      }
                      disableSort
                      width={columnWidths.select}
                      onResize={handleResizeColumn}
                      minWidth={45}
                      align="center"
                    />
                    <ResizableSortableTh
                      columnId="doc"
                      label="Documento Fiscal"
                      sortKey="numero"
                      currentSortKey={sortKey}
                      currentSortDirection={sortDirection}
                      onSort={handleSort}
                      width={columnWidths.doc}
                      onResize={handleResizeColumn}
                      minWidth={160}
                    />
                    <ResizableSortableTh
                      columnId="fornecedor"
                      label="Fornecedor / Emitente"
                      sortKey="fornecedor"
                      currentSortKey={sortKey}
                      currentSortDirection={sortDirection}
                      onSort={handleSort}
                      width={columnWidths.fornecedor}
                      onResize={handleResizeColumn}
                      minWidth={160}
                    />
                    <ResizableSortableTh
                      columnId="emissao"
                      label="Emissão"
                      sortKey="emissao"
                      currentSortKey={sortKey}
                      currentSortDirection={sortDirection}
                      onSort={handleSort}
                      width={columnWidths.emissao}
                      onResize={handleResizeColumn}
                      minWidth={100}
                    />
                    <ResizableSortableTh
                      columnId="valor"
                      label="Valor (R$)"
                      sortKey="valor"
                      currentSortKey={sortKey}
                      currentSortDirection={sortDirection}
                      onSort={handleSort}
                      width={columnWidths.valor}
                      onResize={handleResizeColumn}
                      minWidth={100}
                    />
                    <ResizableSortableTh
                      columnId="situacao"
                      label="Situação SEFAZ"
                      sortKey="situacao"
                      currentSortKey={sortKey}
                      currentSortDirection={sortDirection}
                      onSort={handleSort}
                      width={columnWidths.situacao}
                      onResize={handleResizeColumn}
                      minWidth={110}
                      align="center"
                    />
                    <ResizableSortableTh
                      columnId="manifestacao"
                      label="Manifestação"
                      sortKey="manifestacao"
                      currentSortKey={sortKey}
                      currentSortDirection={sortDirection}
                      onSort={handleSort}
                      width={columnWidths.manifestacao}
                      onResize={handleResizeColumn}
                      minWidth={110}
                      align="center"
                    />
                    <ResizableSortableTh
                      columnId="acoes"
                      label="Ações Rápidas"
                      disableSort
                      width={columnWidths.acoes}
                      onResize={handleResizeColumn}
                      minWidth={130}
                      align="right"
                    />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loadingConsulta ? (
                    <tr>
                      <td colSpan={8} className="p-12 text-center text-slate-500">
                        <div className="flex flex-col items-center justify-center gap-2">
                          <RefreshCw size={24} className="animate-spin text-indigo-600" />
                          <span className="font-semibold text-xs">Conectando ao WebService da SEFAZ Nacional...</span>
                          <span className="text-[11px] text-slate-400">Verificando notas emitidas contra o CNPJ na competência selecionada.</span>
                        </div>
                      </td>
                    </tr>
                  ) : notasDestinadasOrdenadas.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-12 text-center text-slate-500">
                        <div className="flex flex-col items-center justify-center gap-2">
                          <Inbox size={32} className="text-slate-300" />
                          <p className="font-bold text-sm text-slate-700">
                            {notas.length === 0 
                              ? 'Nenhuma nota de compra encontrada para os filtros atuais.' 
                              : 'Nenhuma nota encontrada com os filtros aplicados.'}
                          </p>
                          <p className="text-xs text-slate-400 max-w-md">
                            Selecione o mês desejado ou clique em <strong>Analisar Notas Destinadas (Ao Vivo)</strong> para buscar registros atualizados na SEFAZ.
                          </p>
                          {competenciasDisponiveis.length > 0 && (
                            <div className="mt-4 p-3 bg-indigo-50/60 border border-indigo-100 rounded-xl flex flex-col items-center gap-2 max-w-md">
                              <span className="text-xs font-bold text-indigo-900">
                                Existem compras registradas em outros meses:
                              </span>
                              <div className="flex flex-wrap items-center justify-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCompetencia('todas')
                                    handleAnalisar('todas', false)
                                  }}
                                  className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition shadow-xs"
                                >
                                  Ver Todas as Notas
                                </button>
                                {competenciasDisponiveis.map(c => {
                                  const parts = c.split('-')
                                  const rotulo = parts.length === 2 ? `${parts[1]}/${parts[0]}` : c
                                  return (
                                    <button
                                      key={c}
                                      type="button"
                                      onClick={() => {
                                        setCompetencia(c)
                                        handleAnalisar(c, false)
                                      }}
                                      className="px-2.5 py-1 bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold transition"
                                    >
                                      {rotulo}
                                    </button>
                                  )
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    notasDestinadasOrdenadas.map((n) => {
                      const isSelected = selectedChaves.includes(n.chave)
                      return (
                        <tr 
                          key={n.chave} 
                          className={`hover:bg-indigo-50/30 transition ${isSelected ? 'bg-indigo-50/50' : ''}`}
                        >
                          <td className="p-3.5 text-center">
                            <button
                              type="button"
                              onClick={() => handleToggleSelect(n.chave)}
                              className="text-slate-400 hover:text-indigo-600 transition"
                            >
                              {isSelected ? (
                                <CheckSquare size={16} className="text-indigo-600" />
                              ) : (
                                <Square size={16} />
                              )}
                            </button>
                          </td>

                          {/* Documento */}
                          <td className="p-3.5 overflow-hidden">
                            <div className="flex items-center gap-1.5 font-bold text-slate-900 font-mono text-xs">
                              <span>NF-e #{n.numero}</span>
                              <span className="text-[10px] text-slate-400 font-sans font-normal">Série {n.serie}</span>
                            </div>
                            <div className="flex items-center gap-1 mt-0.5 overflow-hidden">
                              <span className="font-mono text-[10px] text-slate-500 truncate max-w-full select-all" title={n.chave}>
                                {n.chave}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopiarChave(n.chave)}
                                className="text-slate-400 hover:text-indigo-600 shrink-0"
                                title="Copiar chave de acesso"
                              >
                                {chaveCopiada === n.chave ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                              </button>
                            </div>
                          </td>

                          {/* Fornecedor */}
                          <td className="p-3.5 overflow-hidden">
                            <div className="font-bold text-slate-800 truncate max-w-full" title={n.emitente_nome}>
                              {n.emitente_nome}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 mt-0.5 truncate">
                              CNPJ: {formatarCnpjCpf(n.emitente_cnpj)}
                            </div>
                          </td>

                          {/* Data de Emissão */}
                          <td className="p-3.5 text-slate-600 font-mono text-[11px] whitespace-nowrap">
                            {n.data_emissao ? new Date(n.data_emissao).toLocaleDateString('pt-BR') : '—'}
                          </td>

                          {/* Valor */}
                          <td className="p-3.5 font-bold text-slate-900 font-mono whitespace-nowrap">
                            {n.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                          </td>

                          {/* Situação SEFAZ */}
                          <td className="p-3.5 text-center">
                            {n.situacao_nfe === 'AUTORIZADA' ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                Autorizada
                              </span>
                            ) : n.situacao_nfe === 'CANCELADA' ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800">
                                Cancelada
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                                Denegada
                              </span>
                            )}
                          </td>

                          {/* Manifestação */}
                          <td className="p-3.5 text-center">
                            {n.manifestacao_status === 'CONFIRMADA' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                <CheckCircle2 size={11} className="text-emerald-600" />
                                Confirmada
                              </span>
                            ) : n.manifestacao_status === 'CIENCIA' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800">
                                <ShieldCheck size={11} className="text-blue-600" />
                                Ciência Registrada
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200/60">
                                <AlertTriangle size={10} className="text-amber-600" />
                                Sem Manifestação
                              </span>
                            )}
                          </td>

                          {/* Ações Rápidas por Linha */}
                          <td className="p-3.5 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              {/* Dar Ciência na SEFAZ (se ainda sem manifestação) */}
                              {n.manifestacao_status === 'SEM_MANIFESTACAO' && clienteAtual?.certificado_url && (
                                <button
                                  type="button"
                                  onClick={() => handleManifestarCiencia([n.chave])}
                                  disabled={manifestando}
                                  className="flex items-center gap-1 px-2 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg text-xs font-bold transition border border-emerald-200/80 disabled:opacity-50"
                                  title="Registrar Ciência da Emissão na SEFAZ para liberar o XML com produtos detalhados"
                                >
                                  <Zap size={12} className={manifestando ? 'animate-spin' : ''} />
                                  <span>Ciência</span>
                                </button>
                              )}

                              {/* Baixar XML */}
                              <button
                                type="button"
                                onClick={() => handleBaixarXmlIndividual(n)}
                                className="flex items-center gap-1 px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg text-xs font-semibold transition"
                                title="Baixar arquivo XML"
                              >
                                <Download size={12} />
                                <span>XML</span>
                              </button>

                              {/* Gerar / Baixar DANFE */}
                              <button
                                type="button"
                                onClick={() => handleGerarDanfeIndividual(n)}
                                className="flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg text-xs font-semibold transition"
                                title="Visualizar e Imprimir DANFE em PDF"
                              >
                                <FileText size={12} />
                                <span>DANFE</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ABA 2: CONSULTAS SALVAS / HISTÓRICO ORGANIZADO */}
      {abaAtiva === 'salvas' && (
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-slate-900 text-base">Histórico de Consultas Salvas</h2>
              <p className="text-xs text-slate-500">
                Acesse snapshots organizados de consultas anteriores sem necessidade de reconectar à SEFAZ.
              </p>
            </div>

            <button
              type="button"
              onClick={carregarConsultasSalvas}
              disabled={loadingSalvas}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition"
            >
              <RefreshCw size={13} className={loadingSalvas ? 'animate-spin' : ''} />
              Atualizar Lista
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {loadingSalvas ? (
              <div className="col-span-full p-12 text-center text-slate-500">
                <RefreshCw size={24} className="animate-spin text-indigo-600 mx-auto mb-2" />
                <p className="text-xs font-semibold">Carregando histórico de consultas...</p>
              </div>
            ) : consultasSalvas.length === 0 ? (
              <div className="col-span-full bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500">
                <FolderArchive size={36} className="text-slate-300 mx-auto mb-3" />
                <p className="font-bold text-sm text-slate-700 mb-1">Nenhuma consulta arquivada ainda.</p>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Na aba de <strong>Consulta em Tempo Real</strong>, após clicar em Analisar, utilize o botão <strong>Salvar Consulta no Histórico</strong> para guardar a lista e os XMLs desta competência.
                </p>
              </div>
            ) : (
              consultasSalvas.map(c => (
                <div 
                  key={c.id} 
                  className="bg-white rounded-2xl p-5 border border-slate-200/90 hover:border-indigo-300 shadow-xs hover:shadow-md transition space-y-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="p-1 bg-indigo-50 text-indigo-600 rounded-md">
                          <Calendar size={13} />
                        </span>
                        <span className="font-black text-sm text-slate-900 font-mono">
                          {c.competencia}
                        </span>
                      </div>
                      <p className="text-xs font-bold text-slate-800 mt-1 line-clamp-1">
                        {c.clientes?.razao_social || 'Cliente'}
                      </p>
                      <p className="text-[10px] text-slate-400 font-mono">
                        CNPJ: {formatarCnpjCpf(c.clientes?.cnpj || '')}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleExcluirConsultaSalva(c.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                      title="Excluir consulta arquivada"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>

                  <div className="p-3 bg-slate-50 rounded-xl grid grid-cols-2 gap-2 text-center border border-slate-100">
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Total de Notas</span>
                      <span className="text-base font-black text-slate-900">{c.total_notas}</span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Valor Total</span>
                      <span className="text-xs font-black text-emerald-700 font-mono">
                        {c.valor_total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                      </span>
                    </div>
                  </div>

                  {c.observacoes && (
                    <p className="text-[11px] text-slate-600 italic bg-slate-50/60 p-2 rounded-lg border border-slate-100">
                      "{c.observacoes}"
                    </p>
                  )}

                  <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-slate-100">
                    <span>Salvo em: {new Date(c.created_at).toLocaleDateString('pt-BR')}</span>
                    <button
                      type="button"
                      onClick={() => handleAbrirConsultaSalva(c)}
                      className="flex items-center gap-1 font-bold text-indigo-600 hover:text-indigo-800"
                    >
                      <span>Abrir Consulta</span>
                      <ArrowRight size={12} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Modal: Salvar Consulta no Histórico */}
      {modalSalvarOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-100 animate-in fade-in zoom-in duration-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div className="flex items-center gap-2 text-indigo-700">
                <FolderArchive size={20} />
                <h3 className="font-bold text-slate-900 text-base">Salvar Consulta no Histórico</h3>
              </div>
              <button
                type="button"
                onClick={() => setModalSalvarOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSalvarConsulta} className="space-y-4">
              <div className="p-3 bg-indigo-50 border border-indigo-100 rounded-xl text-xs text-indigo-900 space-y-1">
                <p><strong>Empresa:</strong> {clienteAtual?.razao_social}</p>
                <p><strong>Competência:</strong> {competencia}</p>
                <p><strong>Total de Registros:</strong> {notas.length} notas ({resumo.valorTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })})</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Anotação / Observações (Opcional):
                </label>
                <textarea
                  rows={3}
                  value={observacaoSalvar}
                  onChange={(e) => setObservacaoSalvar(e.target.value)}
                  placeholder="Ex: Fechamento fiscal conferido com a contabilidade..."
                  className="w-full text-xs text-slate-800 border border-slate-300 rounded-xl p-2.5 focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalSalvarOpen(false)}
                  disabled={salvandoConsulta}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvandoConsulta}
                  className="px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition shadow-xs"
                >
                  {salvandoConsulta ? 'Salvando...' : 'Confirmar e Arquivar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Interativo: Trazer XMLs para o Hub (Guia Entradas) */}
      {modalTrazerHubOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full border border-slate-200/80 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200">
            {/* Top gradient bar */}
            <div className="h-1.5 bg-gradient-to-r from-emerald-500 via-teal-500 to-indigo-600" />

            {/* Cabeçalho do Modal */}
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-100/80 flex items-center justify-center text-emerald-700 shadow-inner">
                  <Sparkles size={20} className={processandoTrazerHub ? 'animate-spin' : ''} />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                    Trazer XMLs da SEFAZ para o Hub
                    <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                      Guia Entradas
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    {clienteAtual?.razao_social || 'Empresa'} • Competência: {competencia === 'todas' ? 'Todas as Competências' : competencia}
                  </p>
                </div>
              </div>
              {!processandoTrazerHub && (
                <button
                  type="button"
                  onClick={() => setModalTrazerHubOpen(false)}
                  className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 transition"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Conteúdo Principal do Modal */}
            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              {/* Etapa 1: Explicação antes de iniciar */}
              {!processandoTrazerHub && !resumoFinalTrazerHub && (
                <div className="space-y-4">
                  <div className="p-4 bg-emerald-50/70 border border-emerald-200/80 rounded-2xl text-xs text-emerald-950 space-y-2">
                    <div className="flex items-center gap-2 font-bold text-emerald-900 text-sm">
                      <CheckCircle2 size={16} className="text-emerald-600" />
                      Automatização Integrada em Lote
                    </div>
                    <p className="text-emerald-800 leading-relaxed">
                      Ao iniciar o processo, o Hub executará sequencialmente para cada uma das <strong>{notasAlvoTrazerHub.length} notas de compras</strong> listadas:
                    </p>
                    <ul className="space-y-1.5 pl-4 list-disc text-emerald-900 text-[11px]">
                      <li><strong>Manifestação na SEFAZ:</strong> Registra a Ciência da Emissão (evento 210210) assinado com o certificado A1 da empresa.</li>
                      <li><strong>Obtenção do XML:</strong> Baixa o arquivo oficial completo (procNFe) do repositório da SEFAZ Nacional.</li>
                      <li><strong>Importação Automática:</strong> Insere os dados na tabela de <em>NF-e de Entradas</em> e salva o arquivo .xml no Storage.</li>
                      <li><strong>Segregação Tributária:</strong> Calcula e totaliza produtos com PIS/COFINS Monofásicos (CST 04 e 06).</li>
                    </ul>
                  </div>

                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-600">Total de notas a processar nesta execução:</span>
                    <span className="font-bold text-slate-900 text-sm">{notasAlvoTrazerHub.length} notas fiscais</span>
                  </div>
                </div>
              )}

              {/* Etapa 2: Barra de Progresso Real e Métricas em Tempo Real */}
              {(processandoTrazerHub || resumoFinalTrazerHub) && (
                <div className="space-y-4">
                  {/* Grid de 4 Cards Informativos */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Progresso</div>
                      <div className="text-base font-black text-slate-900">
                        {progressoTrazerHub.atual} / {progressoTrazerHub.total}
                      </div>
                      <div className="text-[11px] text-slate-500 font-medium">{progressoTrazerHub.porcentagem}% concluído</div>
                    </div>

                    <div className="bg-emerald-50/70 p-3 rounded-xl border border-emerald-200/80">
                      <div className="text-[10px] font-bold text-emerald-800 uppercase tracking-wider mb-0.5">Importadas</div>
                      <div className="text-base font-black text-emerald-900">
                        {progressoTrazerHub.sucesso}
                      </div>
                      <div className="text-[11px] text-emerald-700 font-medium">com sucesso</div>
                    </div>

                    <div className="bg-blue-50/70 p-3 rounded-xl border border-blue-200/80">
                      <div className="text-[10px] font-bold text-blue-800 uppercase tracking-wider mb-0.5">Tempo Decorrido</div>
                      <div className="text-base font-black text-blue-900 font-mono">
                        {formatarTempoMmSs(tempoTrazerHub.decorridoSegundos)}
                      </div>
                      <div className="text-[11px] text-blue-600 font-medium">cronômetro</div>
                    </div>

                    <div className="bg-amber-50/70 p-3 rounded-xl border border-amber-200/80">
                      <div className="text-[10px] font-bold text-amber-800 uppercase tracking-wider mb-0.5">Previsão Término</div>
                      <div className="text-base font-black text-amber-900 font-mono">
                        {processandoTrazerHub 
                          ? (tempoTrazerHub.restanteSegundos !== null ? '~' + formatarTempoMmSs(tempoTrazerHub.restanteSegundos) : 'Calculando...')
                          : 'Finalizado'}
                      </div>
                      <div className="text-[11px] text-amber-700 font-medium">tempo estimado</div>
                    </div>
                  </div>

                  {/* Barra de Progresso Real */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                      <span className="truncate pr-2">{progressoTrazerHub.etapa}</span>
                      <span className="text-indigo-600 font-mono shrink-0">{progressoTrazerHub.porcentagem}%</span>
                    </div>
                    <div className="w-full h-4 bg-slate-100 rounded-full overflow-hidden border border-slate-200 shadow-inner relative">
                      <div
                        className="h-full bg-gradient-to-r from-indigo-600 via-teal-500 to-emerald-500 rounded-full transition-all duration-300 relative overflow-hidden"
                        style={{ width: `${Math.max(5, progressoTrazerHub.porcentagem)}%` }}
                      >
                        {processandoTrazerHub && (
                          <div className="absolute inset-0 bg-white/20 animate-pulse w-full" />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Feed de Atividades / Log em Tempo Real */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <span>Console de Execução em Tempo Real:</span>
                      <span>{logTrazerHub.length} registro(s)</span>
                    </div>
                    <div
                      ref={logContainerRef}
                      className="max-h-52 overflow-y-auto bg-slate-900 text-slate-100 rounded-xl p-3 font-mono text-[11px] space-y-1.5 border border-slate-800 shadow-inner"
                    >
                      {logTrazerHub.length === 0 ? (
                        <div className="text-slate-500 italic py-2 text-center">Iniciando comunicação com a SEFAZ...</div>
                      ) : (
                        logTrazerHub.map((log, idx) => (
                          <div key={idx} className="flex items-start gap-2 leading-tight">
                            <span className="text-slate-400 shrink-0">[{log.hora}]</span>
                            <span className="shrink-0">{log.status === 'sucesso' ? '✅' : '❌'}</span>
                            <div className="flex-1 truncate">
                              <span className="text-slate-200 font-bold">NF-e #{log.numero || log.chave.substring(25, 34)}</span>
                              {log.fornecedor && <span className="text-slate-400"> • {log.fornecedor}</span>}
                              {log.valor ? <span className="text-emerald-400"> • {log.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span> : null}
                              {log.valorMonofasico ? <span className="text-teal-400"> (Monofásico: {log.valorMonofasico.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })})</span> : null}
                              <span className={`block text-[10px] ${log.status === 'sucesso' ? 'text-emerald-300/80' : 'text-rose-400'}`}>
                                ↳ {log.motivo}
                              </span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Resumo Final quando concluído */}
                  {resumoFinalTrazerHub && (
                    <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-950 space-y-2 animate-in fade-in">
                      <div className="flex items-center gap-2 font-bold text-emerald-900 text-sm">
                        <CheckCircle2 size={18} className="text-emerald-600" />
                        {resumoFinalTrazerHub.concluido ? 'Importação Concluída com Sucesso!' : 'Processo Interrompido pelo Usuário'}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 text-[11px]">
                        <p><strong>Total Importadas:</strong> {resumoFinalTrazerHub.totalSucesso} notas</p>
                        <p><strong>Valor Total:</strong> {resumoFinalTrazerHub.valorTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</p>
                        <p><strong>PIS/COFINS Monofásico:</strong> {resumoFinalTrazerHub.totalMonofasicos.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</p>
                        <p><strong>Ciências Registradas:</strong> {resumoFinalTrazerHub.totalManifestadas}</p>
                        <p><strong>Tempo Total:</strong> {resumoFinalTrazerHub.tempoTotalFormatado}</p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Rodapé com Botões de Ação */}
            <div className="p-5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-3">
              {!processandoTrazerHub && !resumoFinalTrazerHub ? (
                <>
                  <button
                    type="button"
                    onClick={() => setModalTrazerHubOpen(false)}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-xl transition"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleIniciarTrazerHub}
                    className="flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-bold rounded-xl transition shadow-md shadow-emerald-600/20"
                  >
                    <Play size={14} />
                    Iniciar Importação ({notasAlvoTrazerHub.length} notas)
                  </button>
                </>
              ) : processandoTrazerHub ? (
                <>
                  <div className="text-xs text-slate-500 font-medium flex items-center gap-2">
                    <RefreshCw size={14} className="animate-spin text-indigo-600" />
                    Processando com segurança e calculando previsão...
                  </div>
                  <button
                    type="button"
                    onClick={handleInterromperTrazerHub}
                    disabled={cancelarTrazerHub}
                    className="flex items-center gap-1.5 px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold rounded-xl transition disabled:opacity-50"
                  >
                    <Pause size={13} />
                    {cancelarTrazerHub ? 'Interrompendo...' : 'Pausar / Interromper'}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setModalTrazerHubOpen(false)}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200 rounded-xl transition"
                  >
                    Fechar e Atualizar DF-e
                  </button>
                  <a
                    href={`/dashboard/notas-fiscais/entradas/nfe?cliente=${selectedClienteId}&mes=${competencia !== 'todas' ? competencia : ''}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1.5 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl transition shadow-md shadow-indigo-600/20"
                  >
                    <ExternalLink size={14} />
                    Ir para NF-e de Entradas
                  </a>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
