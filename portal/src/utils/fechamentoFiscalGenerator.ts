import * as XLSX from 'xlsx'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import JSZip from 'jszip'
import { isNcmMonofasico, formatarNcm, identificarDescricaoNcm } from '@/utils/ncmMonofasicos'
import { FUSO_BRASIL, parseDateUtc } from '@/utils/dateBrasil'
import { gerarNomePastaFechamento } from '@/utils/fechamentoNome'

export interface DadosEmpresaFechamento {
  razao_social: string
  nome_fantasia?: string
  cnpj: string
  regime_tributario?: string
  contabilidade_nome?: string
  cidade?: string
  uf?: string
}

export interface DocumentoFiscalFechamento {
  id?: string
  numero: string
  serie?: string
  data_emissao: string
  data_entrada?: string
  contato_nome: string // Fornecedor, Prestador, Tomador ou Destinatário/Consumidor
  cidade?: string
  uf?: string
  valor: number
  chave: string
  modalidade: 'nfe_entradas' | 'nfse_entradas' | 'nfe_saidas' | 'nfse_saidas' | 'nfce_saidas'
  storage_path?: string
  conteudo_xml?: string
}

export interface ItemProdutoFechamento {
  numero_nota: string
  data_hora: string
  produto_nome: string
  codigo_prod?: string
  ncm: string
  cst_pis_cofins: string
  aliquota_pis?: number
  aliquota_cofins?: number
  quantidade: number
  valor_unitario: number
  valor_total: number
  is_monofasico: boolean
}

export interface ItemAgrupadoFechamento {
  produto_nome: string
  ncm: string
  cst_pis_cofins: string
  quantidade_total: number
  valor_total: number
  is_monofasico: boolean
}

export interface QuebraSequenciaItem {
  modelo: string // 'NF-e (Mod 55)' | 'NFC-e (Mod 65)'
  serie: string
  esperado_de: number
  esperado_ate: number
  quantidade_faltante: number
  anterior_emitido: number
  posterior_emitido: number
}

export interface InutilizacaoItem {
  id?: string
  modelo: string // '55' | '65' | 'NF-e (Mod 55)' | 'NFC-e (Mod 65)'
  serie: string
  numero_inicial: number
  numero_final: number
  ano?: string
  justificativa?: string
  protocolo?: string
  status_sefaz?: string
  motivo_sefaz?: string
  data_hora?: string
  created_at?: string
}

export interface FechamentoPreferencias {
  // Relatórios selecionados
  relNfeEntrada: boolean
  relNfseEntrada: boolean
  relNfeSaida: boolean
  relNfseSaida: boolean
  relNfceSaida: boolean
  relMonofasicos: boolean

  // Modo de Apresentação das Saídas / Vendas:
  // - 'consolidado': Soma e unifica NF-e + NFC-e + NFS-e em um único relatório com subtotais por modelo e total geral
  // - 'separado': Gera relatórios isolados distintos para cada modelo
  // - 'ambos': Gera tanto os relatórios separados quanto o relatório consolidado unificado
  agrupamentoSaidas: 'consolidado' | 'separado' | 'ambos'

  // Quebras de Sequência (Gaps)
  relQuebraSequencia: boolean
  quebraModelos: { nfe: boolean; nfce: boolean }
  agrupamentoQuebras: 'consolidado' | 'separado' | 'ambos'

  // Notas Inutilizadas na SEFAZ
  relNotasInutilizadas: boolean
  inutilizadasModelos: { nfe: boolean; nfce: boolean }
  agrupamentoInutilizadas: 'consolidado' | 'separado' | 'ambos'

  // Local dos relatórios no ZIP
  localRelatorios: 'pasta_relatorios' | 'pasta_modalidade'

  // Ordenação
  ordenacao: 'data' | 'numero' | 'contato'

  // Formatos selecionados
  formatos: Array<'pdf' | 'xlsx' | 'csv' | 'json'>

  // Configuração de Monofásicos
  monofasicosEscopo: 'apenas_monofasicos' | 'todos_produtos'
  monofasicosTipo: 'detalhado' | 'agrupado'

  // Envio Automático Mensal Recorrente
  envioAutomaticoAtivo: boolean
  envioDiaMes: number | string
  envioWhatsapp: string
  envioEmail: string

  // Preferências de disparo imediato ao gerar o fechamento
  dispararWhatsappAoGerar?: boolean
  dispararEmailAoGerar?: boolean

  // Quando marcado, busca todas as NF-es destinadas na SEFAZ (DF-e), registra Ciência e salva no Hub antes do fechamento
  trazerEntradasSefazParaHub?: boolean
}

export const PREFERENCIAS_FECHAMENTO_PADRAO: FechamentoPreferencias = {
  relNfeEntrada: true,
  relNfseEntrada: true,
  relNfeSaida: true,
  relNfseSaida: true,
  relNfceSaida: true,
  relMonofasicos: true,
  agrupamentoSaidas: 'consolidado',

  relQuebraSequencia: true,
  quebraModelos: { nfe: true, nfce: true },
  agrupamentoQuebras: 'consolidado',

  relNotasInutilizadas: true,
  inutilizadasModelos: { nfe: true, nfce: true },
  agrupamentoInutilizadas: 'consolidado',

  localRelatorios: 'pasta_relatorios',
  ordenacao: 'data',
  formatos: ['pdf', 'xlsx'],
  monofasicosEscopo: 'apenas_monofasicos',
  monofasicosTipo: 'detalhado',
  envioAutomaticoAtivo: false,
  envioDiaMes: 5,
  envioWhatsapp: '',
  envioEmail: '',
  dispararWhatsappAoGerar: false,
  dispararEmailAoGerar: false,
  trazerEntradasSefazParaHub: false
}

export const RODAPE_PARATECH_CSV =
  '\r\nDesenvolvido por Paratech Soluções e Sistemas - www.paratechsolucoes.com.br (https://paratechsolucoes.com.br/)\r\nAnalista programador Responsável: Regis Alexandre • 37 92000 - 78 57 (https://wa.me/5537920007857?text=Ol%C3%A1%20Regis,%20contato%20atrav%C3%A9s%20do%20HubParatech)\r\n'

export const RODAPE_PARATECH_XLSX_ROWS = [
  [],
  ['Desenvolvido por Paratech Soluções e Sistemas - www.paratechsolucoes.com.br (https://paratechsolucoes.com.br/)'],
  ['Analista programador Responsável: Regis Alexandre • 37 92000 - 78 57 (https://wa.me/5537920007857?text=Ol%C3%A1%20Regis,%20contato%20atrav%C3%A9s%20do%20HubParatech)']
]

export function formatMoney(val: number): string {
  return (val || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function formatDate(dateStr?: string): string {
  if (!dateStr) return '—'
  try {
    const d = parseDateUtc(dateStr)
    if (!d) return dateStr
    return d.toLocaleDateString('pt-BR', { timeZone: FUSO_BRASIL })
  } catch {
    return dateStr
  }
}

export function formatDateTime(dateStr?: string): string {
  if (!dateStr) return '—'
  try {
    const d = parseDateUtc(dateStr)
    if (!d) return dateStr
    const dataFmt = d.toLocaleDateString('pt-BR', { timeZone: FUSO_BRASIL })
    const horaFmt = d.toLocaleTimeString('pt-BR', { timeZone: FUSO_BRASIL, hour: '2-digit', minute: '2-digit' })
    return `${dataFmt} ${horaFmt}`
  } catch {
    return dateStr
  }
}

// Ordena documentos conforme critério selecionado
export function ordenarDocumentos(docs: DocumentoFiscalFechamento[], criterio: 'data' | 'numero' | 'contato'): DocumentoFiscalFechamento[] {
  return [...docs].sort((a, b) => {
    if (criterio === 'data') {
      const timeA = new Date(a.data_emissao).getTime() || 0
      const timeB = new Date(b.data_emissao).getTime() || 0
      return timeA - timeB
    }
    if (criterio === 'numero') {
      const numA = parseInt(String(a.numero || '').replace(/\D/g, '')) || 0
      const numB = parseInt(String(b.numero || '').replace(/\D/g, '')) || 0
      return numA - numB
    }
    if (criterio === 'contato') {
      return (a.contato_nome || '').localeCompare(b.contato_nome || '', 'pt-BR')
    }
    return 0
  })
}

// Ordena itens de produtos
export function ordenarItens(itens: ItemProdutoFechamento[], criterio: 'data' | 'numero' | 'contato'): ItemProdutoFechamento[] {
  return [...itens].sort((a, b) => {
    if (criterio === 'data') {
      const timeA = new Date(a.data_hora).getTime() || 0
      const timeB = new Date(b.data_hora).getTime() || 0
      return timeA - timeB
    }
    if (criterio === 'numero') {
      const numA = parseInt(String(a.numero_nota || '').replace(/\D/g, '')) || 0
      const numB = parseInt(String(b.numero_nota || '').replace(/\D/g, '')) || 0
      return numA - numB
    }
    if (criterio === 'contato') {
      return (a.produto_nome || '').localeCompare(b.produto_nome || '', 'pt-BR')
    }
    return 0
  })
}

// Agrupa produtos por NCM e Nome
export function agruparProdutos(itens: ItemProdutoFechamento[]): ItemAgrupadoFechamento[] {
  const map = new Map<string, ItemAgrupadoFechamento>()

  for (const it of itens) {
    const key = `${it.ncm}_${it.produto_nome.trim().toUpperCase()}`
    const exist = map.get(key)
    if (exist) {
      exist.quantidade_total += it.quantidade
      exist.valor_total += it.valor_total
    } else {
      map.set(key, {
        produto_nome: it.produto_nome,
        ncm: it.ncm,
        cst_pis_cofins: it.cst_pis_cofins,
        quantidade_total: it.quantidade,
        valor_total: it.valor_total,
        is_monofasico: it.is_monofasico
      })
    }
  }

  return Array.from(map.values()).sort((a, b) => a.produto_nome.localeCompare(b.produto_nome, 'pt-BR'))
}

// Helper para extrair tags simples de XML
export function extractXmlTag(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))
  return m ? m[1].trim() : ''
}

// Extrai itens de produto e seus tributos de uma string XML
export function extractItensFromXml(xml: string, numeroNota: string, dataHora: string): ItemProdutoFechamento[] {
  const itens: ItemProdutoFechamento[] = []
  const dets = xml.match(/<det[^>]*>[\s\S]*?<\/det>/g) || []

  for (const det of dets) {
    const cProd = extractXmlTag(det, 'cProd') || ''
    const xProd = extractXmlTag(det, 'xProd') || 'Produto sem descrição'
    const ncm = extractXmlTag(det, 'NCM') || ''
    const qCom = parseFloat(extractXmlTag(det, 'qCom') || '1') || 1
    const vUnCom = parseFloat(extractXmlTag(det, 'vUnCom') || '0') || 0
    const vProd = parseFloat(extractXmlTag(det, 'vProd') || '0') || (qCom * vUnCom)

    // PIS e COFINS
    let cst = extractXmlTag(det, 'CST') || ''
    const pPis = parseFloat(extractXmlTag(det, 'pPIS') || '0')
    const pCofins = parseFloat(extractXmlTag(det, 'pCOFINS') || '0')

    const ncmCheck = isNcmMonofasico(ncm)
    const isMonofasico = /^(04|06)$/.test(cst) || ncmCheck.isMonofasico

    if (!cst) {
      cst = isMonofasico ? '04' : '01'
    }

    itens.push({
      numero_nota: numeroNota,
      data_hora: dataHora,
      produto_nome: xProd,
      codigo_prod: cProd,
      ncm,
      cst_pis_cofins: cst,
      aliquota_pis: pPis,
      aliquota_cofins: pCofins,
      quantidade: qCom,
      valor_unitario: vUnCom,
      valor_total: vProd,
      is_monofasico: isMonofasico
    })
  }

  return itens
}

export interface ArquivoGerado {
  nomeArquivo: string
  buffer: Uint8Array | string
  tipo: 'pdf' | 'xlsx' | 'csv' | 'json'
  modalidade: string // 'NFE_Entradas' | 'NFSE_Entradas' | 'NFE_Saidas' | 'NFSE_Saidas' | 'NFCE_Saidas' | 'Relatorios'
}

// ============================================================================
// MOTOR DE LAYOUT PDF FISCAL DE ALTO PADRÃO EXECUTIVO (HUB PARATECH)
// ============================================================================
export interface CardResumoPdf {
  rotulo: string
  valor: string
  cor?: 'verde' | 'azul' | 'amber' | 'slate' | 'indigo'
}

export interface ConfigPdfFiscal {
  titulo: string
  subtitulo?: string
  empresa: DadosEmpresaFechamento
  competencia: string
  totalItens: number
  valorTotal: number
  valorMonofasicos?: number
  cardsResumo?: CardResumoPdf[]
  colunas: string[]
  linhas: (string | number)[][]
  colunasAlinhadasDireita?: number[]
  orientacao?: 'landscape' | 'portrait'
  footerTotalTexto?: string
  footerColIdx?: number
  footerRotulo?: string
}

export function gerarDocumentoPdfFiscal(cfg: ConfigPdfFiscal): Uint8Array {
  const orientacao = cfg.orientacao || 'landscape'
  const doc = new jsPDF({ orientation: orientacao, unit: 'mm', format: 'a4' })
  const isLandscape = orientacao === 'landscape'
  const pageWidth = isLandscape ? 297 : 210
  const pageHeight = isLandscape ? 210 : 297
  const margem = 14
  const contentWidth = pageWidth - (margem * 2)

  // 1. Banner Superior Executivo Escuro (Slate-900 / High-Tech Corporativo)
  doc.setFillColor(15, 23, 42) // Slate 900
  doc.roundedRect(margem, 9, contentWidth, 17, 2, 2, 'F')

  // Título e identificação fiscal
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10.5)
  doc.setTextColor(255, 255, 255)
  doc.text(cfg.titulo.toUpperCase(), margem + 5, 15.5)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.5)
  doc.setTextColor(203, 213, 225) // Slate 300
  const compLabel = cfg.competencia ? `Competência: ${cfg.competencia}` : ''
  const cnpjClean = cfg.empresa.cnpj || '—'
  const cidadeUf = cfg.empresa.cidade ? ` • ${cfg.empresa.cidade}/${cfg.empresa.uf || ''}` : ''
  doc.text(
    `${cfg.empresa.razao_social || 'Empresa'}  |  CNPJ: ${cnpjClean}${cidadeUf}  |  ${compLabel}`,
    margem + 5,
    21.5
  )

  // Identificação do sistema à direita
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8)
  doc.setTextColor(129, 140, 248) // Indigo 400
  doc.text('HUB PARATECH', margem + contentWidth - 5, 15.5, { align: 'right' })

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(6.5)
  doc.setTextColor(148, 163, 184)
  doc.text('Inteligência Contábil & Fiscal', margem + contentWidth - 5, 21.5, { align: 'right' })

  // 2. Quadro de Resumo Executivo (NO INÍCIO - Exatamente como solicitado pelo usuário!)
  const cardY = 29
  const cardHeight = 13.5
  const cardGap = 3

  if (cfg.cardsResumo && cfg.cardsResumo.length > 0) {
    const numCards = cfg.cardsResumo.length
    const cardWidth = (contentWidth - ((numCards - 1) * cardGap)) / numCards

    cfg.cardsResumo.forEach((card, idx) => {
      const cardX = margem + idx * (cardWidth + cardGap)
      doc.setFillColor(248, 250, 252)
      doc.setDrawColor(226, 232, 240)
      doc.setLineWidth(0.25)
      doc.roundedRect(cardX, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD')

      doc.setFont('helvetica', 'bold')
      doc.setFontSize(6)
      doc.setTextColor(100, 116, 139)
      doc.text(card.rotulo.toUpperCase(), cardX + 3, cardY + 4.5)

      doc.setFont('helvetica', 'bold')
      doc.setFontSize(9)
      if (card.cor === 'verde') doc.setTextColor(16, 115, 60)
      else if (card.cor === 'indigo') doc.setTextColor(79, 70, 229)
      else if (card.cor === 'azul') doc.setTextColor(37, 99, 235)
      else if (card.cor === 'amber') doc.setTextColor(180, 83, 9)
      else doc.setTextColor(15, 23, 42)

      doc.text(card.valor, cardX + 3, cardY + 10.5)
    })
  } else {
    // Layout padrão: 3 cards (Total itens, valor total, monofásicos)
    const numCards = 3
    const cardWidth = (contentWidth - ((numCards - 1) * cardGap)) / numCards

    // Card 1: TOTAL DE DOCUMENTOS / ITENS
    doc.setFillColor(248, 250, 252) // Slate 50
    doc.setDrawColor(226, 232, 240) // Slate 200
    doc.setLineWidth(0.25)
    doc.roundedRect(margem, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD')

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.5)
    doc.setTextColor(100, 116, 139) // Slate 500
    doc.text('TOTAL DE DOCUMENTOS / ITENS', margem + 3.5, cardY + 4.5)

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(10)
    doc.setTextColor(15, 23, 42)
    doc.text(`${cfg.totalItens} ${cfg.totalItens === 1 ? 'registro' : 'registros'}`, margem + 3.5, cardY + 10.5)

    // Card 2: VALOR TOTAL MOVIMENTADO
    const card2X = margem + cardWidth + cardGap
    doc.setFillColor(248, 250, 252)
    doc.roundedRect(card2X, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD')

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.5)
    doc.setTextColor(100, 116, 139)
    doc.text('VALOR TOTAL MOVIMENTADO', card2X + 3.5, cardY + 4.5)

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(10)
    doc.setTextColor(16, 115, 60) // Verde escuro
    doc.text(`R$ ${formatMoney(cfg.valorTotal)}`, card2X + 3.5, cardY + 10.5)

    // Card 3: PRODUTOS MONOFÁSICOS (PIS/COFINS)
    const card3X = card2X + cardWidth + cardGap
    doc.setFillColor(248, 250, 252)
    doc.roundedRect(card3X, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD')

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.5)
    doc.setTextColor(100, 116, 139)
    doc.text('TOTAL PRODUTOS MONOFÁSICOS', card3X + 3.5, cardY + 4.5)

    doc.setFont('helvetica', 'bold')
    const valMono = cfg.valorMonofasicos !== undefined ? cfg.valorMonofasicos : 0
    if (valMono > 0) {
      doc.setTextColor(180, 83, 9)
    } else {
      doc.setTextColor(71, 85, 105)
    }
    doc.text(`R$ ${formatMoney(valMono)}`, card3X + 3.5, cardY + 10.5)
  }

  // 3. Tabela de Dados (autoTable)
  let bodyData = cfg.linhas
  if (bodyData.length === 0) {
    const emptyRow = new Array(cfg.colunas.length).fill('')
    emptyRow[0] = 'Nenhum documento registrado para esta modalidade nesta competência (Sem Movimento no Período).'
    bodyData = [emptyRow]
  }

  const columnStylesConfig: any = {}
  if (cfg.colunasAlinhadasDireita) {
    cfg.colunasAlinhadasDireita.forEach(idx => {
      columnStylesConfig[idx] = { halign: 'right' }
    })
  }

  // Linha de rodapé consolidada: EXIBIDA EXCLUSIVAMENTE NA ÚLTIMA PÁGINA (showFoot: 'lastPage')
  // Nunca mais repete o valor total em todas as páginas!
  const footRow = new Array(cfg.colunas.length).fill('')
  let valorColIdx = cfg.footerColIdx !== undefined
    ? cfg.footerColIdx
    : cfg.colunas.findIndex(c => c.toLowerCase().includes('valor') || c.toLowerCase().includes('total'))
  if (valorColIdx < 0) valorColIdx = cfg.colunas.length - 2
  const rotuloTotal = cfg.footerRotulo || 'TOTAL FINAL:'
  const textoValorTotal = cfg.footerTotalTexto !== undefined
    ? cfg.footerTotalTexto
    : `R$ ${formatMoney(cfg.valorTotal)}`

  if (valorColIdx > 0) {
    footRow[valorColIdx - 1] = rotuloTotal
    footRow[valorColIdx] = textoValorTotal
  } else {
    footRow[0] = rotuloTotal
    footRow[footRow.length - 1] = textoValorTotal
  }

  autoTable(doc, {
    startY: 46,
    margin: { left: margem, right: margem, bottom: 13 },
    head: [cfg.colunas],
    body: bodyData,
    foot: [footRow],
    showFoot: 'lastPage', // REGRA DE OURO: Total APENAS na última página!
    styles: {
      fontSize: 7.2,
      cellPadding: 1.8,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.1,
      font: 'helvetica'
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
      halign: 'left'
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 7.8
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    columnStyles: columnStylesConfig
  })

  // 4. Numeração e Rodapé Limpo em todas as páginas com links oficiais Paratech
  const totalPages = doc.getNumberOfPages()
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)
    doc.setDrawColor(226, 232, 240)
    doc.line(margem, pageHeight - 9.5, margem + contentWidth, pageHeight - 9.5)
    
    // Linha 1: Dados do relatório e página
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.5)
    doc.setTextColor(148, 163, 184)
    doc.text(
      `HUB PARATECH • Relatório Fiscal Oficial para Escrituração Contábil • Gerado em ${new Date().toLocaleDateString('pt-BR')}`,
      margem,
      pageHeight - 5.5
    )
    doc.text(`Página ${i} de ${totalPages}`, margem + contentWidth, pageHeight - 5.5, { align: 'right' })

    // Linha 2: Desenvolvido por Paratech Soluções e Sistemas... com links ativos
    const txt1 = 'Desenvolvido por Paratech Soluções e Sistemas - '
    const url1 = 'www.paratechsolucoes.com.br'
    const txt2 = ' • Analista programador Responsável: Regis Alexandre • '
    const url2 = '37 92000 - 78 57'

    doc.setFontSize(6.5)
    doc.setTextColor(100, 116, 139)
    doc.text(txt1, margem, pageHeight - 2.5)

    const xUrl1 = margem + doc.getTextWidth(txt1)
    doc.setTextColor(37, 99, 235)
    doc.textWithLink(url1, xUrl1, pageHeight - 2.5, { url: 'https://paratechsolucoes.com.br/' })

    const xTxt2 = xUrl1 + doc.getTextWidth(url1)
    doc.setTextColor(100, 116, 139)
    doc.text(txt2, xTxt2, pageHeight - 2.5)

    const xUrl2 = xTxt2 + doc.getTextWidth(txt2)
    doc.setTextColor(5, 150, 105)
    doc.textWithLink(url2, xUrl2, pageHeight - 2.5, { url: 'https://wa.me/5537920007857?text=Ol%C3%A1%20Regis,%20contato%20atrav%C3%A9s%20do%20HubParatech' })
  }

  return new Uint8Array(doc.output('arraybuffer'))
}

// GERAÇÃO DE RELATÓRIO 1: Resumo de Documentos Fiscais Recebidos (Compras NF-e)
// Colunas: Número da nota, Data da nota, Data na entrada, Fornecedor, Cidade/Estado, Valor, Chave da nota, Total Geral
export function gerarRelatorioNfeCompras(
  docs: DocumentoFiscalFechamento[],
  empresa: DadosEmpresaFechamento,
  competencia: string,
  formatos: Array<'pdf' | 'xlsx' | 'csv' | 'json'>,
  ordenacao: 'data' | 'numero' | 'contato'
): ArquivoGerado[] {
  // Se não houver XMLs de compras, não gera relatório para evitar páginas em branco
  if (!docs || docs.length === 0) {
    return []
  }

  const lista = ordenarDocumentos(docs, ordenacao)
  const totalGeral = lista.reduce((acc, d) => acc + (d.valor || 0), 0)
  const titulo = 'Resumo de Documentos Fiscais Recebidos (Compras - NF-e)'
  const baseName = `Relatorio_Compras_NFe_${competencia.replace('-', '_')}`
  const resultados: ArquivoGerado[] = []

  // CSV
  if (formatos.includes('csv')) {
    let csv = '\uFEFF'
    csv += `RELATÓRIO FISCAL;${titulo}\r\n`
    csv += `EMPRESA;${empresa.razao_social};CNPJ;${empresa.cnpj};COMPETENCIA;${competencia}\r\n`
    csv += `TOTAL DE ITENS;${lista.length};VALOR TOTAL;${totalGeral.toFixed(2).replace('.', ',')}\r\n\r\n`
    csv += 'NUMERO;DATA DA NOTA;DATA ENTRADA;FORNECEDOR;CIDADE/UF;VALOR (R$);CHAVE DA NOTA\r\n'
    lista.forEach(d => {
      csv += `${d.numero || '—'};${formatDate(d.data_emissao)};${formatDate(d.data_entrada || d.data_emissao)};"${(d.contato_nome || '—').replace(/"/g, '""')}";${d.cidade || '—'}/${d.uf || '—'};${(d.valor || 0).toFixed(2).replace('.', ',')};${d.chave || '—'}\r\n`
    })
    csv += `;;;;TOTAL GERAL;${totalGeral.toFixed(2).replace('.', ',')};\r\n${RODAPE_PARATECH_CSV}`
    resultados.push({
      nomeArquivo: `${baseName}.csv`,
      buffer: csv,
      tipo: 'csv',
      modalidade: 'NFE_Entradas'
    })
  }

  // JSON
  if (formatos.includes('json')) {
    const jsonStr = JSON.stringify({
      titulo,
      empresa,
      competencia,
      gerado_em: new Date().toISOString(),
      resumo_executivo: {
        total_documentos: lista.length,
        valor_total: totalGeral,
        total_monofasicos: 0
      },
      documentos: lista.map(d => ({
        numero: d.numero,
        data_nota: d.data_emissao,
        data_entrada: d.data_entrada || d.data_emissao,
        fornecedor: d.contato_nome,
        cidade: d.cidade,
        uf: d.uf,
        valor: d.valor,
        chave: d.chave
      }))
    }, null, 2)
    resultados.push({
      nomeArquivo: `${baseName}.json`,
      buffer: jsonStr,
      tipo: 'json',
      modalidade: 'NFE_Entradas'
    })
  }

  // EXCEL (XLSX)
  if (formatos.includes('xlsx')) {
    const wb = XLSX.utils.book_new()
    const rows = [
      ['RELATÓRIO FISCAL:', titulo],
      ['EMPRESA:', empresa.razao_social, 'CNPJ:', empresa.cnpj, 'COMPETÊNCIA:', competencia],
      [],
      ['RESUMO EXECUTIVO:'],
      ['TOTAL DE DOCUMENTOS:', lista.length, 'VALOR TOTAL APURADO (R$):', totalGeral, 'MONOFÁSICOS (R$):', 0],
      [],
      ['Número da Nota', 'Data da Nota', 'Data Entrada', 'Fornecedor', 'Cidade / UF', 'Valor (R$)', 'Chave da Nota'],
      ...lista.map(d => [
        d.numero || '—',
        formatDate(d.data_emissao),
        formatDate(d.data_entrada || d.data_emissao),
        d.contato_nome || '—',
        `${d.cidade || '—'} / ${d.uf || '—'}`,
        d.valor || 0,
        d.chave || '—'
      ]),
      ['', '', '', '', 'TOTAL GERAL:', totalGeral, ''],
      ...RODAPE_PARATECH_XLSX_ROWS
    ]
    const ws = XLSX.utils.aoa_to_sheet(rows)
    XLSX.utils.book_append_sheet(wb, ws, 'Compras_NFe')
    const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    resultados.push({
      nomeArquivo: `${baseName}.xlsx`,
      buffer: new Uint8Array(xlsxBuf),
      tipo: 'xlsx',
      modalidade: 'NFE_Entradas'
    })
  }

  // PDF PROFISSIONAL COM RESUMO NO INÍCIO E TOTAL APENAS NO FINAL
  if (formatos.includes('pdf')) {
    const colunas = ['Número', 'Data Nota', 'Data Entrada', 'Fornecedor', 'Cidade/UF', 'Valor', 'Chave de Acesso']
    const linhas = lista.map(d => [
      d.numero || '—',
      formatDate(d.data_emissao),
      formatDate(d.data_entrada || d.data_emissao),
      (d.contato_nome || '—').slice(0, 36),
      `${d.cidade || '—'}/${d.uf || '—'}`,
      `R$ ${formatMoney(d.valor)}`,
      (d.chave || '—').slice(0, 30) + (d.chave && d.chave.length > 30 ? '...' : '')
    ])

    const pdfBuffer = gerarDocumentoPdfFiscal({
      titulo,
      empresa,
      competencia,
      totalItens: lista.length,
      valorTotal: totalGeral,
      valorMonofasicos: 0,
      colunas,
      linhas,
      colunasAlinhadasDireita: [5],
      orientacao: 'landscape'
    })

    resultados.push({
      nomeArquivo: `${baseName}.pdf`,
      buffer: pdfBuffer,
      tipo: 'pdf',
      modalidade: 'NFE_Entradas'
    })
  }

  return resultados
}

// GERAÇÃO DE RELATÓRIO 2: Resumo de Documentos Fiscais de Serviços Recebidos (NFS-e de Entrada)
// Colunas: Número da nota, Data da nota, Data na entrada, Prestador, Cidade/Estado, Valor, Chave/Código, Total Geral
export function gerarRelatorioNfseEntrada(
  docs: DocumentoFiscalFechamento[],
  empresa: DadosEmpresaFechamento,
  competencia: string,
  formatos: Array<'pdf' | 'xlsx' | 'csv' | 'json'>,
  ordenacao: 'data' | 'numero' | 'contato'
): ArquivoGerado[] {
  // Se não houver serviços tomados, não gera relatório para evitar páginas em branco
  if (!docs || docs.length === 0) {
    return []
  }

  const lista = ordenarDocumentos(docs, ordenacao)
  const totalGeral = lista.reduce((acc, d) => acc + (d.valor || 0), 0)
  const titulo = 'Resumo de Serviços Recebidos (NFS-e Tomados)'
  const baseName = `Relatorio_Servicos_Recebidos_NFSe_${competencia.replace('-', '_')}`
  const resultados: ArquivoGerado[] = []

  // CSV
  if (formatos.includes('csv')) {
    let csv = '\uFEFF'
    csv += `RELATÓRIO FISCAL;${titulo}\r\n`
    csv += `EMPRESA;${empresa.razao_social};CNPJ;${empresa.cnpj};COMPETENCIA;${competencia}\r\n`
    csv += `TOTAL DE ITENS;${lista.length};VALOR TOTAL;${totalGeral.toFixed(2).replace('.', ',')}\r\n\r\n`
    csv += 'NUMERO;DATA DA NOTA;DATA ENTRADA;PRESTADOR;CIDADE/UF;VALOR (R$);CHAVE/CODIGO\r\n'
    lista.forEach(d => {
      csv += `${d.numero || '—'};${formatDate(d.data_emissao)};${formatDate(d.data_entrada || d.data_emissao)};"${(d.contato_nome || '—').replace(/"/g, '""')}";${d.cidade || '—'}/${d.uf || '—'};${(d.valor || 0).toFixed(2).replace('.', ',')};${d.chave || '—'}\r\n`
    })
    csv += `;;;;TOTAL GERAL;${totalGeral.toFixed(2).replace('.', ',')};\r\n${RODAPE_PARATECH_CSV}`
    resultados.push({
      nomeArquivo: `${baseName}.csv`,
      buffer: csv,
      tipo: 'csv',
      modalidade: 'NFSE_Entradas'
    })
  }

  // JSON
  if (formatos.includes('json')) {
    const jsonStr = JSON.stringify({
      titulo,
      empresa,
      competencia,
      gerado_em: new Date().toISOString(),
      resumo_executivo: {
        total_documentos: lista.length,
        valor_total: totalGeral,
        total_monofasicos: 0
      },
      documentos: lista.map(d => ({
        numero: d.numero,
        data_nota: d.data_emissao,
        data_entrada: d.data_entrada || d.data_emissao,
        prestador: d.contato_nome,
        cidade: d.cidade,
        uf: d.uf,
        valor: d.valor,
        chave: d.chave
      }))
    }, null, 2)
    resultados.push({
      nomeArquivo: `${baseName}.json`,
      buffer: jsonStr,
      tipo: 'json',
      modalidade: 'NFSE_Entradas'
    })
  }

  // EXCEL
  if (formatos.includes('xlsx')) {
    const wb = XLSX.utils.book_new()
    const rows = [
      ['RELATÓRIO FISCAL:', titulo],
      ['EMPRESA:', empresa.razao_social, 'CNPJ:', empresa.cnpj, 'COMPETÊNCIA:', competencia],
      [],
      ['RESUMO EXECUTIVO:'],
      ['TOTAL DE DOCUMENTOS:', lista.length, 'VALOR TOTAL APURADO (R$):', totalGeral, 'MONOFÁSICOS (R$):', 0],
      [],
      ['Número da Nota', 'Data da Nota', 'Data Entrada', 'Prestador', 'Cidade / UF', 'Valor (R$)', 'Chave / Código'],
      ...lista.map(d => [
        d.numero || '—',
        formatDate(d.data_emissao),
        formatDate(d.data_entrada || d.data_emissao),
        d.contato_nome || '—',
        `${d.cidade || '—'} / ${d.uf || '—'}`,
        d.valor || 0,
        d.chave || '—'
      ]),
      ['', '', '', '', 'TOTAL GERAL:', totalGeral, ''],
      ...RODAPE_PARATECH_XLSX_ROWS
    ]
    const ws = XLSX.utils.aoa_to_sheet(rows)
    XLSX.utils.book_append_sheet(wb, ws, 'Servicos_NFSe')
    const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    resultados.push({
      nomeArquivo: `${baseName}.xlsx`,
      buffer: new Uint8Array(xlsxBuf),
      tipo: 'xlsx',
      modalidade: 'NFSE_Entradas'
    })
  }

  // PDF PROFISSIONAL COM RESUMO NO INÍCIO E TOTAL APENAS NO FINAL
  if (formatos.includes('pdf')) {
    const colunas = ['Número', 'Data Nota', 'Data Entrada', 'Prestador', 'Cidade/UF', 'Valor', 'Chave/Código']
    const linhas = lista.map(d => [
      d.numero || '—',
      formatDate(d.data_emissao),
      formatDate(d.data_entrada || d.data_emissao),
      (d.contato_nome || '—').slice(0, 36),
      `${d.cidade || '—'}/${d.uf || '—'}`,
      `R$ ${formatMoney(d.valor)}`,
      (d.chave || '—').slice(0, 30) + (d.chave && d.chave.length > 30 ? '...' : '')
    ])

    const pdfBuffer = gerarDocumentoPdfFiscal({
      titulo,
      empresa,
      competencia,
      totalItens: lista.length,
      valorTotal: totalGeral,
      valorMonofasicos: 0,
      colunas,
      linhas,
      colunasAlinhadasDireita: [5],
      orientacao: 'landscape'
    })

    resultados.push({
      nomeArquivo: `${baseName}.pdf`,
      buffer: pdfBuffer,
      tipo: 'pdf',
      modalidade: 'NFSE_Entradas'
    })
  }

  return resultados
}

// GERAÇÃO DE RELATÓRIO 3: Resumo de Notas Fiscais Emitidas - NF-e (Saídas)
// Colunas: Número, Data/Hora, Cliente, Valor, Chave, Total Geral
export function gerarRelatorioNfeSaidas(
  docs: DocumentoFiscalFechamento[],
  empresa: DadosEmpresaFechamento,
  competencia: string,
  formatos: Array<'pdf' | 'xlsx' | 'csv' | 'json'>,
  ordenacao: 'data' | 'numero' | 'contato'
): ArquivoGerado[] {
  // Se não houver NF-e 55 emitidas, não gera relatório para evitar páginas em branco
  if (!docs || docs.length === 0) {
    return []
  }

  const lista = ordenarDocumentos(docs, ordenacao)
  const totalGeral = lista.reduce((acc, d) => acc + (d.valor || 0), 0)
  const titulo = 'Resumo de Notas Fiscais Eletrônicas Emitidas (NF-e - Mod 55)'
  const baseName = `Relatorio_Notas_Emitidas_NFe_${competencia.replace('-', '_')}`
  const resultados: ArquivoGerado[] = []

  // CSV
  if (formatos.includes('csv')) {
    let csv = '\uFEFF'
    csv += `RELATÓRIO FISCAL;${titulo}\r\n`
    csv += `EMPRESA;${empresa.razao_social};CNPJ;${empresa.cnpj};COMPETENCIA;${competencia}\r\n`
    csv += `TOTAL DE ITENS;${lista.length};VALOR TOTAL;${totalGeral.toFixed(2).replace('.', ',')}\r\n\r\n`
    csv += 'NUMERO;DATA/HORA;CLIENTE;VALOR (R$);CHAVE DA NOTA\r\n'
    lista.forEach(d => {
      csv += `${d.numero || '—'};${formatDateTime(d.data_emissao)};"${(d.contato_nome || '—').replace(/"/g, '""')}";${(d.valor || 0).toFixed(2).replace('.', ',')};${d.chave || '—'}\r\n`
    })
    csv += `;;TOTAL GERAL;${totalGeral.toFixed(2).replace('.', ',')};\r\n${RODAPE_PARATECH_CSV}`
    resultados.push({
      nomeArquivo: `${baseName}.csv`,
      buffer: csv,
      tipo: 'csv',
      modalidade: 'NFE_Saidas'
    })
  }

  // JSON
  if (formatos.includes('json')) {
    const jsonStr = JSON.stringify({
      titulo,
      empresa,
      competencia,
      gerado_em: new Date().toISOString(),
      resumo_executivo: {
        total_documentos: lista.length,
        valor_total: totalGeral,
        total_monofasicos: 0
      },
      documentos: lista.map(d => ({
        numero: d.numero,
        data_hora: d.data_emissao,
        cliente: d.contato_nome,
        valor: d.valor,
        chave: d.chave
      }))
    }, null, 2)
    resultados.push({
      nomeArquivo: `${baseName}.json`,
      buffer: jsonStr,
      tipo: 'json',
      modalidade: 'NFE_Saidas'
    })
  }

  // EXCEL
  if (formatos.includes('xlsx')) {
    const wb = XLSX.utils.book_new()
    const rows = [
      ['RELATÓRIO FISCAL:', titulo],
      ['EMPRESA:', empresa.razao_social, 'CNPJ:', empresa.cnpj, 'COMPETÊNCIA:', competencia],
      [],
      ['RESUMO EXECUTIVO:'],
      ['TOTAL DE DOCUMENTOS:', lista.length, 'VALOR TOTAL APURADO (R$):', totalGeral, 'MONOFÁSICOS (R$):', 0],
      [],
      ['Número', 'Data / Hora', 'Cliente / Destinatário', 'Cidade / UF', 'Valor (R$)', 'Chave de Acesso'],
      ...lista.map(d => [
        d.numero || '—',
        formatDateTime(d.data_emissao),
        d.contato_nome || '—',
        `${d.cidade || '—'} / ${d.uf || '—'}`,
        d.valor || 0,
        d.chave || '—'
      ]),
      ['', '', '', 'TOTAL GERAL:', totalGeral, ''],
      ...RODAPE_PARATECH_XLSX_ROWS
    ]
    const ws = XLSX.utils.aoa_to_sheet(rows)
    XLSX.utils.book_append_sheet(wb, ws, 'Vendas_NFe')
    const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    resultados.push({
      nomeArquivo: `${baseName}.xlsx`,
      buffer: new Uint8Array(xlsxBuf),
      tipo: 'xlsx',
      modalidade: 'NFE_Saidas'
    })
  }

  // PDF PROFISSIONAL COM RESUMO NO INÍCIO E TOTAL APENAS NO FINAL
  if (formatos.includes('pdf')) {
    const colunas = ['Número', 'Data/Hora', 'Cliente / Destinatário', 'Cidade/UF', 'Valor', 'Chave de Acesso']
    const linhas = lista.map(d => [
      d.numero || '—',
      formatDateTime(d.data_emissao),
      (d.contato_nome || '—').slice(0, 36),
      `${d.cidade || '—'}/${d.uf || '—'}`,
      `R$ ${formatMoney(d.valor)}`,
      (d.chave || '—').slice(0, 30) + (d.chave && d.chave.length > 30 ? '...' : '')
    ])

    const pdfBuffer = gerarDocumentoPdfFiscal({
      titulo,
      empresa,
      competencia,
      totalItens: lista.length,
      valorTotal: totalGeral,
      valorMonofasicos: 0,
      colunas,
      linhas,
      colunasAlinhadasDireita: [4],
      orientacao: 'landscape'
    })

    resultados.push({
      nomeArquivo: `${baseName}.pdf`,
      buffer: pdfBuffer,
      tipo: 'pdf',
      modalidade: 'NFE_Saidas'
    })
  }

  return resultados
}

// GERAÇÃO DE RELATÓRIO 4: Resumo de Notas Fiscais De Serviços Emitidas - NFS-e (Saídas)
// Colunas: Número, Data/Hora, Cliente, Valor, Chave, Total Geral
export function gerarRelatorioNfseSaidas(
  docs: DocumentoFiscalFechamento[],
  empresa: DadosEmpresaFechamento,
  competencia: string,
  formatos: Array<'pdf' | 'xlsx' | 'csv' | 'json'>,
  ordenacao: 'data' | 'numero' | 'contato'
): ArquivoGerado[] {
  // Se não houver serviços prestados, não gera relatório para evitar páginas em branco
  if (!docs || docs.length === 0) {
    return []
  }

  const lista = ordenarDocumentos(docs, ordenacao)
  const totalGeral = lista.reduce((acc, d) => acc + (d.valor || 0), 0)
  const titulo = 'Resumo de Notas Fiscais de Serviços Emitidas (NFS-e de Saída)'
  const baseName = `Relatorio_Servicos_Emitidos_NFSe_${competencia.replace('-', '_')}`
  const resultados: ArquivoGerado[] = []

  // CSV
  if (formatos.includes('csv')) {
    let csv = '\uFEFF'
    csv += `RELATÓRIO FISCAL;${titulo}\r\n`
    csv += `EMPRESA;${empresa.razao_social};CNPJ;${empresa.cnpj};COMPETENCIA;${competencia}\r\n`
    csv += `TOTAL DE ITENS;${lista.length};VALOR TOTAL;${totalGeral.toFixed(2).replace('.', ',')}\r\n\r\n`
    csv += 'NUMERO;DATA/HORA;TOMADOR/CLIENTE;VALOR (R$);CHAVE/CODIGO\r\n'
    lista.forEach(d => {
      csv += `${d.numero || '—'};${formatDateTime(d.data_emissao)};"${(d.contato_nome || '—').replace(/"/g, '""')}";${(d.valor || 0).toFixed(2).replace('.', ',')};${d.chave || '—'}\r\n`
    })
    csv += `;;TOTAL GERAL;${totalGeral.toFixed(2).replace('.', ',')};\r\n${RODAPE_PARATECH_CSV}`
    resultados.push({
      nomeArquivo: `${baseName}.csv`,
      buffer: csv,
      tipo: 'csv',
      modalidade: 'NFSE_Saidas'
    })
  }

  // JSON
  if (formatos.includes('json')) {
    const jsonStr = JSON.stringify({
      titulo,
      empresa,
      competencia,
      gerado_em: new Date().toISOString(),
      resumo_executivo: {
        total_documentos: lista.length,
        valor_total: totalGeral,
        total_monofasicos: 0
      },
      documentos: lista.map(d => ({
        numero: d.numero,
        data_hora: d.data_emissao,
        tomador: d.contato_nome,
        valor: d.valor,
        chave: d.chave
      }))
    }, null, 2)
    resultados.push({
      nomeArquivo: `${baseName}.json`,
      buffer: jsonStr,
      tipo: 'json',
      modalidade: 'NFSE_Saidas'
    })
  }

  // EXCEL
  if (formatos.includes('xlsx')) {
    const wb = XLSX.utils.book_new()
    const rows = [
      ['RELATÓRIO FISCAL:', titulo],
      ['EMPRESA:', empresa.razao_social, 'CNPJ:', empresa.cnpj, 'COMPETÊNCIA:', competencia],
      [],
      ['RESUMO EXECUTIVO:'],
      ['TOTAL DE DOCUMENTOS:', lista.length, 'VALOR TOTAL APURADO (R$):', totalGeral, 'MONOFÁSICOS (R$):', 0],
      [],
      ['Número', 'Data / Hora', 'Tomador / Cliente', 'Valor (R$)', 'Chave / Código'],
      ...lista.map(d => [
        d.numero || '—',
        formatDateTime(d.data_emissao),
        d.contato_nome || '—',
        d.valor || 0,
        d.chave || '—'
      ]),
      ['', '', 'TOTAL GERAL:', totalGeral, ''],
      ...RODAPE_PARATECH_XLSX_ROWS
    ]
    const ws = XLSX.utils.aoa_to_sheet(rows)
    XLSX.utils.book_append_sheet(wb, ws, 'Servicos_Prestados')
    const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    resultados.push({
      nomeArquivo: `${baseName}.xlsx`,
      buffer: new Uint8Array(xlsxBuf),
      tipo: 'xlsx',
      modalidade: 'NFSE_Saidas'
    })
  }

  // PDF PROFISSIONAL COM RESUMO NO INÍCIO E TOTAL APENAS NO FINAL
  if (formatos.includes('pdf')) {
    const colunas = ['Número', 'Data/Hora', 'Cliente / Tomador', 'Valor', 'Chave/Código']
    const linhas = lista.map(d => [
      d.numero || '—',
      formatDateTime(d.data_emissao),
      (d.contato_nome || '—').slice(0, 42),
      `R$ ${formatMoney(d.valor)}`,
      d.chave || '—'
    ])

    const pdfBuffer = gerarDocumentoPdfFiscal({
      titulo,
      empresa,
      competencia,
      totalItens: lista.length,
      valorTotal: totalGeral,
      valorMonofasicos: 0,
      colunas,
      linhas,
      colunasAlinhadasDireita: [3],
      orientacao: 'landscape'
    })

    resultados.push({
      nomeArquivo: `${baseName}.pdf`,
      buffer: pdfBuffer,
      tipo: 'pdf',
      modalidade: 'NFSE_Saidas'
    })
  }

  return resultados
}

// GERAÇÃO DE RELATÓRIO 5: Resumo de Notas Fiscais ao Consumidor Emitidas - NFC-e (Saídas)
// Colunas: Número, Data/Hora, Cliente, Valor, Chave, Total Geral
export function gerarRelatorioNfceSaidas(
  docs: DocumentoFiscalFechamento[],
  empresa: DadosEmpresaFechamento,
  competencia: string,
  formatos: Array<'pdf' | 'xlsx' | 'csv' | 'json'>,
  ordenacao: 'data' | 'numero' | 'contato'
): ArquivoGerado[] {
  // Se não houver NFC-e 65 emitidas, não gera relatório para evitar páginas em branco
  if (!docs || docs.length === 0) {
    return []
  }

  const lista = ordenarDocumentos(docs, ordenacao)
  const totalGeral = lista.reduce((acc, d) => acc + (d.valor || 0), 0)
  const titulo = 'Resumo de Notas Fiscais ao Consumidor Eletrônicas (NFC-e - Mod 65)'
  const baseName = `Relatorio_Vendas_NFCe_${competencia.replace('-', '_')}`
  const resultados: ArquivoGerado[] = []

  // CSV
  if (formatos.includes('csv')) {
    let csv = '\uFEFF'
    csv += `RELATÓRIO FISCAL;${titulo}\r\n`
    csv += `EMPRESA;${empresa.razao_social};CNPJ;${empresa.cnpj};COMPETENCIA;${competencia}\r\n`
    csv += `TOTAL DE ITENS;${lista.length};VALOR TOTAL;${totalGeral.toFixed(2).replace('.', ',')}\r\n\r\n`
    csv += 'NUMERO;DATA/HORA;CONSUMIDOR;VALOR (R$);CHAVE DA NOTA\r\n'
    lista.forEach(d => {
      csv += `${d.numero || '—'};${formatDateTime(d.data_emissao)};"${(d.contato_nome || 'Consumidor Final').replace(/"/g, '""')}";${(d.valor || 0).toFixed(2).replace('.', ',')};${d.chave || '—'}\r\n`
    })
    csv += `;;TOTAL GERAL;${totalGeral.toFixed(2).replace('.', ',')};\r\n${RODAPE_PARATECH_CSV}`
    resultados.push({
      nomeArquivo: `${baseName}.csv`,
      buffer: csv,
      tipo: 'csv',
      modalidade: 'NFCE_Saidas'
    })
  }

  // JSON
  if (formatos.includes('json')) {
    const jsonStr = JSON.stringify({
      titulo,
      empresa,
      competencia,
      gerado_em: new Date().toISOString(),
      resumo_executivo: {
        total_documentos: lista.length,
        valor_total: totalGeral,
        total_monofasicos: 0
      },
      documentos: lista.map(d => ({
        numero: d.numero,
        data_hora: d.data_emissao,
        consumidor: d.contato_nome || 'Consumidor Final',
        valor: d.valor,
        chave: d.chave
      }))
    }, null, 2)
    resultados.push({
      nomeArquivo: `${baseName}.json`,
      buffer: jsonStr,
      tipo: 'json',
      modalidade: 'NFCE_Saidas'
    })
  }

  // EXCEL
  if (formatos.includes('xlsx')) {
    const wb = XLSX.utils.book_new()
    const rows = [
      ['RELATÓRIO FISCAL:', titulo],
      ['EMPRESA:', empresa.razao_social, 'CNPJ:', empresa.cnpj, 'COMPETÊNCIA:', competencia],
      [],
      ['RESUMO EXECUTIVO:'],
      ['TOTAL DE DOCUMENTOS:', lista.length, 'VALOR TOTAL APURADO (R$):', totalGeral, 'MONOFÁSICOS (R$):', 0],
      [],
      ['Número', 'Data / Hora', 'Consumidor / Destinatário', 'Valor (R$)', 'Chave de Acesso'],
      ...lista.map(d => [
        d.numero || '—',
        formatDateTime(d.data_emissao),
        d.contato_nome || 'Consumidor Final',
        d.valor || 0,
        d.chave || '—'
      ]),
      ['', '', '', 'TOTAL GERAL:', totalGeral, ''],
      ...RODAPE_PARATECH_XLSX_ROWS
    ]
    const ws = XLSX.utils.aoa_to_sheet(rows)
    XLSX.utils.book_append_sheet(wb, ws, 'Vendas_NFCe')
    const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    resultados.push({
      nomeArquivo: `${baseName}.xlsx`,
      buffer: new Uint8Array(xlsxBuf),
      tipo: 'xlsx',
      modalidade: 'NFCE_Saidas'
    })
  }

  // PDF PROFISSIONAL COM RESUMO NO INÍCIO E TOTAL APENAS NO FINAL
  if (formatos.includes('pdf')) {
    const colunas = ['Número', 'Data/Hora', 'Consumidor', 'Valor', 'Chave de Acesso']
    const linhas = lista.map(d => [
      d.numero || '—',
      formatDateTime(d.data_emissao),
      (d.contato_nome || 'Consumidor Final').slice(0, 36),
      `R$ ${formatMoney(d.valor)}`,
      (d.chave || '—').slice(0, 30) + (d.chave && d.chave.length > 30 ? '...' : '')
    ])

    const pdfBuffer = gerarDocumentoPdfFiscal({
      titulo,
      empresa,
      competencia,
      totalItens: lista.length,
      valorTotal: totalGeral,
      valorMonofasicos: 0,
      colunas,
      linhas,
      colunasAlinhadasDireita: [3],
      orientacao: 'landscape'
    })

    resultados.push({
      nomeArquivo: `${baseName}.pdf`,
      buffer: pdfBuffer,
      tipo: 'pdf',
      modalidade: 'NFCE_Saidas'
    })
  }

  return resultados
}

// ============================================================================
// GERAÇÃO DE RELATÓRIO CONSOLIDADO / UNIFICADO DE SAÍDAS (VENDAS)
// Reúne NF-e (Mod 55), NFC-e (Mod 65) e NFS-e (Serviços) em um único relatório
// Apura subtotais por modelo e Total Geral Faturado (atendendo contabilidades
// que exigem o faturamento unificado e contabilidades que exigem tudo somado)
// ============================================================================
export function gerarRelatorioConsolidadoSaidas(params: {
  nfeDocs?: DocumentoFiscalFechamento[]
  nfceDocs?: DocumentoFiscalFechamento[]
  nfseDocs?: DocumentoFiscalFechamento[]
  incluirNfe: boolean
  incluirNfce: boolean
  incluirNfse: boolean
  empresa: DadosEmpresaFechamento
  competencia: string
  formatos: Array<'pdf' | 'xlsx' | 'csv' | 'json'>
  ordenacao: 'data' | 'numero' | 'contato'
}): ArquivoGerado[] {
  const {
    nfeDocs = [],
    nfceDocs = [],
    nfseDocs = [],
    incluirNfe,
    incluirNfce,
    incluirNfse,
    empresa,
    competencia,
    formatos,
    ordenacao
  } = params

  const listaNfe = incluirNfe ? (nfeDocs || []) : []
  const listaNfce = incluirNfce ? (nfceDocs || []) : []
  const listaNfse = incluirNfse ? (nfseDocs || []) : []

  // Anota o modelo legível de cada nota
  const docsComModelo: Array<DocumentoFiscalFechamento & { modeloRotulo: string }> = [
    ...listaNfe.map(d => ({ ...d, modeloRotulo: 'NF-e (Mod 55)' })),
    ...listaNfce.map(d => ({ ...d, modeloRotulo: 'NFC-e (Mod 65)' })),
    ...listaNfse.map(d => ({ ...d, modeloRotulo: 'NFS-e (Serviço)' }))
  ]

  // Se não houver nenhum documento das modalidades selecionadas, retorna vazio
  if (docsComModelo.length === 0) {
    return []
  }

  // Ordena a lista unificada
  const lista = ordenarDocumentos(docsComModelo, ordenacao) as Array<DocumentoFiscalFechamento & { modeloRotulo: string }>

  // Subtotais por modalidade e total consolidado
  const totalNfe = listaNfe.reduce((acc, d) => acc + (d.valor || 0), 0)
  const totalNfce = listaNfce.reduce((acc, d) => acc + (d.valor || 0), 0)
  const totalNfse = listaNfse.reduce((acc, d) => acc + (d.valor || 0), 0)
  const totalGeral = totalNfe + totalNfce + totalNfse

  const titulo = 'Resumo Consolidado de Notas Fiscais de Vendas e Saídas (Unificado)'
  const baseName = `Relatorio_Resumo_Vendas_Consolidado_${competencia.replace('-', '_')}`
  const resultados: ArquivoGerado[] = []

  // CSV
  if (formatos.includes('csv')) {
    let csv = '\uFEFF'
    csv += `RELATÓRIO FISCAL;${titulo}\r\n`
    csv += `EMPRESA;${empresa.razao_social};CNPJ;${empresa.cnpj};COMPETENCIA;${competencia}\r\n`
    csv += `TOTAL CONSOLIDADO;${totalGeral.toFixed(2).replace('.', ',')};DOCUMENTOS TOTAIS;${lista.length}\r\n`
    if (incluirNfce) csv += `SUBTOTAL NFC-E (MOD 65);${totalNfce.toFixed(2).replace('.', ',')};NOTAS;${listaNfce.length}\r\n`
    if (incluirNfe) csv += `SUBTOTAL NF-E (MOD 55);${totalNfe.toFixed(2).replace('.', ',')};NOTAS;${listaNfe.length}\r\n`
    if (incluirNfse) csv += `SUBTOTAL NFS-E (SERVICOS);${totalNfse.toFixed(2).replace('.', ',')};NOTAS;${listaNfse.length}\r\n`
    csv += '\r\nMODELO;NUMERO;DATA/HORA;CLIENTE / DESTINATARIO;CIDADE/UF;VALOR (R$);CHAVE DE ACESSO / CODIGO\r\n'

    lista.forEach(d => {
      const contato = (d.contato_nome || (d.modalidade === 'nfce_saidas' ? 'Consumidor Final' : '—')).replace(/"/g, '""')
      const localidade = d.cidade ? `${d.cidade}/${d.uf || ''}` : '—'
      csv += `${d.modeloRotulo};${d.numero || '—'};${formatDateTime(d.data_emissao)};"${contato}";${localidade};${(d.valor || 0).toFixed(2).replace('.', ',')};${d.chave || '—'}\r\n`
    })

    csv += `;;;;TOTAL GERAL CONSOLIDADO;${totalGeral.toFixed(2).replace('.', ',')};\r\n${RODAPE_PARATECH_CSV}`
    resultados.push({
      nomeArquivo: `${baseName}.csv`,
      buffer: csv,
      tipo: 'csv',
      modalidade: 'Relatorios'
    })
  }

  // JSON
  if (formatos.includes('json')) {
    const jsonStr = JSON.stringify({
      titulo,
      empresa,
      competencia,
      gerado_em: new Date().toISOString(),
      resumo_executivo: {
        total_documentos_geral: lista.length,
        valor_total_consolidado: totalGeral,
        subtotais: {
          nfce_mod65: { quantidade: listaNfce.length, valor_total: totalNfce },
          nfe_mod55: { quantidade: listaNfe.length, valor_total: totalNfe },
          nfse_servicos: { quantidade: listaNfse.length, valor_total: totalNfse }
        }
      },
      documentos: lista.map(d => ({
        modelo: d.modeloRotulo,
        numero: d.numero,
        data_hora: d.data_emissao,
        cliente_destinatario: d.contato_nome || (d.modalidade === 'nfce_saidas' ? 'Consumidor Final' : '—'),
        cidade: d.cidade,
        uf: d.uf,
        valor: d.valor,
        chave: d.chave
      }))
    }, null, 2)
    resultados.push({
      nomeArquivo: `${baseName}.json`,
      buffer: jsonStr,
      tipo: 'json',
      modalidade: 'Relatorios'
    })
  }

  // EXCEL
  if (formatos.includes('xlsx')) {
    const wb = XLSX.utils.book_new()
    const rows = [
      ['RELATÓRIO FISCAL:', titulo],
      ['EMPRESA:', empresa.razao_social, 'CNPJ:', empresa.cnpj, 'COMPETÊNCIA:', competencia],
      [],
      ['DEMONSTRATIVO CONSOLIDADO DO FATURAMENTO (VENDAS):'],
      ['FATURAMENTO BRUTO CONSOLIDADO (R$):', totalGeral, 'TOTAL DE DOCUMENTOS:', lista.length],
      ...(incluirNfce ? [['Subtotal NFC-e (Modelo 65):', totalNfce, 'Qtd Notas:', listaNfce.length]] : []),
      ...(incluirNfe ? [['Subtotal NF-e (Modelo 55):', totalNfe, 'Qtd Notas:', listaNfe.length]] : []),
      ...(incluirNfse ? [['Subtotal NFS-e (Serviços):', totalNfse, 'Qtd Notas:', listaNfse.length]] : []),
      [],
      ['Modelo', 'Número', 'Data / Hora', 'Cliente / Destinatário', 'Cidade / UF', 'Valor (R$)', 'Chave de Acesso / Código'],
      ...lista.map(d => [
        d.modeloRotulo,
        d.numero || '—',
        formatDateTime(d.data_emissao),
        d.contato_nome || (d.modalidade === 'nfce_saidas' ? 'Consumidor Final' : '—'),
        d.cidade ? `${d.cidade} / ${d.uf || ''}` : '—',
        d.valor || 0,
        d.chave || '—'
      ]),
      ['', '', '', '', 'TOTAL CONSOLIDADO:', totalGeral, ''],
      ...RODAPE_PARATECH_XLSX_ROWS
    ]
    const ws = XLSX.utils.aoa_to_sheet(rows)
    XLSX.utils.book_append_sheet(wb, ws, 'Vendas_Consolidadas')
    const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    resultados.push({
      nomeArquivo: `${baseName}.xlsx`,
      buffer: new Uint8Array(xlsxBuf),
      tipo: 'xlsx',
      modalidade: 'Relatorios'
    })
  }

  // PDF
  if (formatos.includes('pdf')) {
    const cards: CardResumoPdf[] = [
      {
        rotulo: 'FATURAMENTO TOTAL CONSOLIDADO',
        valor: `R$ ${formatMoney(totalGeral)} (${lista.length} notas)`,
        cor: 'verde'
      }
    ]

    if (incluirNfce) {
      cards.push({
        rotulo: 'SUBTOTAL NFC-E (MOD 65)',
        valor: `R$ ${formatMoney(totalNfce)} (${listaNfce.length} notas)`,
        cor: 'indigo'
      })
    }

    if (incluirNfe) {
      cards.push({
        rotulo: 'SUBTOTAL NF-E (MOD 55)',
        valor: `R$ ${formatMoney(totalNfe)} (${listaNfe.length} notas)`,
        cor: 'azul'
      })
    }

    if (incluirNfse) {
      cards.push({
        rotulo: 'SUBTOTAL NFS-E (SERVIÇOS)',
        valor: `R$ ${formatMoney(totalNfse)} (${listaNfse.length} notas)`,
        cor: 'amber'
      })
    }

    const colunas = ['Modelo', 'Número', 'Data/Hora', 'Cliente / Destinatário', 'Cidade/UF', 'Valor', 'Chave / Protocolo']
    const linhas = lista.map(d => [
      d.modeloRotulo,
      d.numero || '—',
      formatDateTime(d.data_emissao),
      (d.contato_nome || (d.modalidade === 'nfce_saidas' ? 'Consumidor Final' : '—')).slice(0, 32),
      d.cidade ? `${d.cidade.slice(0, 14)}/${d.uf || ''}` : '—',
      `R$ ${formatMoney(d.valor)}`,
      (d.chave || '—').slice(0, 26) + (d.chave && d.chave.length > 26 ? '...' : '')
    ])

    const pdfBuffer = gerarDocumentoPdfFiscal({
      titulo,
      empresa,
      competencia,
      totalItens: lista.length,
      valorTotal: totalGeral,
      cardsResumo: cards,
      colunas,
      linhas,
      colunasAlinhadasDireita: [5],
      orientacao: 'landscape'
    })

    resultados.push({
      nomeArquivo: `${baseName}.pdf`,
      buffer: pdfBuffer,
      tipo: 'pdf',
      modalidade: 'Relatorios'
    })
  }

  return resultados
}

// ============================================================================
// GERAÇÃO DE RELATÓRIO DE QUEBRAS DE SEQUÊNCIA DE NUMERAÇÃO (GAPS)
// Detecta saltos de numeração em NF-e (Mod 55) e NFC-e (Mod 65)
// Suporta separação por modelo ou consolidação unificada com badges e contagens
// ============================================================================
export function gerarRelatorioQuebrasSequencia(params: {
  quebrasNfe?: QuebraSequenciaItem[]
  quebrasNfce?: QuebraSequenciaItem[]
  incluirNfe: boolean
  incluirNfce: boolean
  modoAgrupamento: 'consolidado' | 'separado' | 'ambos'
  empresa: DadosEmpresaFechamento
  competencia: string
  formatos: Array<'pdf' | 'xlsx' | 'csv' | 'json'>
}): ArquivoGerado[] {
  const {
    quebrasNfe = [],
    quebrasNfce = [],
    incluirNfe,
    incluirNfce,
    modoAgrupamento,
    empresa,
    competencia,
    formatos
  } = params

  const listaNfe = incluirNfe ? (quebrasNfe || []) : []
  const listaNfce = incluirNfce ? (quebrasNfce || []) : []
  const resultados: ArquivoGerado[] = []

  function gerarArquivosQuebra(
    lista: QuebraSequenciaItem[],
    titulo: string,
    baseName: string,
    sheetName: string
  ) {
    if (lista.length === 0) return

    const totalNotasPuladas = lista.reduce((acc, q) => acc + (q.quantidade_faltante || 0), 0)

    // CSV
    if (formatos.includes('csv')) {
      let csv = '\uFEFF'
      csv += `RELATÓRIO FISCAL;${titulo}\r\n`
      csv += `EMPRESA;${empresa.razao_social};CNPJ;${empresa.cnpj};COMPETENCIA;${competencia}\r\n`
      csv += `TOTAL INTERVALOS PULADOS;${lista.length};TOTAL NOTAS FALTANTES;${totalNotasPuladas}\r\n\r\n`
      csv += 'MODELO;SERIE;INTERVALO FALTANTE;QUANTIDADE NOTAS PULADAS;NOTA ANTERIOR;NOTA POSTERIOR;STATUS / ACAO SUGERIDA\r\n'
      lista.forEach(q => {
        const faixa = q.esperado_de === q.esperado_ate ? `Nº ${q.esperado_de}` : `Nº ${q.esperado_de} até ${q.esperado_ate}`
        csv += `${q.modelo};Série ${q.serie};${faixa};${q.quantidade_faltante};Nº ${q.anterior_emitido};Nº ${q.posterior_emitido};Pendente de Inutilização SEFAZ\r\n`
      })
      csv += `;;TOTAL GERAL NOTAS PULADAS;${totalNotasPuladas};;;\r\n${RODAPE_PARATECH_CSV}`
      resultados.push({
        nomeArquivo: `${baseName}.csv`,
        buffer: csv,
        tipo: 'csv',
        modalidade: 'Relatorios'
      })
    }

    // JSON
    if (formatos.includes('json')) {
      const jsonStr = JSON.stringify({
        titulo,
        empresa,
        competencia,
        gerado_em: new Date().toISOString(),
        resumo_executivo: {
          total_intervalos: lista.length,
          total_notas_puladas: totalNotasPuladas
        },
        quebras: lista.map(q => ({
          modelo: q.modelo,
          serie: q.serie,
          esperado_de: q.esperado_de,
          esperado_ate: q.esperado_ate,
          quantidade_faltante: q.quantidade_faltante,
          anterior_emitido: q.anterior_emitido,
          posterior_emitido: q.posterior_emitido,
          status: 'Pendente de Inutilização SEFAZ'
        }))
      }, null, 2)
      resultados.push({
        nomeArquivo: `${baseName}.json`,
        buffer: jsonStr,
        tipo: 'json',
        modalidade: 'Relatorios'
      })
    }

    // EXCEL (XLSX)
    if (formatos.includes('xlsx')) {
      const wb = XLSX.utils.book_new()
      const rows = [
        ['RELATÓRIO FISCAL:', titulo],
        ['EMPRESA:', empresa.razao_social, 'CNPJ:', empresa.cnpj, 'COMPETÊNCIA:', competencia],
        [],
        ['RESUMO EXECUTIVO DE AUDITORIA FISCAL:'],
        ['TOTAL DE INTERVALOS COM QUEBRA:', lista.length, 'TOTAL DE NOTAS PULADAS/FALTANTES:', totalNotasPuladas],
        [],
        ['Modelo', 'Série', 'Intervalo Faltante', 'Qtd. Pulada', 'Nota Anterior', 'Nota Posterior', 'Situação / Ação'],
        ...lista.map(q => [
          q.modelo,
          `Série ${q.serie}`,
          q.esperado_de === q.esperado_ate ? `Nº ${q.esperado_de}` : `Nº ${q.esperado_de} até ${q.esperado_ate}`,
          q.quantidade_faltante,
          `Nº ${q.anterior_emitido}`,
          `Nº ${q.posterior_emitido}`,
          'Pendente de Inutilização SEFAZ'
        ]),
        ['', '', 'TOTAL GERAL:', totalNotasPuladas, '', '', ''],
        ...RODAPE_PARATECH_XLSX_ROWS
      ]
      const ws = XLSX.utils.aoa_to_sheet(rows)
      XLSX.utils.book_append_sheet(wb, ws, sheetName)
      const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
      resultados.push({
        nomeArquivo: `${baseName}.xlsx`,
        buffer: new Uint8Array(xlsxBuf),
        tipo: 'xlsx',
        modalidade: 'Relatorios'
      })
    }

    // PDF PROFISSIONAL COM BANNER E CARDS
    if (formatos.includes('pdf')) {
      const cards: CardResumoPdf[] = [
        {
          rotulo: 'INTERVALOS COM QUEBRA',
          valor: `${lista.length} intervalo(s)`,
          cor: 'amber'
        },
        {
          rotulo: 'NOTAS PULADAS / FALTANTES',
          valor: `${totalNotasPuladas} nota(s)`,
          cor: 'amber'
        },
        {
          rotulo: 'SITUAÇÃO SEFAZ',
          valor: 'Pendentes de Inutilização',
          cor: 'slate'
        }
      ]

      const colunas = ['Modelo', 'Série', 'Intervalo Faltante', 'Qtd. Pulada', 'Nota Anterior', 'Nota Posterior', 'Situação']
      const linhas = lista.map(q => [
        q.modelo,
        `Série ${q.serie}`,
        q.esperado_de === q.esperado_ate ? `Nº ${q.esperado_de}` : `Nº ${q.esperado_de} até ${q.esperado_ate}`,
        `${q.quantidade_faltante} nota(s)`,
        `Nº ${q.anterior_emitido}`,
        `Nº ${q.posterior_emitido}`,
        'Pendente de Inutilização'
      ])

      const pdfBuffer = gerarDocumentoPdfFiscal({
        titulo,
        empresa,
        competencia,
        totalItens: lista.length,
        valorTotal: totalNotasPuladas,
        cardsResumo: cards,
        colunas,
        linhas,
        colunasAlinhadasDireita: [3],
        orientacao: 'landscape',
        footerColIdx: 3,
        footerRotulo: 'TOTAL FINAL:',
        footerTotalTexto: `${totalNotasPuladas} nota(s)`
      })

      resultados.push({
        nomeArquivo: `${baseName}.pdf`,
        buffer: pdfBuffer,
        tipo: 'pdf',
        modalidade: 'Relatorios'
      })
    }
  }

  // 1. GERAÇÃO SEPARADA
  if (modoAgrupamento === 'separado' || modoAgrupamento === 'ambos') {
    if (incluirNfe && listaNfe.length > 0) {
      gerarArquivosQuebra(
        listaNfe,
        'Auditoria de Quebras de Sequência de Numeração (NF-e - Mod 55)',
        `Relatorio_Quebras_Sequencia_NFe_${competencia.replace('-', '_')}`,
        'Quebras_NFe'
      )
    }
    if (incluirNfce && listaNfce.length > 0) {
      gerarArquivosQuebra(
        listaNfce,
        'Auditoria de Quebras de Sequência de Numeração (NFC-e - Mod 65)',
        `Relatorio_Quebras_Sequencia_NFCe_${competencia.replace('-', '_')}`,
        'Quebras_NFCe'
      )
    }
  }

  // 2. GERAÇÃO CONSOLIDADA / UNIFICADA
  if (modoAgrupamento === 'consolidado' || modoAgrupamento === 'ambos') {
    const unificadas = [...listaNfe, ...listaNfce]
    if (unificadas.length > 0) {
      gerarArquivosQuebra(
        unificadas,
        'Auditoria de Quebras de Sequência de Numeração Consolidada (NF-e e NFC-e)',
        `Relatorio_Quebras_Sequencia_Consolidado_${competencia.replace('-', '_')}`,
        'Quebras_Consolidado'
      )
    }
  }

  return resultados
}

// ============================================================================
// GERAÇÃO DE RELATÓRIO DE NOTAS INUTILIZADAS NA SEFAZ
// Relaciona todas as faixas e números oficialmente inutilizados junto ao Fisco
// Suporta separação por modelo ou consolidação unificada com protocolo e datas
// ============================================================================
export function gerarRelatorioNotasInutilizadas(params: {
  inutilizadasNfe?: InutilizacaoItem[]
  inutilizadasNfce?: InutilizacaoItem[]
  incluirNfe: boolean
  incluirNfce: boolean
  modoAgrupamento: 'consolidado' | 'separado' | 'ambos'
  empresa: DadosEmpresaFechamento
  competencia: string
  formatos: Array<'pdf' | 'xlsx' | 'csv' | 'json'>
}): ArquivoGerado[] {
  const {
    inutilizadasNfe = [],
    inutilizadasNfce = [],
    incluirNfe,
    incluirNfce,
    modoAgrupamento,
    empresa,
    competencia,
    formatos
  } = params

  const listaNfe = incluirNfe ? (inutilizadasNfe || []) : []
  const listaNfce = incluirNfce ? (inutilizadasNfce || []) : []
  const resultados: ArquivoGerado[] = []

  function gerarArquivosInut(
    lista: InutilizacaoItem[],
    titulo: string,
    baseName: string,
    sheetName: string
  ) {
    if (lista.length === 0) return

    const totalNotasInutilizadas = lista.reduce((acc, it) => {
      const q = (it.numero_final && it.numero_inicial) ? (it.numero_final - it.numero_inicial + 1) : 1
      return acc + (q || 1)
    }, 0)

    // CSV
    if (formatos.includes('csv')) {
      let csv = '\uFEFF'
      csv += `RELATÓRIO FISCAL;${titulo}\r\n`
      csv += `EMPRESA;${empresa.razao_social};CNPJ;${empresa.cnpj};COMPETENCIA;${competencia}\r\n`
      csv += `TOTAL FAIXAS INUTILIZADAS;${lista.length};TOTAL NOTAS INUTILIZADAS;${totalNotasInutilizadas}\r\n\r\n`
      csv += 'MODELO;SERIE;FAIXA INUTILIZADA;QUANTIDADE NOTAS;PROTOCOLO SEFAZ;DATA / HORA;JUSTIFICATIVA SEFAZ;SITUACAO\r\n'
      lista.forEach(it => {
        const modNome = (it.modelo === '55' || it.modelo.includes('55')) ? 'NF-e (Mod 55)' : 'NFC-e (Mod 65)'
        const faixa = it.numero_inicial === it.numero_final ? `Nº ${it.numero_inicial}` : `Nº ${it.numero_inicial} até ${it.numero_final}`
        const qtd = (it.numero_final - it.numero_inicial + 1) || 1
        const dt = (it.data_hora || it.created_at) ? formatDateTime(it.data_hora || it.created_at) : '—'
        csv += `${modNome};Série ${it.serie || '1'};${faixa};${qtd};${it.protocolo || '—'};${dt};"${(it.justificativa || '—').replace(/"/g, '""')}";${it.motivo_sefaz || 'Inutilização Homologada'}\r\n`
      })
      csv += `;;TOTAL GERAL NOTAS INUTILIZADAS;${totalNotasInutilizadas};;;;\r\n${RODAPE_PARATECH_CSV}`
      resultados.push({
        nomeArquivo: `${baseName}.csv`,
        buffer: csv,
        tipo: 'csv',
        modalidade: 'Relatorios'
      })
    }

    // JSON
    if (formatos.includes('json')) {
      const jsonStr = JSON.stringify({
        titulo,
        empresa,
        competencia,
        gerado_em: new Date().toISOString(),
        resumo_executivo: {
          total_faixas: lista.length,
          total_notas_inutilizadas: totalNotasInutilizadas
        },
        inutilizacoes: lista.map(it => ({
          modelo: (it.modelo === '55' || it.modelo.includes('55')) ? 'NF-e (Mod 55)' : 'NFC-e (Mod 65)',
          serie: it.serie,
          numero_inicial: it.numero_inicial,
          numero_final: it.numero_final,
          quantidade: (it.numero_final - it.numero_inicial + 1) || 1,
          protocolo: it.protocolo,
          data_hora: it.data_hora || it.created_at,
          justificativa: it.justificativa,
          status_sefaz: it.status_sefaz,
          motivo_sefaz: it.motivo_sefaz
        }))
      }, null, 2)
      resultados.push({
        nomeArquivo: `${baseName}.json`,
        buffer: jsonStr,
        tipo: 'json',
        modalidade: 'Relatorios'
      })
    }

    // EXCEL (XLSX)
    if (formatos.includes('xlsx')) {
      const wb = XLSX.utils.book_new()
      const rows = [
        ['RELATÓRIO FISCAL:', titulo],
        ['EMPRESA:', empresa.razao_social, 'CNPJ:', empresa.cnpj, 'COMPETÊNCIA:', competencia],
        [],
        ['RESUMO EXECUTIVO DE INUTILIZAÇÃO NA SEFAZ:'],
        ['TOTAL DE FAIXAS HOMOLOGADAS:', lista.length, 'TOTAL DE NOTAS INUTILIZADAS:', totalNotasInutilizadas],
        [],
        ['Modelo', 'Série', 'Faixa Inutilizada', 'Qtd. Notas', 'Protocolo SEFAZ', 'Data / Hora', 'Justificativa SEFAZ', 'Situação'],
        ...lista.map(it => {
          const modNome = (it.modelo === '55' || it.modelo.includes('55')) ? 'NF-e (Mod 55)' : 'NFC-e (Mod 65)'
          const faixa = it.numero_inicial === it.numero_final ? `Nº ${it.numero_inicial}` : `Nº ${it.numero_inicial} até ${it.numero_final}`
          const qtd = (it.numero_final - it.numero_inicial + 1) || 1
          const dt = (it.data_hora || it.created_at) ? formatDateTime(it.data_hora || it.created_at) : '—'
          return [
            modNome,
            `Série ${it.serie || '1'}`,
            faixa,
            qtd,
            it.protocolo || '—',
            dt,
            it.justificativa || '—',
            it.motivo_sefaz || 'Inutilização Homologada'
          ]
        }),
        ['', '', 'TOTAL GERAL:', totalNotasInutilizadas, '', '', '', ''],
        ...RODAPE_PARATECH_XLSX_ROWS
      ]
      const ws = XLSX.utils.aoa_to_sheet(rows)
      XLSX.utils.book_append_sheet(wb, ws, sheetName)
      const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
      resultados.push({
        nomeArquivo: `${baseName}.xlsx`,
        buffer: new Uint8Array(xlsxBuf),
        tipo: 'xlsx',
        modalidade: 'Relatorios'
      })
    }

    // PDF
    if (formatos.includes('pdf')) {
      const cards: CardResumoPdf[] = [
        {
          rotulo: 'FAIXAS HOMOLOGADAS',
          valor: `${lista.length} faixa(s)`,
          cor: 'verde'
        },
        {
          rotulo: 'NÚMEROS INUTILIZADOS',
          valor: `${totalNotasInutilizadas} número(s)`,
          cor: 'verde'
        },
        {
          rotulo: 'SITUAÇÃO FISCAL',
          valor: 'Homologado SEFAZ',
          cor: 'azul'
        }
      ]

      const colunas = ['Modelo', 'Série', 'Faixa Inutilizada', 'Qtd', 'Protocolo SEFAZ', 'Data/Hora', 'Justificativa']
      const linhas = lista.map(it => {
        const modNome = (it.modelo === '55' || it.modelo.includes('55')) ? 'NF-e (55)' : 'NFC-e (65)'
        const faixa = it.numero_inicial === it.numero_final ? `Nº ${it.numero_inicial}` : `Nº ${it.numero_inicial} até ${it.numero_final}`
        const qtd = (it.numero_final - it.numero_inicial + 1) || 1
        const dt = (it.data_hora || it.created_at) ? formatDateTime(it.data_hora || it.created_at) : '—'
        return [
          modNome,
          `Série ${it.serie || '1'}`,
          faixa,
          `${qtd}`,
          it.protocolo || '—',
          dt,
          (it.justificativa || '—').slice(0, 35)
        ]
      })

      const pdfBuffer = gerarDocumentoPdfFiscal({
        titulo,
        empresa,
        competencia,
        totalItens: lista.length,
        valorTotal: totalNotasInutilizadas,
        cardsResumo: cards,
        colunas,
        linhas,
        colunasAlinhadasDireita: [3],
        orientacao: 'landscape',
        footerColIdx: 3,
        footerRotulo: 'TOTAL FINAL:',
        footerTotalTexto: `${totalNotasInutilizadas} nota(s)`
      })

      resultados.push({
        nomeArquivo: `${baseName}.pdf`,
        buffer: pdfBuffer,
        tipo: 'pdf',
        modalidade: 'Relatorios'
      })
    }
  }

  // 1. GERAÇÃO SEPARADA
  if (modoAgrupamento === 'separado' || modoAgrupamento === 'ambos') {
    if (incluirNfe && listaNfe.length > 0) {
      gerarArquivosInut(
        listaNfe,
        'Relatório de Numerações Inutilizadas na SEFAZ (NF-e - Mod 55)',
        `Relatorio_Notas_Inutilizadas_NFe_${competencia.replace('-', '_')}`,
        'Inutilizadas_NFe'
      )
    }
    if (incluirNfce && listaNfce.length > 0) {
      gerarArquivosInut(
        listaNfce,
        'Relatório de Numerações Inutilizadas na SEFAZ (NFC-e - Mod 65)',
        `Relatorio_Notas_Inutilizadas_NFCe_${competencia.replace('-', '_')}`,
        'Inutilizadas_NFCe'
      )
    }
  }

  // 2. GERAÇÃO CONSOLIDADA / UNIFICADA
  if (modoAgrupamento === 'consolidado' || modoAgrupamento === 'ambos') {
    const unificadas = [...listaNfe, ...listaNfce]
    if (unificadas.length > 0) {
      gerarArquivosInut(
        unificadas,
        'Relatório de Numerações Inutilizadas na SEFAZ Consolidado (NF-e e NFC-e)',
        `Relatorio_Notas_Inutilizadas_Consolidado_${competencia.replace('-', '_')}`,
        'Inutilizadas_Consolidado'
      )
    }
  }

  return resultados
}

// GERAÇÃO DE RELATÓRIO 6: Relatório de Monofásicos
// Permite escolher:
// - Apenas Monofásicos OU Todos os produtos
// - Detalhado: Número, Data/Hora, Produto, NCM, PIS/COFINS, Quantidade, Valor Total + Somatório Total
// - Agrupado: Quantidade Total, Produto, NCM, PIS/COFINS, Valor Total + Somatório Total
export function gerarRelatorioMonofasicos(
  itensBrutos: ItemProdutoFechamento[],
  empresa: DadosEmpresaFechamento,
  competencia: string,
  formatos: Array<'pdf' | 'xlsx' | 'csv' | 'json'>,
  ordenacao: 'data' | 'numero' | 'contato',
  escopo: 'apenas_monofasicos' | 'todos_produtos',
  tipoVisualizacao: 'detalhado' | 'agrupado'
): ArquivoGerado[] {
  // Filtra pelo escopo
  const itensFiltrados = escopo === 'apenas_monofasicos'
    ? itensBrutos.filter(it => it.is_monofasico)
    : itensBrutos

  // Se não houver itens para o escopo selecionado, não gera relatório para evitar páginas em branco
  if (!itensFiltrados || itensFiltrados.length === 0) {
    return []
  }

  const titulo = escopo === 'apenas_monofasicos'
    ? (tipoVisualizacao === 'detalhado' ? 'Relatório Detalhado de Produtos Monofásicos (PIS/COFINS)' : 'Relatório Agrupado de Produtos Monofásicos (PIS/COFINS)')
    : (tipoVisualizacao === 'detalhado' ? 'Relatório Detalhado de Produtos (Todos os Itens)' : 'Relatório Agrupado de Produtos por NCM')

  const baseName = `Relatorio_Monofasicos_${tipoVisualizacao}_${competencia.replace('-', '_')}`
  const resultados: ArquivoGerado[] = []

  if (tipoVisualizacao === 'detalhado') {
    const lista = ordenarItens(itensFiltrados, ordenacao)
    const totalQtd = lista.reduce((acc, it) => acc + (it.quantidade || 0), 0)
    const totalGeral = lista.reduce((acc, it) => acc + (it.valor_total || 0), 0)
    const totalMonofasicos = lista.filter(it => it.is_monofasico).reduce((acc, it) => acc + (it.valor_total || 0), 0)

    // CSV
    if (formatos.includes('csv')) {
      let csv = '\uFEFF'
      csv += `RELATÓRIO FISCAL;${titulo}\r\n`
      csv += `EMPRESA;${empresa.razao_social};CNPJ;${empresa.cnpj};COMPETENCIA;${competencia}\r\n`
      csv += `ESCOPO;${escopo};TIPO;${tipoVisualizacao};TOTAL ITENS;${lista.length};TOTAL GERAL;${totalGeral.toFixed(2).replace('.', ',')};TOTAL MONOFÁSICOS;${totalMonofasicos.toFixed(2).replace('.', ',')}\r\n\r\n`
      csv += 'NUMERO;DATA/HORA;PRODUTO;NCM;PIS/COFINS CST;QUANTIDADE;TOTAL (R$);STATUS\r\n'
      lista.forEach(it => {
        csv += `${it.numero_nota || '—'};${formatDateTime(it.data_hora)};"${it.produto_nome.replace(/"/g, '""')}";${formatarNcm(it.ncm)};${it.cst_pis_cofins};${it.quantidade.toFixed(2).replace('.', ',')};${it.valor_total.toFixed(2).replace('.', ',')};${it.is_monofasico ? 'Monofásico' : 'Tributado'}\r\n`
      })
      csv += `;;;;TOTAL GERAL;${totalQtd.toFixed(2).replace('.', ',')};${totalGeral.toFixed(2).replace('.', ',')};\r\n${RODAPE_PARATECH_CSV}`
      resultados.push({
        nomeArquivo: `${baseName}.csv`,
        buffer: csv,
        tipo: 'csv',
        modalidade: 'Relatorios'
      })
    }

    // JSON
    if (formatos.includes('json')) {
      const jsonStr = JSON.stringify({
        titulo,
        empresa,
        competencia,
        tipo: 'detalhado',
        escopo,
        gerado_em: new Date().toISOString(),
        resumo_executivo: {
          total_itens: lista.length,
          soma_quantidades: totalQtd,
          valor_total_geral: totalGeral,
          valor_total_monofasicos: totalMonofasicos
        },
        itens: lista
      }, null, 2)
      resultados.push({
        nomeArquivo: `${baseName}.json`,
        buffer: jsonStr,
        tipo: 'json',
        modalidade: 'Relatorios'
      })
    }

    // EXCEL
    if (formatos.includes('xlsx')) {
      const wb = XLSX.utils.book_new()
      const rows = [
        ['RELATÓRIO FISCAL:', titulo],
        ['EMPRESA:', empresa.razao_social, 'CNPJ:', empresa.cnpj, 'COMPETÊNCIA:', competencia],
        [],
        ['RESUMO EXECUTIVO:'],
        ['TOTAL DE ITENS:', lista.length, 'SOMA QUANTIDADES:', totalQtd, 'VALOR TOTAL APURADO (R$):', totalGeral, 'TOTAL MONOFÁSICOS (R$):', totalMonofasicos],
        [],
        ['Número da Nota', 'Data / Hora', 'Produto', 'NCM', 'PIS/COFINS (CST)', 'Quantidade', 'Valor Total (R$)', 'Classificação'],
        ...lista.map(it => [
          it.numero_nota || '—',
          formatDateTime(it.data_hora),
          it.produto_nome,
          formatarNcm(it.ncm),
          it.cst_pis_cofins,
          it.quantidade,
          it.valor_total,
          it.is_monofasico ? 'Monofásico' : 'Tributado Integral'
        ]),
        ['', '', '', '', 'TOTAL GERAL:', totalQtd, totalGeral, ''],
        ...RODAPE_PARATECH_XLSX_ROWS
      ]
      const ws = XLSX.utils.aoa_to_sheet(rows)
      XLSX.utils.book_append_sheet(wb, ws, 'Monofasicos_Detalhado')
      const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
      resultados.push({
        nomeArquivo: `${baseName}.xlsx`,
        buffer: new Uint8Array(xlsxBuf),
        tipo: 'xlsx',
        modalidade: 'Relatorios'
      })
    }

    // PDF PROFISSIONAL COM RESUMO NO INÍCIO E TOTAL APENAS NO FINAL
    if (formatos.includes('pdf')) {
      const colunas = ['Nota', 'Data/Hora', 'Produto', 'NCM', 'PIS/COFINS', 'Qtd', 'Valor Total', 'Status']
      const linhas = lista.map(it => [
        it.numero_nota || '—',
        formatDateTime(it.data_hora),
        it.produto_nome.slice(0, 36),
        formatarNcm(it.ncm),
        it.cst_pis_cofins || '01',
        it.quantidade.toFixed(2),
        `R$ ${formatMoney(it.valor_total)}`,
        it.is_monofasico ? 'Monofásico' : 'Tributado'
      ])

      const pdfBuffer = gerarDocumentoPdfFiscal({
        titulo,
        empresa,
        competencia,
        totalItens: lista.length,
        valorTotal: totalGeral,
        valorMonofasicos: totalMonofasicos,
        colunas,
        linhas,
        colunasAlinhadasDireita: [5, 6],
        orientacao: 'landscape'
      })

      resultados.push({
        nomeArquivo: `${baseName}.pdf`,
        buffer: pdfBuffer,
        tipo: 'pdf',
        modalidade: 'Relatorios'
      })
    }

  } else {
    // TIPO AGRUPADO (Sintético por Nome e NCM)
    const agrupados = agruparProdutos(itensFiltrados)
    const totalQtd = agrupados.reduce((acc, it) => acc + (it.quantidade_total || 0), 0)
    const totalGeral = agrupados.reduce((acc, it) => acc + (it.valor_total || 0), 0)
    const totalMonofasicos = agrupados.filter(it => it.is_monofasico).reduce((acc, it) => acc + (it.valor_total || 0), 0)

    // CSV
    if (formatos.includes('csv')) {
      let csv = '\uFEFF'
      csv += `RELATÓRIO FISCAL;${titulo}\r\n`
      csv += `EMPRESA;${empresa.razao_social};CNPJ;${empresa.cnpj};COMPETENCIA;${competencia}\r\n`
      csv += `ESCOPO;${escopo};TIPO;${tipoVisualizacao};PRODUTOS AGRUPADOS;${agrupados.length};TOTAL GERAL;${totalGeral.toFixed(2).replace('.', ',')};TOTAL MONOFÁSICOS;${totalMonofasicos.toFixed(2).replace('.', ',')}\r\n\r\n`
      csv += 'QUANTIDADE;PRODUTO;NCM;PIS/COFINS CST;VALOR TOTAL (R$);STATUS\r\n'
      agrupados.forEach(it => {
        csv += `${it.quantidade_total.toFixed(2).replace('.', ',')};"${it.produto_nome.replace(/"/g, '""')}";${formatarNcm(it.ncm)};${it.cst_pis_cofins};${it.valor_total.toFixed(2).replace('.', ',')};${it.is_monofasico ? 'Monofásico' : 'Tributado'}\r\n`
      })
      csv += `${totalQtd.toFixed(2).replace('.', ',')};TOTAL GERAL;;;${totalGeral.toFixed(2).replace('.', ',')};\r\n${RODAPE_PARATECH_CSV}`
      resultados.push({
        nomeArquivo: `${baseName}.csv`,
        buffer: csv,
        tipo: 'csv',
        modalidade: 'Relatorios'
      })
    }

    // JSON
    if (formatos.includes('json')) {
      const jsonStr = JSON.stringify({
        titulo,
        empresa,
        competencia,
        tipo: 'agrupado',
        escopo,
        gerado_em: new Date().toISOString(),
        resumo_executivo: {
          quantidade_produtos_distintos: agrupados.length,
          soma_quantidades: totalQtd,
          valor_total_geral: totalGeral,
          valor_total_monofasicos: totalMonofasicos
        },
        itens_agrupados: agrupados
      }, null, 2)
      resultados.push({
        nomeArquivo: `${baseName}.json`,
        buffer: jsonStr,
        tipo: 'json',
        modalidade: 'Relatorios'
      })
    }

    // EXCEL
    if (formatos.includes('xlsx')) {
      const wb = XLSX.utils.book_new()
      const rows = [
        ['RELATÓRIO FISCAL:', titulo],
        ['EMPRESA:', empresa.razao_social, 'CNPJ:', empresa.cnpj, 'COMPETÊNCIA:', competencia],
        [],
        ['RESUMO EXECUTIVO:'],
        ['PRODUTOS DISTINTOS:', agrupados.length, 'SOMA QUANTIDADES:', totalQtd, 'VALOR TOTAL APURADO (R$):', totalGeral, 'TOTAL MONOFÁSICOS (R$):', totalMonofasicos],
        [],
        ['Quantidade Total', 'Produto', 'NCM', 'PIS/COFINS (CST)', 'Valor Total (R$)', 'Classificação'],
        ...agrupados.map(it => [
          it.quantidade_total,
          it.produto_nome,
          formatarNcm(it.ncm),
          it.cst_pis_cofins,
          it.valor_total,
          it.is_monofasico ? 'Monofásico' : 'Tributado Integral'
        ]),
        [totalQtd, 'TOTAL GERAL:', '', '', totalGeral, ''],
        ...RODAPE_PARATECH_XLSX_ROWS
      ]
      const ws = XLSX.utils.aoa_to_sheet(rows)
      XLSX.utils.book_append_sheet(wb, ws, 'Monofasicos_Agrupado')
      const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
      resultados.push({
        nomeArquivo: `${baseName}.xlsx`,
        buffer: new Uint8Array(xlsxBuf),
        tipo: 'xlsx',
        modalidade: 'Relatorios'
      })
    }

    // PDF PROFISSIONAL COM RESUMO NO INÍCIO E TOTAL APENAS NO FINAL
    if (formatos.includes('pdf')) {
      const colunas = ['Quantidade Total', 'Produto', 'NCM', 'PIS/COFINS', 'Valor Total', 'Status']
      const linhas = agrupados.map(it => [
        it.quantidade_total.toFixed(2),
        it.produto_nome.slice(0, 42),
        formatarNcm(it.ncm),
        it.cst_pis_cofins || '01',
        `R$ ${formatMoney(it.valor_total)}`,
        it.is_monofasico ? 'Monofásico' : 'Tributado'
      ])

      const pdfBuffer = gerarDocumentoPdfFiscal({
        titulo,
        empresa,
        competencia,
        totalItens: agrupados.length,
        valorTotal: totalGeral,
        valorMonofasicos: totalMonofasicos,
        colunas,
        linhas,
        colunasAlinhadasDireita: [0, 4],
        orientacao: 'landscape'
      })

      resultados.push({
        nomeArquivo: `${baseName}.pdf`,
        buffer: pdfBuffer,
        tipo: 'pdf',
        modalidade: 'Relatorios'
      })
    }
  }

  return resultados
}

// EMPACOTADOR ZIP FINAL:
// Regra de Ouro:
// Para cada modalidade só cria a pasta SE EXISTIREM XMLS PARA A MODALIDADE (evitando pastas vazias!)
// E grava os relatórios na pasta escolhida (Relatorios/ ou na pasta da modalidade).
export async function montarPacoteFechamentoZip(params: {
  empresa: DadosEmpresaFechamento
  competencia: string
  localRelatorios: 'pasta_relatorios' | 'pasta_modalidade'
  xmlsPorModalidade: {
    nfe_entradas: Array<{ nome: string; buffer: Uint8Array | string }>
    nfse_entradas: Array<{ nome: string; buffer: Uint8Array | string }>
    nfe_saidas: Array<{ nome: string; buffer: Uint8Array | string }>
    nfse_saidas: Array<{ nome: string; buffer: Uint8Array | string }>
    nfce_saidas: Array<{ nome: string; buffer: Uint8Array | string }>
  }
  relatoriosGerados: ArquivoGerado[]
  onProgresso?: (etapa: string, pct: number) => void
}): Promise<Blob> {
  const { empresa, competencia, localRelatorios, xmlsPorModalidade, relatoriosGerados, onProgresso } = params
  const zip = new JSZip()

  onProgresso?.('Organizando pastas e documentos fiscais...', 80)

  const nomePastaRaiz = gerarNomePastaFechamento({
    nomeFantasia: empresa?.nome_fantasia,
    razaoSocial: empresa?.razao_social,
    cnpj: empresa?.cnpj,
    competencia
  })
  const raiz = zip.folder(nomePastaRaiz) || zip

  // Pastas de modalidades - SÓ CRIA SE EXISTIREM XMLs
  let folderNfeEntrada: JSZip | null = null
  let folderNfseEntrada: JSZip | null = null
  let folderNfeSaida: JSZip | null = null
  let folderNfseSaida: JSZip | null = null
  let folderNfceSaida: JSZip | null = null

  if (xmlsPorModalidade.nfe_entradas.length > 0) {
    folderNfeEntrada = raiz.folder('NFE_Entradas')
    xmlsPorModalidade.nfe_entradas.forEach(x => {
      folderNfeEntrada?.file(x.nome, x.buffer)
    })
  }

  if (xmlsPorModalidade.nfse_entradas.length > 0) {
    folderNfseEntrada = raiz.folder('NFSE_Entradas')
    xmlsPorModalidade.nfse_entradas.forEach(x => {
      folderNfseEntrada?.file(x.nome, x.buffer)
    })
  }

  if (xmlsPorModalidade.nfe_saidas.length > 0) {
    folderNfeSaida = raiz.folder('NFE_Saidas')
    xmlsPorModalidade.nfe_saidas.forEach(x => {
      folderNfeSaida?.file(x.nome, x.buffer)
    })
  }

  if (xmlsPorModalidade.nfse_saidas.length > 0) {
    folderNfseSaida = raiz.folder('NFSE_Saidas')
    xmlsPorModalidade.nfse_saidas.forEach(x => {
      folderNfseSaida?.file(x.nome, x.buffer)
    })
  }

  if (xmlsPorModalidade.nfce_saidas.length > 0) {
    folderNfceSaida = raiz.folder('NFCE_Saidas')
    xmlsPorModalidade.nfce_saidas.forEach(x => {
      folderNfceSaida?.file(x.nome, x.buffer)
    })
  }

  // Grava os Relatórios
  if (localRelatorios === 'pasta_relatorios') {
    // Salva tudo na pasta Relatorios/
    if (relatoriosGerados.length > 0) {
      const folderRelatorios = raiz.folder('Relatorios')
      relatoriosGerados.forEach(r => {
        folderRelatorios?.file(r.nomeArquivo, r.buffer)
      })
    }
  } else {
    // Salva cada relatório dentro da pasta da respectiva modalidade
    // Se a pasta da modalidade não existir (ex: não teve XML), cria a pasta de relatórios como fallback
    let folderFallback: JSZip | null = null

    relatoriosGerados.forEach(r => {
      let targetFolder: JSZip | null = null
      if (r.modalidade === 'NFE_Entradas') {
        targetFolder = folderNfeEntrada || (folderFallback ??= raiz.folder('Relatorios'))
      } else if (r.modalidade === 'NFSE_Entradas') {
        targetFolder = folderNfseEntrada || (folderFallback ??= raiz.folder('Relatorios'))
      } else if (r.modalidade === 'NFE_Saidas') {
        targetFolder = folderNfeSaida || (folderFallback ??= raiz.folder('Relatorios'))
      } else if (r.modalidade === 'NFSE_Saidas') {
        targetFolder = folderNfseSaida || (folderFallback ??= raiz.folder('Relatorios'))
      } else if (r.modalidade === 'NFCE_Saidas') {
        targetFolder = folderNfceSaida || (folderFallback ??= raiz.folder('Relatorios'))
      } else {
        // Monofásicos ou outros relatórios
        targetFolder = folderNfceSaida || folderNfeSaida || (folderFallback ??= raiz.folder('Relatorios'))
      }
      targetFolder?.file(r.nomeArquivo, r.buffer)
    })
  }

  onProgresso?.('Comprimindo pacote ZIP (DEFLATE)...', 92)

  const zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  }, (metadata) => {
    onProgresso?.(`Compactando arquivos (${metadata.percent.toFixed(0)}%)...`, 92 + (metadata.percent * 0.08))
  })

  return zipBlob
}
