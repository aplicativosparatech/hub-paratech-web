'use client'

import { useEffect, useState, useRef, useMemo } from 'react'
import { createClient } from '@/utils/supabase/client'
import { obterCompetenciaAnteriorBrasil, gerarOpcoesCompetenciaDinamicas } from '@/utils/dateBrasil'
import { 
  Users, Building2, AlertTriangle, Receipt, BarChart3, MapPin, 
  Sparkles, ShieldCheck, ArrowRight, Calendar, Filter, Clock, 
  CheckCircle2, RotateCcw, Layers, Package, FileArchive, Download,
  Search, Phone, ChevronDown, ChevronUp, Check, X as CloseIcon
} from 'lucide-react'
import Link from 'next/link'
import CertificadoAlertaBanner from '@/components/CertificadoAlertaBanner'
import FechamentoFiscalModal from '@/components/FechamentoFiscalModal'
import { useGlobalClient } from '@/components/GlobalClientContext'
import CleanDashboardView from '@/components/CleanDashboardView'

type TipoPeriodoDashboard = 'tudo' | 'mes_atual' | 'mes_anterior' | 'personalizado'

export default function DashboardPage() {
  const supabase = createClient()
  const { 
    interfaceMode, 
    selectedClienteId: globalClienteId, 
    setSelectedClienteId: setGlobalClienteId,
    selectedCliente: globalCliente 
  } = useGlobalClient()

  const [loading, setLoading] = useState(true)
  const [loadingNotas, setLoadingNotas] = useState(false)
  const [userRole, setUserRole] = useState<'admin' | 'contabilidade' | 'cliente'>('admin')
  const [isFicticioAtivo, setIsFicticioAtivo] = useState(false)
  const [certAlerta, setCertAlerta] = useState<any>(null)

  // Filtro de Período do Dashboard (do primeiro ao último XML)
  const [filtroPeriodo, setFiltroPeriodo] = useState<TipoPeriodoDashboard>('tudo')
  const [dataInicioPersonalizada, setDataInicioPersonalizada] = useState('')
  const [dataFimPersonalizada, setDataFimPersonalizada] = useState('')
  const [primeiroXmlData, setPrimeiroXmlData] = useState<string | null>(null)
  const [ultimoXmlData, setUltimoXmlData] = useState<string | null>(null)

  // Filtros de Cliente e Mês de Competência para Fechamento Fiscal (com busca por Nome, CNPJ e Telefone)
  const [listaClientes, setListaClientes] = useState<Array<{
    id: string
    razao_social: string
    nome_fantasia?: string
    cnpj: string
    whatsapp?: string
    cidade?: string
    uf?: string
  }>>([])
  const [selectedClienteId, setSelectedClienteId] = useState<string>('')
  const [mesCompetencia, setMesCompetencia] = useState<string>(() => obterCompetenciaAnteriorBrasil())
  const [isFechamentoModalOpen, setIsFechamentoModalOpen] = useState(false)
  const [termoBuscaCliente, setTermoBuscaCliente] = useState('')
  const [isOpenBuscaCliente, setIsOpenBuscaCliente] = useState(false)
  const dropdownClienteRef = useRef<HTMLDivElement>(null)

  const [metrics, setMetrics] = useState({
    clientes: 0,
    clientesParatech: 0,
    clientesContabilidade: 0,
    clientesReal: 0,
    contabilidades: 0,
    contabilidadesReal: 0,
    totalFaturas: 0,
    faturasEmDia: 0,
    faturasAtrasadas: 0,
    faturasEmDiaValor: 0,
    faturasAtrasadasValor: 0,
    pctAtraso: 0,
    nfQuantidade: 0,
    nfValor: 0,
    vendasQuantidade: 0,
    vendasValor: 0,
    comprasQuantidade: 0,
    comprasValor: 0,
    nfeSaidasQtd: 0,
    nfeSaidasValor: 0,
    nfceSaidasQtd: 0,
    nfceSaidasValor: 0,
    monofasicoValor: 0,
    relatorios: 0,
    cidades: 0,
    cidadesReal: 0
  })

  // Dados Reais para a Seção Inferior do Modo Clean
  const [evolucaoMensalReal, setEvolucaoMensalReal] = useState<Array<{ mesAno: string; label: string; mesAbreviado: string; valor: number }>>([])
  const [documentosRecentesReais, setDocumentosRecentesReais] = useState<Array<{ id: string; tipo: 'nfe' | 'nfce'; numero: string; valor: number; data_emissao: string; created_at: string; motivo_sefaz?: string; is_autorizada?: boolean; chave?: string }>>([])

  useEffect(() => {
    async function loadDashboard() {
      setLoading(true)
      try {
        // 1. Identifica usuário e role
        const { data: { user } } = await supabase.auth.getUser()
        let currentRole: 'admin' | 'contabilidade' | 'cliente' = 'cliente'
        let userRoleData: any = null
        if (user) {
          const { data: roleData } = await supabase.from('user_roles').select('*').eq('user_id', user.id).maybeSingle()
          userRoleData = roleData
          if (roleData?.role) {
            currentRole = roleData.role as any
          }
        }
        setUserRole(currentRole)

        // Busca alertas de certificado
        if (currentRole === 'cliente' && userRoleData?.cliente_id) {
          const { data: cliCert } = await supabase
            .from('clientes')
            .select('certificado_validade, razao_social, nome_fantasia, cnpj, configuracoes_hub(exibir_faixa_topo_certificado, exibir_certificados_cliente)')
            .eq('id', userRoleData.cliente_id)
            .single()
          if (cliCert?.certificado_validade) {
            const cfg = Array.isArray(cliCert.configuracoes_hub) ? cliCert.configuracoes_hub[0] : cliCert.configuracoes_hub
            setCertAlerta({
              validade: cliCert.certificado_validade,
              razaoSocial: cliCert.nome_fantasia || cliCert.razao_social,
              documento: cliCert.cnpj,
              config: cfg
            })
          }
        } else if (currentRole === 'contabilidade' && userRoleData?.contabilidade_id) {
          const { data: clisCert } = await supabase
            .from('clientes')
            .select('certificado_validade, razao_social, nome_fantasia, cnpj, configuracoes_hub(exibir_faixa_topo_certificado, exibir_certificados_contabilidade)')
            .eq('contabilidade_id', userRoleData.contabilidade_id)
            .not('certificado_validade', 'is', null)
          
          const primeiroVencendo = (clisCert || []).find(c => {
            if (!c.certificado_validade) return false
            const diff = Math.ceil((new Date(c.certificado_validade).getTime() - new Date().getTime()) / (1000 * 3600 * 24))
            return diff <= 45
          })
          if (primeiroVencendo) {
            const cfg = Array.isArray(primeiroVencendo.configuracoes_hub) ? primeiroVencendo.configuracoes_hub[0] : primeiroVencendo.configuracoes_hub
            setCertAlerta({
              validade: primeiroVencendo.certificado_validade,
              razaoSocial: primeiroVencendo.nome_fantasia || primeiroVencendo.razao_social,
              documento: primeiroVencendo.cnpj,
              config: cfg
            })
          }
        } else if (currentRole === 'admin') {
          const { data: clisCert } = await supabase
            .from('clientes')
            .select('certificado_validade, razao_social, nome_fantasia, cnpj, configuracoes_hub(exibir_faixa_topo_certificado)')
            .not('certificado_validade', 'is', null)
          
          const primeiroVencendo = (clisCert || []).find(c => {
            if (!c.certificado_validade) return false
            const diff = Math.ceil((new Date(c.certificado_validade).getTime() - new Date().getTime()) / (1000 * 3600 * 24))
            return diff <= 45
          })
          if (primeiroVencendo) {
            const cfg = Array.isArray(primeiroVencendo.configuracoes_hub) ? primeiroVencendo.configuracoes_hub[0] : primeiroVencendo.configuracoes_hub
            setCertAlerta({
              validade: primeiroVencendo.certificado_validade,
              razaoSocial: primeiroVencendo.nome_fantasia || primeiroVencendo.razao_social,
              documento: primeiroVencendo.cnpj,
              config: cfg
            })
          }
        }

        // 2. Busca configuração geral de valores fictícios
        const { data: geralConfig } = await supabase
          .from('configuracoes_portal_geral')
          .select('*')
          .eq('id', 1)
          .maybeSingle()

        const ficticioLigado = Boolean(geralConfig?.valores_ficticios_ativos)
        setIsFicticioAtivo(ficticioLigado)

        // 3. Calcula os valores REAIS das notas fiscais e módulos do portal
        const hojeStr = new Date().toISOString().split('T')[0]

        // Consultas de Clientes, Contabilidades, Faturas, etc.
        let qClientesLista = supabase.from('clientes').select('id, razao_social, nome_fantasia, cnpj, whatsapp, cidade, uf, valor_mensalidade, dia_vencimento, is_ativo', { count: 'exact' }).order('razao_social', { ascending: true })
        if (currentRole === 'cliente' && userRoleData?.cliente_id) {
          qClientesLista = qClientesLista.eq('id', userRoleData.cliente_id)
        } else if (currentRole === 'contabilidade' && userRoleData?.contabilidade_id) {
          qClientesLista = qClientesLista.eq('contabilidade_id', userRoleData.contabilidade_id)
        }

        const [
          clientesRes,
          clientesTotalHubRes,
          contabRes,
          cidadesClientesRes,
          cidadesContabRes
        ] = await Promise.all([
          qClientesLista,
          supabase.from('clientes').select('id', { count: 'exact', head: true }),
          supabase.from('contabilidades').select('id', { count: 'exact', head: true }),
          supabase.from('clientes').select('cidade').not('cidade', 'is', null),
          supabase.from('contabilidades').select('cidade').not('cidade', 'is', null)
        ])

        // Popula clientes para o Seletor de Fechamento Fiscal
        const clisData = (clientesRes.data || []) as any[]
        setListaClientes(clisData)
        if (clisData.length > 0) {
          setSelectedClienteId(prev => {
            if (currentRole === 'cliente' && userRoleData?.cliente_id) {
              return userRoleData.cliente_id
            }
            if (globalClienteId && clisData.some(c => c.id === globalClienteId)) {
              return globalClienteId
            }
            if (prev && clisData.some(c => c.id === prev)) return prev
            const saved = typeof window !== 'undefined' ? localStorage.getItem('hub_paratech_global_cliente') : null
            if (saved && clisData.some(c => c.id === saved)) return saved
            return clisData[0].id
          })
        }

        // IDs dos clientes vinculados à contabilidade (para isolar estritamente os dados dela)
        const clientesContabilidadeIds = currentRole === 'contabilidade' ? clisData.map(c => c.id) : []
        const totalClientesContabilidadeReal = currentRole === 'contabilidade' ? clisData.length : 0

        // Total real de clientes de todo o Hub Paratech
        const totalClientesHubReal = clientesTotalHubRes.count || 0

        // REGRA DE OURO: O ADMINISTRADOR NUNCA USA DADOS FICTÍCIOS! SEMPRE 100% REAL!
        // Fictício é APENAS para contabilidade e cliente quando a opção estiver ativada nas configurações.
        const totalClientesParatech = (currentRole !== 'admin' && ficticioLigado && Number(geralConfig?.ficticio_clientes) > 0)
          ? Number(geralConfig.ficticio_clientes)
          : totalClientesHubReal

        // Total de contabilidades (Admin sempre real; terceiros fictício se habilitado)
        const contabilidadesRealCount = contabRes.count || 0
        const totalContabilidades = (currentRole !== 'admin' && ficticioLigado && Number(geralConfig?.ficticio_contabilidades) > 0)
          ? Number(geralConfig.ficticio_contabilidades)
          : contabilidadesRealCount

        // Cidades distintas atendidas (Admin sempre real; terceiros fictício se habilitado)
        const cidadesSet = new Set<string>()
        ;(cidadesClientesRes.data || []).forEach(c => {
          if (c.cidade && c.cidade.trim()) cidadesSet.add(c.cidade.trim().toUpperCase())
        })
        ;(cidadesContabRes.data || []).forEach(c => {
          if (c.cidade && c.cidade.trim()) cidadesSet.add(c.cidade.trim().toUpperCase())
        })
        const cidadesRealCount = Math.max(cidadesSet.size, totalClientesHubReal > 0 ? 1 : 0)
        const totalCidades = (currentRole !== 'admin' && ficticioLigado && Number(geralConfig?.ficticio_cidades) > 0)
          ? Number(geralConfig.ficticio_cidades)
          : cidadesRealCount

        // Faturas: busca faturas e valores reais
        let qFaturas = supabase.from('faturas').select('id, status, data_vencimento, valor, cliente_id')
        if (currentRole === 'cliente' && userRoleData?.cliente_id) {
          qFaturas = qFaturas.eq('cliente_id', userRoleData.cliente_id)
        } else if (currentRole === 'contabilidade' && userRoleData?.contabilidade_id) {
          if (clientesContabilidadeIds.length > 0) {
            qFaturas = qFaturas.in('cliente_id', clientesContabilidadeIds)
          } else {
            qFaturas = qFaturas.eq('cliente_id', '00000000-0000-0000-0000-000000000000')
          }
        }

        const { data: faturasData } = await qFaturas
        const listaFaturas = faturasData || []

        let faturasAtrasadasRealCount = 0
        let faturasEmDiaRealCount = 0
        let faturasAtrasadasValorReal = 0
        let faturasEmDiaValorReal = 0

        if (listaFaturas.length > 0) {
          listaFaturas.forEach(f => {
            const valNum = Number(f.valor) || 0
            const isAtrasada = f.status === 'pendente' && f.data_vencimento && f.data_vencimento < hojeStr
            if (isAtrasada) {
              faturasAtrasadasRealCount++
              faturasAtrasadasValorReal += valNum
            } else {
              faturasEmDiaRealCount++
              faturasEmDiaValorReal += valNum
            }
          })
        } else {
          // Quando não há faturas geradas na tabela 'faturas', calcula com base na carteira de clientes ativos e seus vencimentos
          const hojeDia = new Date().getDate()
          clisData.forEach(c => {
            const valNum = Number(c.valor_mensalidade) || 0
            const diaVenc = Number(c.dia_vencimento) || 10
            if (hojeDia > diaVenc) {
              faturasAtrasadasRealCount++
              faturasAtrasadasValorReal += valNum
            } else {
              faturasEmDiaRealCount++
              faturasEmDiaValorReal += valNum
            }
          })
        }

        // Se houver mensalidades cadastradas e nenhuma fatura registrada ainda, garante o valor em dia/atrasado
        if (faturasEmDiaValorReal === 0 && faturasAtrasadasValorReal === 0) {
          const totalMensalidades = clisData.reduce((acc, c) => acc + (Number(c.valor_mensalidade) || 0), 0)
          faturasEmDiaValorReal = totalMensalidades
          faturasEmDiaRealCount = clisData.length
        }

        // Base de Clientes de Referência (Admin sempre real; terceiros fictício se ativado)
        const baseClientesTotal = currentRole === 'admin' ? totalClientesHubReal : totalClientesParatech

        // Quantidade de Faturas em Atraso (Admin sempre real; terceiros fictício se habilitado)
        let faturasAtrasadasQtd = faturasAtrasadasRealCount
        if (currentRole !== 'admin' && ficticioLigado && Number(geralConfig?.ficticio_faturas_atrasadas) > 0) {
          faturasAtrasadasQtd = Number(geralConfig.ficticio_faturas_atrasadas)
        }

        // Faturas Em Dia: total de clientes menos faturas em atraso
        const faturasEmDiaQtd = currentRole === 'admin'
          ? faturasEmDiaRealCount
          : Math.max(0, baseClientesTotal - faturasAtrasadasQtd)

        // Total de Faturas exibido no topo do card
        const totalFaturas = currentRole === 'admin'
          ? (faturasEmDiaQtd + faturasAtrasadasQtd)
          : Math.max(baseClientesTotal, faturasEmDiaQtd + faturasAtrasadasQtd)

        // Percentual de atraso calculado sobre a base total
        const pctAtraso = totalFaturas > 0 ? (faturasAtrasadasQtd / totalFaturas) * 100 : 0

        // Carrega volume de notas fiscais respeitando o período selecionado e o escopo da contabilidade
        let qNfeSaidas = supabase.from('nfe_saidas').select('id, valor, valor_monofasico, data_emissao')
        let qNfceSaidas = supabase.from('nfce_saidas').select('id, valor, valor_monofasico, data_emissao')
        let qNfeEntradas = supabase.from('nfe_entradas').select('id, valor, data_emissao')
        let qArquivosXml = supabase.from('arquivos_xml').select('id', { count: 'exact', head: true })

        const clienteFiltroId = (currentRole === 'cliente' && userRoleData?.cliente_id) || globalClienteId || null
        if (clienteFiltroId) {
          qNfeSaidas = qNfeSaidas.eq('cliente_id', clienteFiltroId)
          qNfceSaidas = qNfceSaidas.eq('cliente_id', clienteFiltroId)
          qNfeEntradas = qNfeEntradas.eq('cliente_id', clienteFiltroId)
          qArquivosXml = qArquivosXml.eq('cliente_id', clienteFiltroId)
        } else if (currentRole === 'contabilidade' && userRoleData?.contabilidade_id) {
          // Contabilidade logada: traz SEMPRE os totais dos clientes da contabilidade logada
          if (clientesContabilidadeIds.length > 0) {
            qNfeSaidas = qNfeSaidas.in('cliente_id', clientesContabilidadeIds)
            qNfceSaidas = qNfceSaidas.in('cliente_id', clientesContabilidadeIds)
            qNfeEntradas = qNfeEntradas.in('cliente_id', clientesContabilidadeIds)
            qArquivosXml = qArquivosXml.in('cliente_id', clientesContabilidadeIds)
          } else {
            qNfeSaidas = qNfeSaidas.eq('cliente_id', '00000000-0000-0000-0000-000000000000')
            qNfceSaidas = qNfceSaidas.eq('cliente_id', '00000000-0000-0000-0000-000000000000')
            qNfeEntradas = qNfeEntradas.eq('cliente_id', '00000000-0000-0000-0000-000000000000')
            qArquivosXml = qArquivosXml.eq('cliente_id', '00000000-0000-0000-0000-000000000000')
          }
        }

        // Busca datas extremas (1º XML e Último XML emitidos dentro do escopo selecionado)
        try {
          let qMinNota = supabase.from('nfce_saidas').select('data_emissao').order('data_emissao', { ascending: true }).limit(1)
          let qMaxNota = supabase.from('nfce_saidas').select('data_emissao').order('data_emissao', { ascending: false }).limit(1)
          if (clienteFiltroId) {
            qMinNota = qMinNota.eq('cliente_id', clienteFiltroId)
            qMaxNota = qMaxNota.eq('cliente_id', clienteFiltroId)
          } else if (currentRole === 'contabilidade' && userRoleData?.contabilidade_id) {
            if (clientesContabilidadeIds.length > 0) {
              qMinNota = qMinNota.in('cliente_id', clientesContabilidadeIds)
              qMaxNota = qMaxNota.in('cliente_id', clientesContabilidadeIds)
            }
          }
          const [resMinNota, resMaxNota] = await Promise.all([qMinNota, qMaxNota])
          if (resMinNota.data && resMinNota.data.length > 0 && resMinNota.data[0].data_emissao) {
            setPrimeiroXmlData(new Date(resMinNota.data[0].data_emissao).toLocaleDateString('pt-BR'))
          }
          if (resMaxNota.data && resMaxNota.data.length > 0 && resMaxNota.data[0].data_emissao) {
            setUltimoXmlData(new Date(resMaxNota.data[0].data_emissao).toLocaleDateString('pt-BR'))
          }
        } catch (e) {
          console.warn('Erro ao obter datas extremas de XMLs:', e)
        }

        // Aplica filtro de período
        if (filtroPeriodo === 'mes_atual') {
          const agora = new Date()
          const ano = agora.getFullYear()
          const mes = agora.getMonth()
          const inicio = new Date(ano, mes, 1).toISOString()
          const fim = new Date(ano, mes + 1, 0, 23, 59, 59, 999).toISOString()
          qNfeSaidas = qNfeSaidas.gte('data_emissao', inicio).lte('data_emissao', fim)
          qNfceSaidas = qNfceSaidas.gte('data_emissao', inicio).lte('data_emissao', fim)
          qNfeEntradas = qNfeEntradas.gte('data_emissao', inicio).lte('data_emissao', fim)
        } else if (filtroPeriodo === 'mes_anterior') {
          const agora = new Date()
          const ano = agora.getFullYear()
          const mesAnterior = agora.getMonth() - 1
          const inicio = new Date(ano, mesAnterior, 1).toISOString()
          const fim = new Date(ano, mesAnterior + 1, 0, 23, 59, 59, 999).toISOString()
          qNfeSaidas = qNfeSaidas.gte('data_emissao', inicio).lte('data_emissao', fim)
          qNfceSaidas = qNfceSaidas.gte('data_emissao', inicio).lte('data_emissao', fim)
          qNfeEntradas = qNfeEntradas.gte('data_emissao', inicio).lte('data_emissao', fim)
        } else if (filtroPeriodo === 'personalizado' && dataInicioPersonalizada && dataFimPersonalizada) {
          const inicio = `${dataInicioPersonalizada}T00:00:00-03:00`
          const fim = `${dataFimPersonalizada}T23:59:59.999-03:00`
          qNfeSaidas = qNfeSaidas.gte('data_emissao', new Date(inicio).toISOString()).lte('data_emissao', new Date(fim).toISOString())
          qNfceSaidas = qNfceSaidas.gte('data_emissao', new Date(inicio).toISOString()).lte('data_emissao', new Date(fim).toISOString())
          qNfeEntradas = qNfeEntradas.gte('data_emissao', new Date(inicio).toISOString()).lte('data_emissao', new Date(fim).toISOString())
        }

        // Função auxiliar para agregação resiliente de grandes volumes superando o limite de 1000 linhas
        async function fetchAgregadoNotas(queryBase: any) {
          let count = 0
          let totalValor = 0
          let totalMonofasico = 0
          const pageSize = 1000
          let from = 0
          let hasMore = true

          while (hasMore) {
            const { data, error } = await queryBase.range(from, from + pageSize - 1)
            if (error || !data || data.length === 0) break
            count += data.length
            for (const item of data) {
              totalValor += Number(item.valor) || 0
              if (item.valor_monofasico) totalMonofasico += Number(item.valor_monofasico) || 0
            }
            from += pageSize
            if (data.length < pageSize) hasMore = false
          }
          return { count, totalValor, totalMonofasico }
        }

        const [nfeAgregado, nfceAgregado, nfeEntradasAgregado, xmlsRes] = await Promise.all([
          fetchAgregadoNotas(qNfeSaidas),
          fetchAgregadoNotas(qNfceSaidas),
          fetchAgregadoNotas(qNfeEntradas),
          qArquivosXml
        ])

        const nfeCount = nfeAgregado.count
        const nfeTotal = nfeAgregado.totalValor

        const nfceCount = nfceAgregado.count
        const nfceTotal = nfceAgregado.totalValor

        const nfeEntradasCount = nfeEntradasAgregado.count
        const nfeEntradasTotal = nfeEntradasAgregado.totalValor

        // Documentos de Vendas (Saídas: NF-e 55 + NFC-e 65)
        const vendasQuantidade = nfeCount + nfceCount
        const vendasValor = nfeTotal + nfceTotal

        // Documentos de Compras (Entradas: NF-e 55)
        const comprasQuantidade = nfeEntradasCount
        const comprasValor = nfeEntradasTotal

        const totalNFQuantidade = vendasQuantidade + comprasQuantidade
        const totalNFValor = vendasValor + comprasValor

        // Monofásicos apurados reais
        const monofasicoTotal = nfeAgregado.totalMonofasico + nfceAgregado.totalMonofasico

        const totalRelatorios = (xmlsRes.count || 0) > 0 ? (xmlsRes.count || 0) : totalNFQuantidade

        setMetrics({
          clientes: totalClientesParatech,
          clientesParatech: totalClientesParatech,
          clientesContabilidade: totalClientesContabilidadeReal,
          clientesReal: totalClientesHubReal,
          contabilidades: totalContabilidades,
          contabilidadesReal: contabilidadesRealCount,
          totalFaturas,
          faturasEmDia: faturasEmDiaQtd,
          faturasAtrasadas: faturasAtrasadasQtd,
          faturasEmDiaValor: faturasEmDiaValorReal,
          faturasAtrasadasValor: faturasAtrasadasValorReal,
          pctAtraso,
          nfQuantidade: totalNFQuantidade,
          nfValor: totalNFValor,
          vendasQuantidade,
          vendasValor,
          comprasQuantidade,
          comprasValor,
          nfeSaidasQtd: nfeCount,
          nfeSaidasValor: nfeTotal,
          nfceSaidasQtd: nfceCount,
          nfceSaidasValor: nfceTotal,
          monofasicoValor: monofasicoTotal,
          relatorios: totalRelatorios,
          cidades: totalCidades,
          cidadesReal: cidadesRealCount
        })

        // 4. Carrega dados REAIS para a seção inferior do Modo Clean (Gráfico 12M e Top 5 Documentos)
        try {
          // Últimos 12 meses
          const dataLimite12m = new Date()
          dataLimite12m.setMonth(dataLimite12m.getMonth() - 11)
          dataLimite12m.setDate(1)
          dataLimite12m.setHours(0, 0, 0, 0)
          const dataLimiteIso = dataLimite12m.toISOString()

          let qNfe12m = supabase.from('nfe_saidas').select('valor, data_emissao').gte('data_emissao', dataLimiteIso)
          let qNfce12m = supabase.from('nfce_saidas').select('valor, data_emissao').gte('data_emissao', dataLimiteIso)

          // 5 Documentos mais recentes (NF-e e NFC-e)
          let qNfeRecentes = supabase
            .from('nfe_saidas')
            .select('id, numero, valor, data_emissao, created_at, motivo_sefaz, is_autorizada, chave')
            .order('data_emissao', { ascending: false })
            .limit(5)

          let qNfceRecentes = supabase
            .from('nfce_saidas')
            .select('id, numero, valor, data_emissao, created_at, motivo_sefaz, is_autorizada, chave')
            .order('data_emissao', { ascending: false })
            .limit(5)

          if (clienteFiltroId) {
            qNfe12m = qNfe12m.eq('cliente_id', clienteFiltroId)
            qNfce12m = qNfce12m.eq('cliente_id', clienteFiltroId)
            qNfeRecentes = qNfeRecentes.eq('cliente_id', clienteFiltroId)
            qNfceRecentes = qNfceRecentes.eq('cliente_id', clienteFiltroId)
          } else if (currentRole === 'contabilidade' && userRoleData?.contabilidade_id) {
            if (clientesContabilidadeIds.length > 0) {
              qNfe12m = qNfe12m.in('cliente_id', clientesContabilidadeIds)
              qNfce12m = qNfce12m.in('cliente_id', clientesContabilidadeIds)
              qNfeRecentes = qNfeRecentes.in('cliente_id', clientesContabilidadeIds)
              qNfceRecentes = qNfceRecentes.in('cliente_id', clientesContabilidadeIds)
            } else {
              qNfe12m = qNfe12m.eq('cliente_id', '00000000-0000-0000-0000-000000000000')
              qNfce12m = qNfce12m.eq('cliente_id', '00000000-0000-0000-0000-000000000000')
              qNfeRecentes = qNfeRecentes.eq('cliente_id', '00000000-0000-0000-0000-000000000000')
              qNfceRecentes = qNfceRecentes.eq('cliente_id', '00000000-0000-0000-0000-000000000000')
            }
          }

          async function fetchAll12m(queryBase: any) {
            const allItems: any[] = []
            let from = 0
            const pageSize = 1000
            let hasMore = true
            while (hasMore) {
              const { data, error } = await queryBase.range(from, from + pageSize - 1)
              if (error || !data || data.length === 0) break
              allItems.push(...data)
              from += pageSize
              if (data.length < pageSize) hasMore = false
            }
            return allItems
          }

          const [listaNfe12m, listaNfce12m, resNfeRecentes, resNfceRecentes] = await Promise.all([
            fetchAll12m(qNfe12m),
            fetchAll12m(qNfce12m),
            qNfeRecentes,
            qNfceRecentes
          ])

          // Agrupa totais por mês YYYY-MM
          const mesTotais: Record<string, number> = {}
          const somarNoMes = (lista: any[]) => {
            (lista || []).forEach(item => {
              if (!item.data_emissao) return
              const ym = item.data_emissao.substring(0, 7) // '2026-09'
              mesTotais[ym] = (mesTotais[ym] || 0) + (Number(item.valor) || 0)
            })
          }
          somarNoMes(listaNfe12m)
          somarNoMes(listaNfce12m)

          // Gera a lista dos 12 meses cronológicos
          const nomesMesesExtenso = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
          const nomesMesesAbrev = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

          const lista12m = []
          const hoje = new Date()
          for (let i = 11; i >= 0; i--) {
            const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1)
            const ano = d.getFullYear()
            const mesIdx = d.getMonth()
            const ym = `${ano}-${String(mesIdx + 1).padStart(2, '0')}`
            const label = `${nomesMesesExtenso[mesIdx]}/${String(ano).slice(-2)}`
            const mesAbreviado = nomesMesesAbrev[mesIdx]
            lista12m.push({
              mesAno: ym,
              label,
              mesAbreviado,
              valor: mesTotais[ym] || 0
            })
          }
          setEvolucaoMensalReal(lista12m)

          // Documentos Recentes ordenados por data decrescente
          const combinados = [
            ...(resNfeRecentes.data || []).map((n: any) => ({ ...n, tipo: 'nfe' as const })),
            ...(resNfceRecentes.data || []).map((n: any) => ({ ...n, tipo: 'nfce' as const }))
          ]
          combinados.sort((a, b) => {
            const dtA = new Date(a.data_emissao || a.created_at).getTime()
            const dtB = new Date(b.data_emissao || b.created_at).getTime()
            return dtB - dtA
          })
          setDocumentosRecentesReais(combinados.slice(0, 5))

        } catch (errClean) {
          console.error('Erro ao carregar dados do Modo Clean:', errClean)
        }

      } catch (err) {
        console.error('Erro ao carregar dados do dashboard:', err)
      } finally {
        setLoading(false)
        setLoadingNotas(false)
      }
    }

    loadDashboard()
  }, [filtroPeriodo, dataInicioPersonalizada, dataFimPersonalizada, globalClienteId])

  // Mantém a empresa do Fechamento Fiscal sincronizada sempre que a empresa Global mudar
  useEffect(() => {
    if (userRole === 'cliente') return
    if (globalClienteId && (listaClientes.length === 0 || listaClientes.some(c => c.id === globalClienteId))) {
      setSelectedClienteId(prev => (prev === globalClienteId ? prev : globalClienteId))
    }
  }, [globalClienteId, listaClientes, userRole])

  // Determina a cor do card de faturas segundo as regras solicitadas:
  // - Amarelo quando tiver >= 20% e < 50%
  // - Laranja quando tiver 50%
  // - Vermelho quando tiver mais de 50% (> 50%)
  // - Verde quando < 20% (ou 0)
  const getFaturasStatus = () => {
    const { totalFaturas, faturasAtrasadas, pctAtraso } = metrics
    if (totalFaturas === 0) {
      return {
        cor: 'verde',
        label: 'Tudo em dia (0 pendências)',
        badgeBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        textCor: 'text-emerald-700',
        iconBg: 'bg-emerald-50 text-emerald-600'
      }
    }
    if (pctAtraso > 50) {
      return {
        cor: 'vermelho',
        label: `${pctAtraso.toFixed(0)}% em atraso (Crítico)`,
        badgeBg: 'bg-red-50 text-red-700 border-red-200',
        textCor: 'text-red-600',
        iconBg: 'bg-red-50 text-red-600'
      }
    }
    if (pctAtraso >= 50) {
      return {
        cor: 'laranja',
        label: `${pctAtraso.toFixed(0)}% em atraso (Alerta)`,
        badgeBg: 'bg-orange-50 text-orange-700 border-orange-200',
        textCor: 'text-orange-600',
        iconBg: 'bg-orange-50 text-orange-600'
      }
    }
    if (pctAtraso >= 20) {
      return {
        cor: 'amarelo',
        label: `${pctAtraso.toFixed(0)}% em atraso (Atenção)`,
        badgeBg: 'bg-amber-50 text-amber-800 border-amber-200',
        textCor: 'text-amber-600',
        iconBg: 'bg-amber-50 text-amber-600'
      }
    }
    return {
      cor: 'verde',
      label: faturasAtrasadas > 0 ? `${faturasAtrasadas} em atraso (${pctAtraso.toFixed(0)}%)` : 'Tudo em dia (0% atraso)',
      badgeBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      textCor: 'text-emerald-600',
      iconBg: 'bg-emerald-50 text-emerald-600'
    }
  }

  const faturasStatus = getFaturasStatus()

  // Opções dinâmicas de Mês de Competência (sempre inclui o mês corrente e últimos 24 meses no fuso de Brasília)
  const mesesOpcoes = useMemo(() => gerarOpcoesCompetenciaDinamicas(24), [])

  const clienteFechamentoId = (userRole !== 'cliente' && globalClienteId) ? globalClienteId : selectedClienteId
  const clienteSelecionadoObj = listaClientes.find(c => c.id === clienteFechamentoId) || (globalCliente?.id === clienteFechamentoId ? globalCliente : null)
  const clienteNomeExibicao = clienteSelecionadoObj
    ? (clienteSelecionadoObj.nome_fantasia || clienteSelecionadoObj.razao_social)
    : 'Selecione uma Empresa'
  const mesCompetenciaLabel = mesesOpcoes.find(m => m.valor === mesCompetencia)?.label || mesCompetencia

  // Fecha modal de busca de cliente ao pressionar ESC
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && isOpenBuscaCliente) {
        setIsOpenBuscaCliente(false)
        setTermoBuscaCliente('')
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpenBuscaCliente])

  // Filtragem inteligente de clientes por Nome, Fantasia, CNPJ, Cidade ou Telefone/WhatsApp (insensível a acentos)
  const normalize = (str: string) => (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

  const clientesFiltrados = listaClientes.filter(c => {
    if (!termoBuscaCliente.trim()) return true
    const term = normalize(termoBuscaCliente)
    const cleanDigits = termoBuscaCliente.replace(/\D/g, '')

    const normRazao = normalize(c.razao_social)
    const normFantasia = normalize(c.nome_fantasia || '')
    const normCidade = normalize(c.cidade || '')
    const cleanCnpj = (c.cnpj || '').replace(/\D/g, '')
    const cleanWhatsapp = (c.whatsapp || '').replace(/\D/g, '')

    const matchNome = normRazao.includes(term) || normFantasia.includes(term) || normCidade.includes(term)
    const matchCnpj = (c.cnpj || '').toLowerCase().includes(term) || (cleanDigits.length >= 2 && cleanCnpj.includes(cleanDigits))
    const matchTelefone = (c.whatsapp || '').includes(term) || (cleanDigits.length >= 2 && cleanWhatsapp.includes(cleanDigits))

    return Boolean(matchNome || matchCnpj || matchTelefone)
  })

  // =========================================================================
  // MODO CLEAN: RENDERIZA O DASHBOARD MINIMALISTA ESTRITAMENTE CONFORME MOCKUP 1
  // =========================================================================
  if (interfaceMode === 'clean') {
    return (
      <CleanDashboardView
        metrics={metrics}
        certAlerta={certAlerta}
        listaClientes={listaClientes}
        selectedClienteId={globalClienteId || selectedClienteId}
        setSelectedClienteId={(id) => {
          setSelectedClienteId(id)
          setGlobalClienteId(id)
        }}
        mesCompetencia={mesCompetencia}
        setMesCompetencia={setMesCompetencia}
        isFechamentoModalOpen={isFechamentoModalOpen}
        setIsFechamentoModalOpen={setIsFechamentoModalOpen}
        mesesOpcoes={mesesOpcoes}
        evolucaoMensal={evolucaoMensalReal}
        documentosRecentes={documentosRecentesReais}
      />
    )
  }

  // =========================================================================
  // MODO CLÁSSICO: RENDERIZA O DASHBOARD ORIGINAL COM TODOS OS 8 CARDS & SANFONA
  // =========================================================================
  return (
    <div className="p-6 sm:p-8 space-y-6">
      
      {/* Cabeçalho */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">Visão Geral</h1>
          <p className="text-slate-500 text-sm mt-1">
            Painel consolidado de inteligência fiscal e gestão operacional do Hub Paratech.
          </p>
        </div>
      </header>

      {/* Barra de Filtro de Período para Volume de XMLs e Notas */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl shrink-0">
            <Filter size={18} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                Volume de XMLs & Período
              </span>
              {primeiroXmlData && ultimoXmlData && (
                <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-100 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                  <Clock size={11} className="text-indigo-600" />
                  Base: 1º XML ({primeiroXmlData}) até o último ({ultimoXmlData})
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Consolide o volume de notas processadas no portal por período ou histórico global.
            </p>
          </div>
        </div>

        {/* Botões de Seleção do Período */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setFiltroPeriodo('tudo')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              filtroPeriodo === 'tudo'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            <Layers size={13} />
            Todo o Histórico (1º ao Último XML)
          </button>

          <button
            onClick={() => setFiltroPeriodo('mes_anterior')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              filtroPeriodo === 'mes_anterior'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            <Clock size={13} />
            Mês Anterior (Set/2026)
          </button>

          <button
            onClick={() => setFiltroPeriodo('mes_atual')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              filtroPeriodo === 'mes_atual'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            <Calendar size={13} />
            Mês Atual (Out/2026)
          </button>

          <button
            onClick={() => setFiltroPeriodo('personalizado')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              filtroPeriodo === 'personalizado'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            <Filter size={13} />
            Personalizado
          </button>
        </div>

        {/* Inputs de Data para Período Personalizado */}
        {filtroPeriodo === 'personalizado' && (
          <div className="flex items-center gap-2 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-100 w-full lg:w-auto">
            <input
              type="date"
              value={dataInicioPersonalizada}
              onChange={(e) => setDataInicioPersonalizada(e.target.value)}
              className="bg-slate-50 border border-slate-200 px-2.5 py-1.5 rounded-xl text-xs text-slate-800 font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-none"
            />
            <span className="text-slate-400 text-xs">até</span>
            <input
              type="date"
              value={dataFimPersonalizada}
              onChange={(e) => setDataFimPersonalizada(e.target.value)}
              className="bg-slate-50 border border-slate-200 px-2.5 py-1.5 rounded-xl text-xs text-slate-800 font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-none"
            />
          </div>
        )}
      </div>

      {/* Faixa Vermelha de Alerta de Certificado Digital */}
      {certAlerta && (
        <CertificadoAlertaBanner 
          validade={certAlerta.validade}
          razaoSocial={certAlerta.razaoSocial}
          documento={certAlerta.documento}
          userRole={userRole}
          config={certAlerta.config}
        />
      )}

      {/* Grid de Cards Compactos (6 Cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5 sm:gap-4">
        
        {/* CARD 1: TOTAL DE CLIENTES */}
        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-slate-300 transition flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider truncate" title="Total de Clientes">
              Total de Clientes
            </span>
            <div className="p-1.5 bg-blue-50 text-blue-600 rounded-lg shrink-0">
              <Users size={16} />
            </div>
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <p className="text-2xl sm:text-3xl font-black text-slate-800">
                {loading ? '...' : (userRole === 'admin' ? metrics.clientesReal : metrics.clientesParatech).toLocaleString('pt-BR')}
              </p>
            </div>
            <div className="flex items-center justify-between mt-1 text-[11px] text-slate-400 font-medium">
              <span>Empresas ativas</span>
            </div>

            {/* Destaque da Quantidade da Contabilidade Logada no mesmo Card */}
            {userRole === 'contabilidade' && (
              <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                <span className="text-slate-500 font-medium">Sua Carteira:</span>
                <span className="font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-100">
                  {metrics.clientesContabilidade} {metrics.clientesContabilidade === 1 ? 'cliente vinculado' : 'clientes vinculados'}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* CARD 2: CONTABILIDADES */}
        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-slate-300 transition flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Contabilidades
            </span>
            <div className="p-1.5 bg-purple-50 text-purple-600 rounded-lg shrink-0">
              <Building2 size={16} />
            </div>
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <p className="text-2xl sm:text-3xl font-black text-slate-800">
                {loading ? '...' : (userRole === 'admin' ? metrics.contabilidadesReal : metrics.contabilidades).toLocaleString('pt-BR')}
              </p>
            </div>
            <div className="flex items-center justify-between mt-1 text-[11px] text-slate-400 font-medium">
              <span>Escritórios parceiros</span>
            </div>
          </div>
        </div>

        {/* CARD 3: STATUS DAS FATURAS & COBRANÇAS */}
        <div className={`bg-white p-4 sm:p-5 rounded-2xl border transition flex flex-col justify-between shadow-xs ${
          faturasStatus.cor === 'vermelho' ? 'border-red-300 hover:border-red-400' :
          faturasStatus.cor === 'laranja' ? 'border-orange-300 hover:border-orange-400' :
          faturasStatus.cor === 'amarelo' ? 'border-amber-300 hover:border-amber-400' :
          'border-slate-200 hover:border-slate-300'
        }`}>
          <div className="flex items-center justify-between mb-2">
            <span className={`text-[11px] font-bold uppercase tracking-wider ${faturasStatus.textCor}`}>
              Faturas & Cobranças
            </span>
            <div className={`p-1.5 rounded-lg ${faturasStatus.iconBg}`}>
              {faturasStatus.cor === 'verde' ? <Receipt size={16} /> : <AlertTriangle size={16} />}
            </div>
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <p className={`text-2xl sm:text-3xl font-black ${
                faturasStatus.cor === 'vermelho' ? 'text-red-600' :
                faturasStatus.cor === 'laranja' ? 'text-orange-600' :
                faturasStatus.cor === 'amarelo' ? 'text-amber-600' :
                'text-slate-800'
              }`}>
                {loading ? '...' : metrics.totalFaturas.toLocaleString('pt-BR')}
              </p>
              <span className="text-[11px] font-semibold text-slate-400">total</span>
            </div>

            <div className="flex items-center gap-2 mt-1 text-[11px] font-medium text-slate-600">
              <span className="text-emerald-600 font-semibold">
                {metrics.faturasEmDia} em dia
              </span>
              <span>•</span>
              <span className={metrics.faturasAtrasadas > 0 ? faturasStatus.textCor + ' font-bold' : 'text-slate-400'}>
                {metrics.faturasAtrasadas} atrasadas
              </span>
            </div>

            <div className="mt-1.5">
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border inline-block ${faturasStatus.badgeBg}`}>
                {faturasStatus.label}
              </span>
            </div>

            {/* Valores financeiros em R$ exibidos exclusivamente para o Administrador Paratech */}
            {userRole === 'admin' && (
              <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-0.5 text-[10px]">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">Em dia:</span>
                  <span className="font-bold text-emerald-600">
                    {metrics.faturasEmDiaValor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">Atrasado:</span>
                  <span className={`font-bold ${metrics.faturasAtrasadasValor > 0 ? 'text-red-600' : 'text-slate-400'}`}>
                    {metrics.faturasAtrasadasValor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* CARD 4: TOTAL DE NF PROCESSADAS (VOLUME DO 1º AO ÚLTIMO XML OU FILTRADO) */}
        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-slate-300 transition flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider truncate" title="NF Processadas">
              NF Processadas
            </span>
            <div className="p-1.5 bg-emerald-50 text-emerald-600 rounded-lg shrink-0">
              <Receipt size={16} />
            </div>
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <p className="text-2xl sm:text-3xl font-black text-slate-800 truncate">
                {loading || loadingNotas ? '...' : `${metrics.nfQuantidade.toLocaleString('pt-BR')} un`}
              </p>
              {loadingNotas && <div className="w-3 h-3 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin"></div>}
            </div>
            <p className="text-xs font-bold text-emerald-600 mt-0.5 truncate">
              {loading || loadingNotas ? '...' : `R$ ${metrics.nfValor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            </p>

            {/* SEPARAÇÃO: DOCUMENTOS DE VENDAS E DE COMPRAS */}
            <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-1">
              {/* Documentos de Vendas (Saídas: NF-e 55 + NFC-e 65) */}
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-600 font-medium flex items-center gap-1.5 truncate">
                  <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0"></span>
                  Vendas (Saídas):
                </span>
                <span className="font-bold text-slate-800 text-right shrink-0">
                  {metrics.vendasQuantidade.toLocaleString('pt-BR')} un • R$ {metrics.vendasValor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              {/* Documentos de Compras (Entradas: NF-e 55) */}
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-600 font-medium flex items-center gap-1.5 truncate">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
                  Compras (Entradas):
                </span>
                <span className="font-bold text-slate-800 text-right shrink-0">
                  {metrics.comprasQuantidade.toLocaleString('pt-BR')} un • R$ {metrics.comprasValor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-500">
              <span className="truncate" title={`1º XML: ${primeiroXmlData || '01/09/2026'} • Último: ${ultimoXmlData || '01/10/2026'}`}>
                {primeiroXmlData ? `${primeiroXmlData} a ${ultimoXmlData}` : 'Histórico completo'}
              </span>
              <span className="bg-emerald-50 text-emerald-700 font-bold px-1.5 py-0.5 rounded border border-emerald-200 shrink-0">
                {filtroPeriodo === 'tudo' ? '1º ao Último' : filtroPeriodo === 'mes_anterior' ? 'Mês Anterior' : filtroPeriodo === 'mes_atual' ? 'Mês Atual' : 'Período'}
              </span>
            </div>
          </div>
        </div>

        {/* CARD 5: TOTAL DE RELATÓRIOS */}
        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-slate-300 transition flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold text-amber-700 uppercase tracking-wider">
              Total Relatórios
            </span>
            <div className="p-1.5 bg-amber-50 text-amber-600 rounded-lg">
              <BarChart3 size={16} />
            </div>
          </div>
          <div>
            <p className="text-2xl sm:text-3xl font-black text-slate-800">
              {loading ? '...' : metrics.relatorios.toLocaleString('pt-BR')}
            </p>
            <span className="text-[11px] text-slate-400 font-medium">Auditorias & XMLs</span>
          </div>
        </div>

        {/* CARD 6: CIDADES ATENDIDAS */}
        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-slate-300 transition flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold text-indigo-700 uppercase tracking-wider">
              Cidades Atendidas
            </span>
            <div className="p-1.5 bg-indigo-50 text-indigo-600 rounded-lg shrink-0">
              <MapPin size={16} />
            </div>
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <p className="text-2xl sm:text-3xl font-black text-slate-800">
                {loading ? '...' : (userRole === 'admin' ? metrics.cidadesReal : metrics.cidades).toLocaleString('pt-BR')}
              </p>
            </div>
            <div className="flex items-center justify-between mt-1 text-[11px] text-slate-400 font-medium">
              <span>Cobertura municipal</span>
            </div>
          </div>
        </div>

      </div>

      {/* Atalhos Rápidos */}
      <div className="bg-gradient-to-r from-slate-900 to-blue-950 text-white rounded-2xl p-6 shadow-sm border border-slate-800 flex flex-col md:flex-row items-center justify-between gap-4">
        <div>
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <ShieldCheck className="text-emerald-400" size={20} /> Central Fiscal & Auditoria Integrada
          </h3>
          <p className="text-slate-300 text-xs sm:text-sm mt-1">
            Audite produtos monofásicos, verifique quebras de sequência, consulte faturamento e gerencie certificados digitais em tempo real.
          </p>
        </div>
        <div className="flex items-center gap-3 w-full md:w-auto">
          <Link
            href="/dashboard/relatorios"
            className="w-full md:w-auto bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold px-5 py-2.5 rounded-xl transition text-center shadow-md"
          >
            Acessar Auditoria Fiscal
          </Link>
          <Link
            href="/dashboard/notas-fiscais"
            className="w-full md:w-auto bg-white/10 hover:bg-white/20 text-white text-xs sm:text-sm font-semibold px-5 py-2.5 rounded-xl transition text-center border border-white/15"
          >
            Portal de Notas
          </Link>
        </div>
      </div>

      {/* CARD DE FECHAMENTO FISCAL MENSAL COM EFEITO SANFONA (ABAIXO DO CARD CENTRAL FISCAL & AUDITORIA INTEGRADA) */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-4 sm:p-6 rounded-3xl border border-indigo-900/50 shadow-xl mb-8 transition-all duration-300">
        
        {/* LINHA SUPERIOR DO CARD: IDENTIFICAÇÃO + FILTROS + BOTÃO SANFONA */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        
        {/* Identificação do Fechamento */}
        <div className="flex items-center gap-3.5 min-w-0 pr-2">
          <div className="p-3 bg-indigo-500/20 border border-indigo-400/30 rounded-2xl text-indigo-400 shrink-0">
            <Package size={22} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-white tracking-tight shrink-0">
                Fechamento Fiscal Mensal
              </span>
              <span className="text-[10px] font-extrabold uppercase bg-indigo-500/30 text-indigo-200 px-2 py-0.5 rounded-full border border-indigo-400/20 shrink-0">
                Pacote ZIP & Relatórios
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5 truncate max-w-xl">
              Empacotamento automático sem pastas vazias, relatórios oficiais e apuração de monofásicos.
            </p>
          </div>
        </div>

        {/* 3 BOTÕES / CONTROLES NA MESMA LINHA (FLEX WRAP SEM OVERFLOW-X PARA NUNCA CORTAR ELEMENTOS) */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">
          
          {/* 1. SELETOR DE CLIENTE COM BOTÃO MODERNO & MODAL SPOTLIGHT */}
          {userRole === 'cliente' ? (
            <div className="flex items-center gap-2 bg-slate-800/80 border border-slate-700/80 px-3 py-1.5 rounded-xl text-xs h-[46px] shrink-0">
              <Building2 size={15} className="text-indigo-400 shrink-0" />
              <div className="flex flex-col justify-center">
                <span className="text-[9px] text-slate-400 block font-bold uppercase leading-none">Minha Empresa</span>
                <span className="text-white font-semibold text-xs leading-tight block truncate max-w-[150px] sm:max-w-[180px]">
                  {clienteNomeExibicao}
                </span>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setIsOpenBuscaCliente(true)}
              className="bg-slate-800/90 hover:bg-slate-800 border border-slate-700 hover:border-indigo-500/60 rounded-xl px-3 py-1.5 shadow-inner transition h-[46px] flex flex-col justify-center text-left cursor-pointer group min-w-[200px] sm:min-w-[240px] xl:min-w-[270px] max-w-[340px] shrink-0"
              title="Clique para pesquisar e selecionar outra empresa"
            >
              <div className="flex items-center justify-between w-full">
                <span className="text-[9px] uppercase font-bold text-slate-400 leading-tight group-hover:text-indigo-300 transition">
                  Cliente / Empresa
                </span>
                <span className="text-[9px] text-indigo-400/80 font-mono font-bold group-hover:text-indigo-300">
                  Alterar 🔍
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-white font-bold pt-0.5">
                <div className="flex items-center gap-1.5 truncate">
                  <Building2 size={13} className="text-indigo-400 shrink-0" />
                  <span className="truncate" title={clienteNomeExibicao}>{clienteNomeExibicao}</span>
                </div>
                <ChevronDown size={14} className="text-slate-400 shrink-0 group-hover:text-white transition" />
              </div>
            </button>
          )}

          {/* 2. FILTRO MÊS COMPETÊNCIA */}
          <div className="flex items-center gap-2 bg-slate-800/90 border border-slate-700 rounded-xl px-2.5 sm:px-3 py-1.5 shadow-inner shrink-0 h-[46px]">
            <Calendar size={15} className="text-indigo-400 shrink-0" />
            <div className="flex flex-col justify-center">
              <label className="text-[9px] uppercase font-bold text-slate-400 leading-tight">Mês Competência</label>
              <select
                value={mesCompetencia}
                onChange={(e) => setMesCompetencia(e.target.value)}
                className="bg-transparent text-xs text-white font-bold focus:outline-none cursor-pointer max-w-[140px] sm:max-w-[170px] xl:max-w-[190px] truncate pt-0.5"
              >
                {mesesOpcoes.map(m => (
                  <option key={m.valor} value={m.valor} className="bg-slate-900 text-white">
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 3. BOTÃO FECHAMENTO FISCAL (EFEITO SANFONA) */}
          {mesCompetencia && clienteFechamentoId && (
            <button
              type="button"
              onClick={() => setIsFechamentoModalOpen(prev => !prev)}
              className={`h-[46px] px-3.5 sm:px-4 rounded-xl text-xs font-black shadow-lg transition-all flex items-center gap-2 transform active:scale-95 shrink-0 whitespace-nowrap ${
                isFechamentoModalOpen
                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white ring-2 ring-indigo-400/50 shadow-indigo-900/50'
                  : 'bg-gradient-to-r from-emerald-500 via-teal-500 to-indigo-600 hover:from-emerald-600 hover:to-indigo-700 text-white hover:shadow-emerald-500/20'
              }`}
              title={isFechamentoModalOpen ? 'Recolher Opções do Fechamento' : 'Expandir Opções do Fechamento'}
            >
              <Package size={16} className={isFechamentoModalOpen ? 'text-indigo-200' : 'text-emerald-100'} />
              <span>{isFechamentoModalOpen ? 'Recolher' : 'Fechamento Fiscal'}</span>
              <span className="bg-white/20 px-1.5 py-0.5 rounded-md text-[10px] font-mono">
                {mesCompetencia}
              </span>
              {isFechamentoModalOpen ? (
                <ChevronUp size={15} className="text-white shrink-0 ml-0.5" />
              ) : (
                <ChevronDown size={15} className="text-white shrink-0 ml-0.5" />
              )}
            </button>
          )}

        </div>

        {/* MODAL SPOTLIGHT CENTRALIZADO: BUSCA E SELEÇÃO DE CLIENTE (100% FLUTUANTE, LIVRE DE OVERFLOWS) */}
        {isOpenBuscaCliente && (
          <div 
            className="fixed inset-0 z-[9999] bg-slate-950/75 backdrop-blur-sm flex items-start sm:items-center justify-center p-4 sm:p-6 overflow-y-auto animate-in fade-in duration-150"
            onClick={() => {
              setIsOpenBuscaCliente(false)
              setTermoBuscaCliente('')
            }}
          >
            <div 
              className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 my-auto text-left"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Topo do Modal */}
              <div className="p-4 sm:p-5 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-400 shrink-0">
                    <Building2 size={20} />
                  </div>
                  <div>
                    <h3 className="text-sm sm:text-base font-bold text-white">
                      Selecionar Empresa para Fechamento Fiscal
                    </h3>
                    <p className="text-xs text-slate-400">
                      Escolha a empresa para gerar relatórios, apuração fiscal e pacote ZIP
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsOpenBuscaCliente(false)
                    setTermoBuscaCliente('')
                  }}
                  className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition"
                  title="Fechar (ESC)"
                >
                  <CloseIcon size={16} />
                </button>
              </div>

              {/* Barra de Pesquisa em Destaque */}
              <div className="p-4 sm:p-5 border-b border-slate-800 bg-slate-900/50">
                <div className="relative">
                  <Search size={18} className="absolute left-3.5 top-3.5 text-indigo-400" />
                  <input
                    type="text"
                    autoFocus
                    placeholder="Digite o Nome, Fantasia, CNPJ ou Cidade da empresa..."
                    value={termoBuscaCliente}
                    onChange={(e) => setTermoBuscaCliente(e.target.value)}
                    className="w-full bg-slate-800/90 border border-slate-700 focus:border-indigo-500 rounded-xl pl-11 pr-10 py-3 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 transition font-medium"
                  />
                  {termoBuscaCliente && (
                    <button
                      type="button"
                      onClick={() => setTermoBuscaCliente('')}
                      className="absolute right-3.5 top-3.5 text-slate-400 hover:text-white"
                    >
                      <CloseIcon size={16} />
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between mt-2.5 px-1 text-xs text-slate-400">
                  <span>Dica: busque por qualquer parte da Razão Social, Fantasia, CNPJ ou Cidade</span>
                  <span className="font-mono text-indigo-400 font-semibold bg-indigo-950/60 border border-indigo-800/60 px-2.5 py-0.5 rounded-full">
                    {clientesFiltrados.length} encontrada{clientesFiltrados.length === 1 ? '' : 's'}
                  </span>
                </div>
              </div>

              {/* Lista de Empresas com Rolagem Própria e Estável */}
              <div className="max-h-[380px] overflow-y-auto p-3 space-y-2 custom-scrollbar">
                {clientesFiltrados.length === 0 ? (
                  <div className="p-8 text-center text-slate-400 space-y-2">
                    <Building2 size={32} className="mx-auto text-slate-600 mb-2" />
                    <p className="font-bold text-slate-300 text-sm">Nenhuma empresa encontrada</p>
                    <p className="text-xs text-slate-500">
                      Não encontramos nenhuma empresa com o termo &quot;{termoBuscaCliente}&quot;.
                    </p>
                  </div>
                ) : (
                  clientesFiltrados.map(cli => {
                    const isSelected = cli.id === clienteFechamentoId
                    const nomePrincipal = cli.nome_fantasia || cli.razao_social
                    const temNomeDiferente = cli.nome_fantasia && cli.nome_fantasia !== cli.razao_social

                    return (
                      <button
                        key={cli.id}
                        type="button"
                        onClick={() => {
                          setSelectedClienteId(cli.id)
                          setGlobalClienteId(cli.id)
                          setIsOpenBuscaCliente(false)
                          setTermoBuscaCliente('')
                        }}
                        className={`w-full p-3.5 rounded-xl text-left transition flex items-center justify-between gap-3 border cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-950/80 border-indigo-500 shadow-md ring-1 ring-indigo-500/50'
                            : 'bg-slate-800/50 hover:bg-slate-800 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="font-bold text-white text-sm truncate">
                              {nomePrincipal}
                            </p>
                            {isSelected && (
                              <span className="text-[10px] font-extrabold uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-full">
                                Ativa
                              </span>
                            )}
                          </div>

                          {temNomeDiferente && (
                            <p className="text-xs text-slate-400 truncate mt-0.5">
                              {cli.razao_social}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-2.5 mt-2 text-xs text-slate-400">
                            {cli.cnpj && (
                              <span className="font-mono bg-slate-900/90 text-slate-300 px-2 py-0.5 rounded-md border border-slate-700/60 font-semibold">
                                {cli.cnpj}
                              </span>
                            )}
                            {cli.cidade && (
                              <span className="text-slate-300 flex items-center gap-1 font-medium">
                                📍 {cli.cidade}{cli.uf ? `/${cli.uf}` : ''}
                              </span>
                            )}
                            {cli.whatsapp && (
                              <span className="flex items-center gap-1 text-emerald-400 font-mono">
                                <Phone size={12} />
                                {cli.whatsapp}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0 flex items-center gap-2">
                          {isSelected ? (
                            <div className="w-8 h-8 rounded-full bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
                              <Check size={18} />
                            </div>
                          ) : (
                            <span className="text-xs font-semibold text-slate-400 group-hover:text-indigo-400 transition">
                              Selecionar →
                            </span>
                          )}
                        </div>
                      </button>
                    )
                  })
                )}
              </div>

              {/* Rodapé do Modal */}
              <div className="p-3 sm:p-4 border-t border-slate-800 bg-slate-900/90 flex items-center justify-between text-xs text-slate-400">
                <span>Clique em qualquer empresa da lista para ativá-la</span>
                <button
                  type="button"
                  onClick={() => {
                    setIsOpenBuscaCliente(false)
                    setTermoBuscaCliente('')
                  }}
                  className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold transition"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        )}

      </div>

      {/* ÁREA SANFONA EXPANSÍVEL DENTRO DO CARD */}
      {isFechamentoModalOpen && (
        <div className="mt-5 pt-5 border-t border-indigo-900/60 w-full animate-in fade-in slide-in-from-top-3 duration-300">
          <FechamentoFiscalModal
            isOpen={isFechamentoModalOpen}
            onClose={() => setIsFechamentoModalOpen(false)}
            clienteId={clienteFechamentoId}
            clienteNome={clienteNomeExibicao}
            mesCompetencia={mesCompetencia}
            anoMesFormatado={mesCompetenciaLabel}
          />
        </div>
      )}

    </div>

    </div>
  )
}
