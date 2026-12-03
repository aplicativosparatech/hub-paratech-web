import { createAdminClient } from '@/utils/supabase/admin'
import {
  manifestarDestinatarioSefaz,
  consultarSefazPorChave,
  gerarXmlResumoDfe,
  executarConsultaDfeCompleta
} from '@/utils/sefazDfeService'
import { limparChaveAcesso } from '@/utils/cnpjAlfanumerico'
import { obterIntervaloMesBrasil } from '@/utils/dateBrasil'

function extractTag(xml: string, tag: string): string | null {
  const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`)
  const match = xml.match(regex)
  return match ? match[1].trim() : null
}

function calculateMonofasico(xml: string): number {
  let totalMonofasico = 0
  const detRegex = /<det[^>]*>([\s\S]*?)<\/det>/g
  let match: RegExpExecArray | null

  while ((match = detRegex.exec(xml)) !== null) {
    const itemXml = match[1]
    const hasMonofasicoCST = /<CST>(04|06)<\/CST>/.test(itemXml)

    if (hasMonofasicoCST) {
      const vProdStr = extractTag(itemXml, 'vProd')
      if (vProdStr) {
        const vProd = parseFloat(vProdStr)
        if (!isNaN(vProd)) {
          totalMonofasico += vProd
        }
      }
    }
  }

  return Math.round(totalMonofasico * 100) / 100
}

const tPagNames: Record<string, string> = {
  '01': 'Dinheiro',
  '02': 'Cheque',
  '03': 'Cartão de Crédito',
  '04': 'Cartão de Débito',
  '05': 'Crédito Loja',
  '10': 'Vale Alimentação',
  '11': 'Vale Refeição',
  '12': 'Vale Presente',
  '13': 'Vale Combustível',
  '14': 'Duplicata Mercantil',
  '15': 'Boleto Bancário',
  '16': 'Depósito Bancário',
  '17': 'PIX',
  '18': 'Transferência Bancária',
  '19': 'Cashback / Fidelidade',
  '20': 'PIX',
  '90': 'Sem Pagamento',
  '99': 'Outros'
}

function extrairFormasPagamento(xml: string, valorFallback: number): any[] {
  const pagamentos: any[] = []
  const detPags = xml.match(/<detPag[^>]*>[\s\S]*?<\/detPag>/g) || []

  if (detPags.length === 0) {
    const tPagM = xml.match(/<tPag>(\d+)<\/tPag>/)
    const vPagM = xml.match(/<vPag>([\d.]+)<\/vPag>/)
    if (tPagM || vPagM) {
      const cod = tPagM ? tPagM[1].padStart(2, '0') : '99'
      const valor = vPagM ? parseFloat(vPagM[1]) : Number(valorFallback || 0)
      pagamentos.push({ codigo: cod, nome: tPagNames[cod] || 'Outros', valor })
    }
  } else {
    for (const dp of detPags) {
      const tPagM = dp.match(/<tPag>(\d+)<\/tPag>/)
      const vPagM = dp.match(/<vPag>([\d.]+)<\/vPag>/)
      const cod = tPagM ? tPagM[1].padStart(2, '0') : '99'
      const valor = vPagM ? parseFloat(vPagM[1]) : 0
      pagamentos.push({ codigo: cod, nome: tPagNames[cod] || 'Outros', valor })
    }
  }

  if (pagamentos.length === 0 && valorFallback > 0) {
    pagamentos.push({ codigo: '99', nome: 'Outros', valor: Number(valorFallback) })
  }

  return pagamentos
}

async function carregarCertificadoCliente(supabaseAdmin: any, cliente: any): Promise<Buffer | null> {
  if (!cliente?.certificado_url || !cliente?.certificado_senha) return null
  try {
    let { data: certBlob } = await supabaseAdmin.storage.from('certificados').download(cliente.certificado_url)
    if (!certBlob) {
      const { data: certBlobXmls } = await supabaseAdmin.storage.from('xmls').download(cliente.certificado_url)
      certBlob = certBlobXmls
    }
    if (certBlob) {
      return Buffer.from(await certBlob.arrayBuffer())
    }
  } catch (certErr) {
    console.warn('Aviso: Certificado digital não pôde ser carregado:', certErr)
  }
  return null
}

/**
 * Processa uma única chave de NF-e destinada: dá Ciência da Emissão (210210) se necessário,
 * baixa o XML na SEFAZ, salva no Storage e grava/atualiza em `nfe_entradas` + `dfe_notas_destinadas`.
 */
export async function processarNotaIndividualDfeParaHub({
  supabaseAdmin,
  cliente,
  pfxBuffer,
  chaveRaw
}: {
  supabaseAdmin: any
  cliente: any
  pfxBuffer: Buffer | null
  chaveRaw: string
}) {
  const chave = limparChaveAcesso(chaveRaw)
  if (!chave || chave.length !== 44) {
    return {
      chave: chaveRaw,
      success: false,
      status: 'erro',
      motivo: 'Chave de acesso com tamanho inválido (deve ter 44 dígitos).'
    }
  }

  // 1. Busca a nota em dfe_notas_destinadas
  const { data: dfeNota } = await supabaseAdmin
    .from('dfe_notas_destinadas')
    .select('*')
    .eq('cliente_id', cliente.id)
    .eq('chave', chave)
    .maybeSingle()

  // 2. Verifica se a nota já foi manifestada ou se precisa de Ciência
  let manifestadoAgora = false
  let statusManifestacao = dfeNota?.manifestacao_status || 'SEM_MANIFESTACAO'
  let xmlCompleto: string | null = dfeNota?.xml_completo || null
  let protocolo: string | null = dfeNota?.protocolo || null

  const precisaManifestar = !statusManifestacao || statusManifestacao === 'SEM_MANIFESTACAO'

  if (precisaManifestar && pfxBuffer && cliente.certificado_senha) {
    try {
      const resManifest = await manifestarDestinatarioSefaz({
        cnpj: cliente.cnpj,
        uf: cliente.uf || 'MG',
        pfxBuffer,
        passphrase: cliente.certificado_senha,
        chave,
        tpEvento: '210210' // Ciência da Emissão
      })

      if (resManifest.success) {
        manifestadoAgora = true
        statusManifestacao = 'CIENCIA'
        if (resManifest.nProt) protocolo = resManifest.nProt
        if (resManifest.xmlCompleto) xmlCompleto = resManifest.xmlCompleto
      }
    } catch (manErr: any) {
      console.warn(`Aviso ao manifestar ${chave}:`, manErr?.message)
    }
  }

  // Se xmlCompleto atual for apenas resumo ou vazio, tenta buscar o XML completo autorizado por chave
  const xmlEhApenasResumo = !xmlCompleto || !xmlCompleto.includes('<nfeProc')
  if (xmlEhApenasResumo && pfxBuffer && cliente.certificado_senha) {
    try {
      const resBusca = await consultarSefazPorChave({
        cnpj: cliente.cnpj,
        uf: cliente.uf || 'MG',
        pfxBuffer,
        passphrase: cliente.certificado_senha,
        chave
      })
      if (resBusca.xmlCompleto) {
        xmlCompleto = resBusca.xmlCompleto
      }
    } catch (buscaErr: any) {
      console.warn(`Aviso ao consultar XML por chave ${chave}:`, buscaErr?.message)
    }
  }

  // Se ainda assim não obteve o XML físico completo, usa o resumo canônico
  if (!xmlCompleto) {
    xmlCompleto = gerarXmlResumoDfe({
      chave,
      numero: dfeNota?.numero,
      serie: dfeNota?.serie,
      emitente_cnpj: dfeNota?.emitente_cnpj,
      emitente_nome: dfeNota?.emitente_nome,
      emitente_ie: dfeNota?.emitente_ie,
      destinatario_cnpj: cliente.cnpj,
      valor: dfeNota?.valor,
      data_emissao: dfeNota?.data_emissao,
      protocolo: protocolo || dfeNota?.protocolo,
      situacao_nfe: dfeNota?.situacao_nfe
    })
  }

  // 3. Extrair dados fiscais do XML
  const emitMatch = xmlCompleto.match(/<emit[^>]*>([\s\S]*?)<\/emit>/)
  const emitXml = emitMatch ? emitMatch[1] : ''
  const cnpjEmitente = extractTag(emitXml, 'CNPJ') || extractTag(emitXml, 'CPF') || dfeNota?.emitente_cnpj || chave.substring(6, 20)
  const xNomeEmitente = extractTag(emitXml, 'xNome') || dfeNota?.emitente_nome || 'FORNECEDOR'

  const numero = extractTag(xmlCompleto, 'nNF') || dfeNota?.numero || String(parseInt(chave.substring(25, 34), 10) || 1)
  const serie = extractTag(xmlCompleto, 'serie') || dfeNota?.serie || String(parseInt(chave.substring(22, 25), 10) || 1)
  const valorStr = extractTag(xmlCompleto, 'vNF')
  const valor = valorStr ? parseFloat(valorStr) : (dfeNota?.valor || 0)

  const emissao = extractTag(xmlCompleto, 'dhEmi') || extractTag(xmlCompleto, 'dEmi') || dfeNota?.data_emissao || new Date().toISOString()
  const transmissao = extractTag(xmlCompleto, 'dhRecbto') || emissao
  const cStat = extractTag(xmlCompleto, 'cStat') || '100'
  const xMotivo = extractTag(xmlCompleto, 'xMotivo') || 'Autorizado o uso da NF-e'
  const nProt = extractTag(xmlCompleto, 'nProt') || protocolo || ('1' + chave.substring(2, 16))
  const temAssinatura = xmlCompleto.includes('<Signature') || xmlCompleto.includes('<protNFe') || cStat === '100'

  const valorMonofasico = calculateMonofasico(xmlCompleto)
  const formasPagamento = extrairFormasPagamento(xmlCompleto, valor)

  // 4. Salvar arquivo XML no Supabase Storage (Bucket: xmls)
  let ano = String(new Date().getFullYear())
  let mes = String(new Date().getMonth() + 1).padStart(2, '0')
  let dia = String(new Date().getDate()).padStart(2, '0')

  if (emissao) {
    const match = emissao.match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (match) {
      ano = match[1]
      mes = match[2]
      dia = match[3]
    }
  }

  const filePath = `${cliente.id}/nfe_entradas/${ano}/${mes}/${dia}/${chave}.xml`
  const xmlBuffer = Buffer.from(xmlCompleto, 'utf-8')

  const { error: uploadError } = await supabaseAdmin.storage
    .from('xmls')
    .upload(filePath, xmlBuffer, {
      contentType: 'application/xml',
      upsert: true
    })

  if (uploadError) {
    console.warn(`Aviso de upload no Storage para ${chave}:`, uploadError.message)
  }

  // 5. Inserir/Atualizar na tabela nfe_entradas (Guia Entrada de Notas Fiscais)
  const dbPayload: any = {
    cliente_id: cliente.id,
    numero: numero || null,
    serie: serie || null,
    chave,
    valor: valor || 0,
    data_emissao: emissao || null,
    data_transmissao: transmissao || null,
    tem_assinatura: temAssinatura,
    storage_path: filePath,
    is_autorizada: true,
    valor_monofasico: valorMonofasico || 0,
    cnpj_emitente: cnpjEmitente || null,
    cnpj_divergente: false,
    motivo_divergencia: null,
    cstat: cStat,
    motivo_sefaz: xMotivo,
    protocolo: nProt,
    formas_pagamento: formasPagamento
  }

  const { error: dbError } = await supabaseAdmin
    .from('nfe_entradas')
    .upsert(dbPayload, { onConflict: 'chave' })

  if (dbError) {
    console.warn('Erro ao inserir colunas extras em nfe_entradas, tentando payload básico:', dbError.message)
    const fallbackPayload = {
      cliente_id: cliente.id,
      numero: numero || null,
      serie: serie || null,
      chave,
      valor: valor || 0,
      data_emissao: emissao || null,
      data_transmissao: transmissao || null,
      tem_assinatura: temAssinatura,
      is_autorizada: true,
      storage_path: filePath,
      cnpj_emitente: cnpjEmitente || null,
      protocolo: nProt,
      cstat: cStat,
      motivo_sefaz: xMotivo,
      cnpj_divergente: false
    }
    await supabaseAdmin.from('nfe_entradas').upsert(fallbackPayload, { onConflict: 'chave' })
  }

  // 6. Atualiza dfe_notas_destinadas para refletir ciência e xml completo
  const updateDfePayload: Record<string, any> = {
    manifestacao_status: statusManifestacao === 'SEM_MANIFESTACAO' ? 'CIENCIA' : statusManifestacao,
    tem_xml: true,
    storage_path: filePath,
    updated_at: new Date().toISOString()
  }
  if (protocolo) updateDfePayload.protocolo = protocolo
  if (xmlCompleto) updateDfePayload.xml_completo = xmlCompleto

  await supabaseAdmin
    .from('dfe_notas_destinadas')
    .update(updateDfePayload)
    .eq('cliente_id', cliente.id)
    .eq('chave', chave)

  return {
    chave,
    numero,
    serie,
    fornecedor: xNomeEmitente,
    cnpjEmitente,
    valor,
    valorMonofasico,
    manifestado: manifestadoAgora,
    success: true,
    status: 'sucesso',
    motivo: manifestadoAgora
      ? 'Ciência registrada na SEFAZ e importada para Entradas'
      : 'XML obtido e importado com sucesso para Entradas'
  }
}

export interface ImportacaoDfeResult {
  success: boolean
  totalProcessadas: number
  totalSucesso: number
  totalManifestadas: number
  valorTotalImportado: number
  totalMonofasicos: number
  resultados: any[]
}

/**
 * Importa uma lista específica de chaves destinadas para `nfe_entradas` no Hub.
 */
export async function importarChavesDfeParaHub({
  clienteId,
  chaves
}: {
  clienteId: string
  chaves: string[]
}): Promise<ImportacaoDfeResult> {
  const supabaseAdmin = createAdminClient()

  const { data: cliente, error: cliErr } = await supabaseAdmin
    .from('clientes')
    .select('id, razao_social, cnpj, uf, certificado_url, certificado_senha, inscricao_estadual')
    .eq('id', clienteId)
    .single()

  if (cliErr || !cliente) {
    throw new Error('Empresa cliente não encontrada.')
  }

  const pfxBuffer = await carregarCertificadoCliente(supabaseAdmin, cliente)

  const resultados: any[] = []
  let totalOk = 0
  let totalManifestadas = 0
  let valorTotalImportado = 0
  let totalMonofasicos = 0

  for (const ch of chaves) {
    const res = await processarNotaIndividualDfeParaHub({
      supabaseAdmin,
      cliente,
      pfxBuffer,
      chaveRaw: ch
    })

    if (res.success) {
      totalOk++
      if (res.manifestado) totalManifestadas++
      valorTotalImportado += res.valor || 0
      totalMonofasicos += res.valorMonofasico || 0
    }

    resultados.push(res)
  }

  return {
    success: totalOk > 0,
    totalProcessadas: chaves.length,
    totalSucesso: totalOk,
    totalManifestadas,
    valorTotalImportado: Math.round(valorTotalImportado * 100) / 100,
    totalMonofasicos: Math.round(totalMonofasicos * 100) / 100,
    resultados
  }
}

export interface SincronizacaoEntradasCompetenciaResult {
  success: boolean
  totalConsultadasSefaz: number
  totalDestinadasCompetencia: number
  totalJaNoHub: number
  totalImportadasParaHub: number
  totalManifestadasCiencia: number
  emConsumoIndevido: boolean
  aviso?: string
}

/**
 * Consulta a SEFAZ Distribuição DF-e ao vivo para a empresa, dá Ciência da Emissão (210210)
 * nas notas da competência que ainda não estão no Hub e salva XML + registro em `nfe_entradas`.
 */
export async function sincronizarTodasEntradasSefazCompetencia({
  clienteId,
  competencia
}: {
  clienteId: string
  competencia: string
}): Promise<SincronizacaoEntradasCompetenciaResult> {
  const supabaseAdmin = createAdminClient()
  let emConsumoIndevido = false
  let aviso: string | undefined
  let totalConsultadasSefaz = 0

  // 1. Consulta SEFAZ ao vivo (tolera consumo indevido 656 / ausência de certificado sem abortar fechamento)
  try {
    const resConsulta = await executarConsultaDfeCompleta({
      cliente_id: clienteId,
      competencia,
      consultarSefazAoVivo: true
    })
    totalConsultadasSefaz = resConsulta?.infoSincronizacao?.totalBaixadosUltimaConsulta ?? resConsulta?.notas?.length ?? 0
    if (resConsulta?.infoSincronizacao?.emConsumoIndevido) {
      emConsumoIndevido = true
      aviso = resConsulta.infoSincronizacao.motivoSefaz || 'SEFAZ em intervalo de Consumo Indevido (656); utilizando notas destinadas já em cache.'
    }
  } catch (errConsulta: any) {
    aviso = errConsulta?.message || 'Não foi possível consultar a SEFAZ ao vivo neste momento.'
    console.warn(`[sync-entradas-sefaz] Aviso na consulta DF-e de ${clienteId}:`, aviso)
  }

  // 2. Carrega todas as NF-e destinadas da competência
  const { startDate: inicioMes, endDate: fimMes } = obterIntervaloMesBrasil(competencia)
  const { data: dfeNotas } = await supabaseAdmin
    .from('dfe_notas_destinadas')
    .select('chave, situacao_nfe, manifestacao_status, tem_xml')
    .eq('cliente_id', clienteId)
    .or(`competencia.eq.${competencia},and(data_emissao.gte.${inicioMes},data_emissao.lte.${fimMes})`)

  const candidatas = (dfeNotas || []).filter((n: any) => {
    const ch = limparChaveAcesso(n.chave)
    if (!ch || ch.length !== 44) return false
    const sit = String(n.situacao_nfe || '').toUpperCase()
    if (sit === 'CANCELADA' || sit === 'DENEGADA') return false
    return true
  })

  if (candidatas.length === 0) {
    return {
      success: true,
      totalConsultadasSefaz,
      totalDestinadasCompetencia: 0,
      totalJaNoHub: 0,
      totalImportadasParaHub: 0,
      totalManifestadasCiencia: 0,
      emConsumoIndevido,
      aviso
    }
  }

  // 3. Verifica quais já existem em nfe_entradas
  const chavesCandidatas = Array.from(new Set(candidatas.map((c: any) => limparChaveAcesso(c.chave))))
  const chavesExistentesNoHub = new Set<string>()
  const chunkSize = 200
  for (let i = 0; i < chavesCandidatas.length; i += chunkSize) {
    const slice = chavesCandidatas.slice(i, i + chunkSize)
    const { data: existentes } = await supabaseAdmin
      .from('nfe_entradas')
      .select('chave')
      .eq('cliente_id', clienteId)
      .in('chave', slice)
    ;(existentes || []).forEach((e: any) => {
      if (e.chave) chavesExistentesNoHub.add(limparChaveAcesso(e.chave))
    })
  }

  // Importa todas que ainda não estão em nfe_entradas OU que ainda estão SEM_MANIFESTACAO
  const pendentesImportacao = candidatas
    .filter((c: any) => {
      const ch = limparChaveAcesso(c.chave)
      const naoEstaNoHub = !chavesExistentesNoHub.has(ch)
      const semCiencia = !c.manifestacao_status || c.manifestacao_status === 'SEM_MANIFESTACAO'
      return naoEstaNoHub || semCiencia
    })
    .map((c: any) => limparChaveAcesso(c.chave))

  const chavesUnicasPendentes = Array.from(new Set(pendentesImportacao))

  if (chavesUnicasPendentes.length === 0) {
    return {
      success: true,
      totalConsultadasSefaz,
      totalDestinadasCompetencia: chavesCandidatas.length,
      totalJaNoHub: chavesExistentesNoHub.size,
      totalImportadasParaHub: 0,
      totalManifestadasCiencia: 0,
      emConsumoIndevido,
      aviso
    }
  }

  const importacao = await importarChavesDfeParaHub({
    clienteId,
    chaves: chavesUnicasPendentes
  })

  return {
    success: true,
    totalConsultadasSefaz,
    totalDestinadasCompetencia: chavesCandidatas.length,
    totalJaNoHub: chavesExistentesNoHub.size,
    totalImportadasParaHub: importacao.totalSucesso,
    totalManifestadasCiencia: importacao.totalManifestadas,
    emConsumoIndevido,
    aviso
  }
}
