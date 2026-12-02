import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { isNcmMonofasico } from '@/utils/ncmMonofasicos'
import { obterIntervaloMesBrasil } from '@/utils/dateBrasil'

function extrairTagNumero(bloco: string, tag: string): number {
  const m = bloco.match(new RegExp(`<${tag}>\\s*([0-9]+(?:\\.[0-9]+)?)\\s*</${tag}>`, 'i'))
  return m ? Number(m[1]) || 0 : 0
}

function extrairTagTexto(bloco: string, tag: string): string {
  const m = bloco.match(new RegExp(`<${tag}>\\s*([^<]+?)\\s*</${tag}>`, 'i'))
  return m ? m[1].trim() : ''
}

const CFOPS_DEVOLUCAO_VENDA = new Set([
  '1201', '1202', '1203', '1204', '1410', '1411', '1660', '1661', '1662',
  '2201', '2202', '2203', '2204', '2410', '2411', '2660', '2661', '2662'
])

function analisarXmlEntradaTributacao(xml: string) {
  const icmsTotMatch = xml.match(/<ICMSTot>[\s\S]*?<\/ICMSTot>/i)
  const icmsTotBloco = icmsTotMatch ? icmsTotMatch[0] : ''

  const creditoIcms = extrairTagNumero(icmsTotBloco, 'vICMS')
  const valorIcmsSt = extrairTagNumero(icmsTotBloco, 'vST')
  const creditoIpi = extrairTagNumero(icmsTotBloco, 'vIPI')
  const creditoPis = extrairTagNumero(icmsTotBloco, 'vPIS')
  const creditoCofins = extrairTagNumero(icmsTotBloco, 'vCOFINS')

  let valorDevolucao = 0
  let valorMonofasico = 0
  let valorIcmsStItens = 0
  let valorInterestadual = 0
  let possuiCfopDevolucao = false

  const detMatches = [...xml.matchAll(/<det\b[^>]*>([\s\S]*?)<\/det>/gi)]
  for (const m of detMatches) {
    const det = m[1]
    const cfop = extrairTagTexto(det, 'CFOP')
    const ncm = extrairTagTexto(det, 'NCM')
    const vProd = extrairTagNumero(det, 'vProd')
    const vFrete = extrairTagNumero(det, 'vFrete')
    const vOutro = extrairTagNumero(det, 'vOutro')
    const vDesc = extrairTagNumero(det, 'vDesc')
    const vStItem = extrairTagNumero(det, 'vICMSST')
    const valorLiquidoItem = Math.max(0, vProd + vFrete + vOutro + vStItem - vDesc)

    if (cfop && CFOPS_DEVOLUCAO_VENDA.has(cfop)) {
      possuiCfopDevolucao = true
      valorDevolucao += valorLiquidoItem
      continue
    }

    if (cfop.startsWith('2')) {
      valorInterestadual += valorLiquidoItem
    }

    // PIS / COFINS Monofásico (CST 04 ou 06 ou NCM monofásico)
    const pisBloco = det.match(/<PIS>[\s\S]*?<\/PIS>/i)?.[0] || ''
    const cofinsBloco = det.match(/<COFINS>[\s\S]*?<\/COFINS>/i)?.[0] || ''
    const cstPis = extrairTagTexto(pisBloco, 'CST')
    const cstCofins = extrairTagTexto(cofinsBloco, 'CST')
    const ehMonofasico = ['04', '06'].includes(cstPis) || ['04', '06'].includes(cstCofins) || isNcmMonofasico(ncm)
    if (ehMonofasico) {
      valorMonofasico += valorLiquidoItem
    }

    // ICMS-ST retido/cobrado na entrada (CST 10/30/60/70 ou CSOSN 201/202/203/500 ou vICMSST > 0)
    const icmsBloco = det.match(/<ICMS>[\s\S]*?<\/ICMS>/i)?.[0] || ''
    const cstIcms = extrairTagTexto(icmsBloco, 'CST')
    const csosnIcms = extrairTagTexto(icmsBloco, 'CSOSN')
    if (
      ['10', '30', '60', '70'].includes(cstIcms) ||
      ['201', '202', '203', '500'].includes(csosnIcms) ||
      vStItem > 0
    ) {
      valorIcmsStItens += valorLiquidoItem
    }
  }

  return {
    creditoIcms,
    valorIcmsSt,
    creditoIpi,
    creditoPis,
    creditoCofins,
    valorDevolucao,
    valorMonofasico,
    valorIcmsStItens,
    valorInterestadual,
    possuiCfopDevolucao
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const clienteId = searchParams.get('cliente_id')
    const mesAno = searchParams.get('mes') // Ex: "2026-10"

    if (!clienteId) {
      return NextResponse.json({ error: 'cliente_id é obrigatório' }, { status: 400 })
    }

    const supabase = createAdminClient()

    // 1. Monta o filtro de data no fuso de Minas Gerais / Brasília (-03:00)
    let startDate: string | null = null
    let endDate: string | null = null

    if (mesAno) {
      const intervalo = obterIntervaloMesBrasil(mesAno)
      startDate = intervalo.startDate
      endDate = intervalo.endDate
    }

    // 2. Busca NF-e de Saídas (Modelo 55)
    let queryNfe = supabase.from('nfe_saidas').select('*').eq('cliente_id', clienteId)
    if (startDate && endDate) {
      queryNfe = queryNfe.gte('data_emissao', startDate).lte('data_emissao', endDate)
    }

    // 3. Busca NFC-e de Saídas (Modelo 65)
    let queryNfce = supabase.from('nfce_saidas').select('*').eq('cliente_id', clienteId)
    if (startDate && endDate) {
      queryNfce = queryNfce.gte('data_emissao', startDate).lte('data_emissao', endDate)
    }

    async function fetchAllItems(queryBase: any) {
      const all: any[] = []
      let from = 0
      const pageSize = 1000
      let hasMore = true
      while (hasMore) {
        const { data, error } = await queryBase.range(from, from + pageSize - 1)
        if (error || !data || data.length === 0) break
        all.push(...data)
        from += pageSize
        if (data.length < pageSize) hasMore = false
      }
      return all
    }

    // 3.5 Busca NF-e de Entradas (Compras e Devoluções) + DF-e destinadas
    let queryNfeEntradas = supabase.from('nfe_entradas').select('id, numero, serie, chave, data_emissao, valor, valor_monofasico, cnpj_emitente, emitente_nome, cnpj_divergente, storage_path').eq('cliente_id', clienteId)
    if (startDate && endDate) {
      queryNfeEntradas = queryNfeEntradas.gte('data_emissao', startDate).lte('data_emissao', endDate)
    }

    let queryDfe = supabase.from('dfe_notas_destinadas').select('id, numero, serie, chave, data_emissao, valor, emitente_cnpj, emitente_nome, storage_path, xml_completo, situacao_nfe, competencia').eq('cliente_id', clienteId)
    if (mesAno && startDate && endDate) {
      queryDfe = queryDfe.or(`competencia.eq.${mesAno},and(data_emissao.gte.${startDate},data_emissao.lte.${endDate})`)
    }

    const [nfeSaidas, nfceSaidas, nfeEntradasRaw, dfeNotasRaw] = await Promise.all([
      fetchAllItems(queryNfe),
      fetchAllItems(queryNfce),
      fetchAllItems(queryNfeEntradas),
      fetchAllItems(queryDfe)
    ])

    // 4. Totais e Consolidação de Faturamento (exclui notas divergentes de outras empresas)
    const nfeValidas = (nfeSaidas || []).filter(n => !n.cnpj_divergente && n.tem_assinatura && (n.cstat === '100' || n.is_autorizada || !n.cstat))
    const nfceValidas = (nfceSaidas || []).filter(n => !n.cnpj_divergente && n.tem_assinatura && (n.cstat === '100' || n.is_autorizada || !n.cstat))

    const somaNfe = nfeValidas.reduce((acc, n) => acc + (Number(n.valor) || 0), 0)
    const somaNfce = nfceValidas.reduce((acc, n) => acc + (Number(n.valor) || 0), 0)
    const somaGeral = somaNfe + somaNfce

    const monofasicosNfe = nfeValidas.reduce((acc, n) => acc + (Number(n.valor_monofasico) || 0), 0)
    const monofasicosNfce = nfceValidas.reduce((acc, n) => acc + (Number(n.valor_monofasico) || 0), 0)
    const somaMonofasicos = monofasicosNfe + monofasicosNfce

    // Consolidação de Formas de Pagamento (PIX, Dinheiro, Cartões, etc.)
    const formasMap: Record<string, { total: number; qtd: number }> = {}
    const todasValidas = [...nfeValidas, ...nfceValidas]

    for (const nota of todasValidas) {
      const vNota = Number(nota.valor || 0)
      if (Array.isArray(nota.formas_pagamento) && nota.formas_pagamento.length > 0) {
        for (const fp of nota.formas_pagamento) {
          const nome = fp.nome || 'Outros'
          const v = Number(fp.valor || 0)
          if (!formasMap[nome]) formasMap[nome] = { total: 0, qtd: 0 }
          formasMap[nome].total += v
          formasMap[nome].qtd += 1
        }
      } else {
        const nome = 'Outros'
        if (!formasMap[nome]) formasMap[nome] = { total: 0, qtd: 0 }
        formasMap[nome].total += vNota
        formasMap[nome].qtd += 1
      }
    }

    const formasPagamentoConsolidadas = Object.entries(formasMap)
      .map(([nome, dados]) => ({
        nome,
        total: Math.round(dados.total * 100) / 100,
        quantidade: dados.qtd,
        percentual: somaGeral > 0 ? Math.round((dados.total / somaGeral) * 1000) / 10 : 0
      }))
      .sort((a, b) => b.total - a.total)

    // 4.5. Busca Inutilizações Homologadas da Empresa
    const { data: inutilizacoesBanco } = await supabase
      .from('inutilizacoes_saidas')
      .select('*')
      .eq('cliente_id', clienteId)
      .in('status_sefaz', ['102', '204', '563'])
      .order('numero_inicial', { ascending: true })

    const inutsRegistradas = inutilizacoesBanco || []

    // 5. Relatório de Quebra de Sequência de Numeração
    function detectarQuebras(notas: any[], modelo: string) {
      const quebras: any[] = []
      const modCod = modelo.includes('65') ? '65' : '55'
      // Agrupa por série
      const seriesMap = new Map<string, number[]>()

      for (const nota of notas) {
        const serie = nota.serie || '1'
        const num = parseInt(nota.numero, 10)
        if (!isNaN(num)) {
          if (!seriesMap.has(serie)) seriesMap.set(serie, [])
          seriesMap.get(serie)!.push(num)
        }
      }

      seriesMap.forEach((numeros, serie) => {
        numeros.sort((a, b) => a - b)
        for (let i = 0; i < numeros.length - 1; i++) {
          const atual = numeros[i]
          const proximo = numeros[i + 1]
          if (proximo > atual + 1) {
            const de = atual + 1
            const ate = proximo - 1

            // Verifica se o intervalo faltante foi coberto por alguma inutilização homologada
            const inutMatch = inutsRegistradas.find(inut => 
              inut.modelo === modCod &&
              String(inut.serie || '1') === String(serie) &&
              inut.numero_inicial <= de &&
              inut.numero_final >= ate
            )

            const isInutilizado = Boolean(inutMatch)

            quebras.push({
              modelo,
              serie,
              esperado_de: de,
              esperado_ate: ate,
              quantidade_faltante: ate - de + 1,
              anterior_emitido: atual,
              posterior_emitido: proximo,
              is_inutilizado: isInutilizado,
              protocolo_inutilizacao: inutMatch?.protocolo || null,
              status: isInutilizado ? 'Inutilizada na SEFAZ' : 'Pendente / Inutilizar'
            })
          }
        }
      })

      return quebras
    }

    const quebrasNfe = detectarQuebras(nfeValidas, 'NF-e (55)')
    const quebrasNfce = detectarQuebras(nfceValidas, 'NFC-e (65)')
    const quebrasSequencia = [...quebrasNfe, ...quebrasNfce]

    // 6. Relatório de Notas Não Assinadas / Sem Protocolo SEFAZ
    const nfeNaoAssinadas = (nfeSaidas || []).filter(n => !n.tem_assinatura || (n.cstat && n.cstat !== '100' && !n.is_autorizada))
    const nfceNaoAssinadas = (nfceSaidas || []).filter(n => !n.tem_assinatura || (n.cstat && n.cstat !== '100' && !n.is_autorizada))

    // 7. Relatório de Inutilizados
    // Inclui inutilizações cuja data de homologação corresponde ao mês selecionado
    // OU que cobrem quebras de numeração detectadas no período
    const inutsDoMes = inutsRegistradas.filter(inut => {
      if (!mesAno) return true
      const dataInutStr = inut.data_hora ? inut.data_hora.split('T')[0] : (inut.created_at ? inut.created_at.split('T')[0] : '')
      const pertenceAoMesData = dataInutStr.startsWith(mesAno)

      // Cobre quebra identificada nas notas deste mês
      const modCod = inut.modelo === '55' ? '55' : '65'
      const cobreQuebraDoMes = quebrasSequencia.some(q => 
        (q.modelo.includes('65') ? '65' : '55') === modCod &&
        String(q.serie) === String(inut.serie || '1') &&
        inut.numero_inicial <= q.esperado_de &&
        inut.numero_final >= q.esperado_ate
      )

      return pertenceAoMesData || cobreQuebraDoMes
    })

    const inutsFormatadas = inutsDoMes.map(i => ({
      id: i.id,
      modelo: i.modelo,
      serie: i.serie || '1',
      numero: i.numero_inicial === i.numero_final ? String(i.numero_inicial) : `${i.numero_inicial} até ${i.numero_final}`,
      numero_inicial: i.numero_inicial,
      numero_final: i.numero_final,
      protocolo: i.protocolo,
      chave: i.protocolo || i.id,
      data_hora: i.data_hora || i.created_at,
      data_emissao: i.data_hora || i.created_at,
      justificativa: i.justificativa,
      motivo_sefaz: i.motivo_sefaz || 'Inutilização Homologada'
    }))

    const nfeInutilizadas = inutsFormatadas.filter(i => i.modelo === '55')
    const nfceInutilizadas = inutsFormatadas.filter(i => i.modelo === '65')

    // 8. Consolidação e Auditoria Tributária das Notas de Entrada (Compras, Devoluções, Créditos e Cruzamento ST/Monofásico)
    const entradasMap = new Map<string, any>()
    for (const ent of nfeEntradasRaw || []) {
      if (ent.cnpj_divergente) continue
      const k = ent.chave || `ent_${ent.id}`
      entradasMap.set(k, {
        id: ent.id,
        numero: ent.numero || 'S/N',
        serie: ent.serie || '1',
        chave: ent.chave || '',
        data_emissao: ent.data_emissao,
        valor: Number(ent.valor) || 0,
        valor_monofasico: Number(ent.valor_monofasico) || 0,
        emitente_nome: ent.emitente_nome || 'Fornecedor',
        emitente_cnpj: ent.cnpj_emitente || '',
        storage_path: ent.storage_path || null,
        xml_completo: null as string | null,
      })
    }
    for (const dfe of dfeNotasRaw || []) {
      if (dfe.situacao_nfe && String(dfe.situacao_nfe).toLowerCase().includes('cancelad')) continue
      const k = dfe.chave || `dfe_${dfe.id}`
      if (!entradasMap.has(k)) {
        entradasMap.set(k, {
          id: dfe.id,
          numero: dfe.numero || 'S/N',
          serie: dfe.serie || '1',
          chave: dfe.chave || '',
          data_emissao: dfe.data_emissao,
          valor: Number(dfe.valor) || 0,
          valor_monofasico: 0,
          emitente_nome: dfe.emitente_nome || 'Fornecedor',
          emitente_cnpj: dfe.emitente_cnpj || '',
          storage_path: dfe.storage_path || null,
          xml_completo: dfe.xml_completo || null,
        })
      } else if (dfe.xml_completo && !entradasMap.get(k).xml_completo) {
        entradasMap.get(k).xml_completo = dfe.xml_completo
        if (!entradasMap.get(k).storage_path && dfe.storage_path) {
          entradasMap.get(k).storage_path = dfe.storage_path
        }
      }
    }

    const entradasValidas = Array.from(entradasMap.values())
    let totalCompras = 0
    let totalDevolucoesVenda = 0
    let totalComprasMonofasicas = 0
    let totalComprasIcmsSt = 0
    let totalComprasInterestaduais = 0
    let creditoIcms = 0
    let creditoIpi = 0
    let creditoPis = 0
    let creditoCofins = 0
    let totalIcmsStEntradas = 0
    let xmlsEntradasAuditados = 0

    // Limite seguro de 150 XMLs em lote para manter resposta rápida
    const entradasParaXml = entradasValidas.slice(0, 150)
    const xmlAnalises = new Map<string, ReturnType<typeof analisarXmlEntradaTributacao>>()
    const chunkEnt = 15
    for (let i = 0; i < entradasParaXml.length; i += chunkEnt) {
      const slice = entradasParaXml.slice(i, i + chunkEnt)
      await Promise.all(
        slice.map(async (ent) => {
          try {
            let xmlTxt: string | null = ent.xml_completo
            if (!xmlTxt && ent.storage_path) {
              const { data: blob } = await supabase.storage.from('xmls').download(ent.storage_path)
              if (blob) xmlTxt = await blob.text()
            }
            if (xmlTxt && xmlTxt.includes('<')) {
              xmlAnalises.set(ent.chave || ent.id, analisarXmlEntradaTributacao(xmlTxt))
              xmlsEntradasAuditados++
            }
          } catch {
            // Segue com os demais XMLs
          }
        })
      )
    }

    for (const ent of entradasValidas) {
      const valNota = Number(ent.valor || 0)
      const analise = xmlAnalises.get(ent.chave || ent.id)
      if (analise) {
        if (analise.possuiCfopDevolucao) {
          totalDevolucoesVenda += analise.valorDevolucao > 0 ? analise.valorDevolucao : valNota
        } else {
          totalCompras += valNota
        }
        totalComprasMonofasicas += analise.valorMonofasico > 0 ? analise.valorMonofasico : Number(ent.valor_monofasico || 0)
        totalComprasIcmsSt += analise.valorIcmsStItens
        totalComprasInterestaduais += analise.valorInterestadual
        creditoIcms += analise.creditoIcms
        creditoIpi += analise.creditoIpi
        creditoPis += analise.creditoPis
        creditoCofins += analise.creditoCofins
        totalIcmsStEntradas += analise.valorIcmsSt
        ent.is_devolucao = analise.possuiCfopDevolucao
        ent.valor_monofasico = analise.valorMonofasico > 0 ? analise.valorMonofasico : ent.valor_monofasico
      } else {
        totalCompras += valNota
        totalComprasMonofasicas += Number(ent.valor_monofasico || 0)
        ent.is_devolucao = false
      }
    }

    const totalTributavelLiquido = Math.max(0, somaGeral - totalDevolucoesVenda)

    return NextResponse.json({
      consolidado: {
        total_faturado: Math.round(somaGeral * 100) / 100,
        total_faturado_liquido: Math.round(totalTributavelLiquido * 100) / 100,
        total_devolucoes_venda: Math.round(totalDevolucoesVenda * 100) / 100,
        total_monofasico: Math.round(somaMonofasicos * 100) / 100,
        total_geral: Math.round(somaGeral * 100) / 100,
        nfe: {
          quantidade: nfeValidas.length,
          total: Math.round(somaNfe * 100) / 100,
          monofasico: Math.round(monofasicosNfe * 100) / 100
        },
        nfce: {
          quantidade: nfceValidas.length,
          total: Math.round(somaNfce * 100) / 100,
          monofasico: Math.round(monofasicosNfce * 100) / 100
        },
        geral: {
          quantidade_total: nfeValidas.length + nfceValidas.length,
          total_faturado: Math.round(somaGeral * 100) / 100,
          total_faturado_liquido: Math.round(totalTributavelLiquido * 100) / 100,
          total_devolucoes_venda: Math.round(totalDevolucoesVenda * 100) / 100,
          total_monofasico: Math.round(somaMonofasicos * 100) / 100,
          total_tributavel_restante: Math.round((totalTributavelLiquido - Math.min(totalTributavelLiquido, somaMonofasicos)) * 100) / 100
        },
        entradas: {
          quantidade: entradasValidas.length,
          xmls_auditados: xmlsEntradasAuditados,
          total_compras: Math.round(totalCompras * 100) / 100,
          devolucoes_venda: Math.round(totalDevolucoesVenda * 100) / 100,
          compras_monofasicas: Math.round(totalComprasMonofasicas * 100) / 100,
          compras_icms_st: Math.round(totalComprasIcmsSt * 100) / 100,
          compras_interestaduais: Math.round(totalComprasInterestaduais * 100) / 100,
          creditos_fiscais: {
            icms: Math.round(creditoIcms * 100) / 100,
            icms_st: Math.round(totalIcmsStEntradas * 100) / 100,
            ipi: Math.round(creditoIpi * 100) / 100,
            pis: Math.round(creditoPis * 100) / 100,
            cofins: Math.round(creditoCofins * 100) / 100,
            total_creditos_normais: Math.round((creditoIcms + creditoIpi + creditoPis + creditoCofins) * 100) / 100
          }
        }
      },
      formas_pagamento: formasPagamentoConsolidadas,
      quebras_sequencia: quebrasSequencia,
      nao_assinadas: {
        total: nfeNaoAssinadas.length + nfceNaoAssinadas.length,
        nfe: nfeNaoAssinadas,
        nfce: nfceNaoAssinadas
      },
      inutilizadas: {
        total: nfeInutilizadas.length + nfceInutilizadas.length,
        nfe: nfeInutilizadas,
        nfce: nfceInutilizadas
      },
      notas_detalhadas: {
        nfe: nfeValidas.map(n => ({
          id: n.id,
          numero: n.numero,
          serie: n.serie || '1',
          chave: n.chave,
          data_emissao: n.data_emissao,
          valor: Number(n.valor) || 0,
          valor_monofasico: Number(n.valor_monofasico) || 0,
          protocolo: n.protocolo,
          cstat: n.cstat || '100',
          is_autorizada: n.is_autorizada,
          formas_pagamento: n.formas_pagamento || []
        })),
        nfce: nfceValidas.map(n => ({
          id: n.id,
          numero: n.numero,
          serie: n.serie || '1',
          chave: n.chave,
          data_emissao: n.data_emissao,
          valor: Number(n.valor) || 0,
          valor_monofasico: Number(n.valor_monofasico) || 0,
          protocolo: n.protocolo,
          cstat: n.cstat || '100',
          is_autorizada: n.is_autorizada,
          formas_pagamento: n.formas_pagamento || []
        })),
        entradas: entradasValidas.map(ent => ({
          id: ent.id,
          numero: ent.numero,
          serie: ent.serie || '1',
          chave: ent.chave,
          data_emissao: ent.data_emissao,
          valor: Number(ent.valor) || 0,
          valor_monofasico: Number(ent.valor_monofasico) || 0,
          emitente_nome: ent.emitente_nome,
          emitente_cnpj: ent.emitente_cnpj,
          is_devolucao: Boolean(ent.is_devolucao)
        }))
      }
    })

  } catch (error: any) {
    console.error('Erro na auditoria fiscal:', error.message)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
