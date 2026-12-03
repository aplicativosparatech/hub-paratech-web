import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { obterIntervaloMesBrasil } from '@/utils/dateBrasil'
import { limparDocumento } from '@/utils/cnpjAlfanumerico'

async function fetchAllPaginated(queryBuilderFn: (from: number, to: number) => any) {
  const todos: any[] = []
  let from = 0
  const pageSize = 1000
  while (true) {
    const { data, error } = await queryBuilderFn(from, from + pageSize - 1)
    if (error || !data || data.length === 0) break
    todos.push(...data)
    if (data.length < pageSize) break
    from += pageSize
  }
  return todos
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const clienteId = searchParams.get('cliente_id')
    const mesAno = searchParams.get('mes') // formato YYYY-MM

    if (!clienteId) {
      return NextResponse.json({
        totalNfeSaidas: 0,
        totalNfceSaidas: 0,
        totalSaidas: 0,
        totalEntradas: 0,
        totalCorrecao: 0,
        totalInutilizar: 0
      })
    }

    const supabase = createAdminClient()

    let startDate: string | null = null
    let endDate: string | null = null

    if (mesAno && /^\d{4}-\d{2}$/.test(mesAno)) {
      const intervalo = obterIntervaloMesBrasil(mesAno)
      startDate = intervalo.startDate
      endDate = intervalo.endDate
    }

    const { data: clienteData } = await supabase
      .from('clientes')
      .select('cnpj, is_associacao')
      .eq('id', clienteId)
      .maybeSingle()

    const cleanCurrentCnpj = limparDocumento(clienteData?.cnpj)
    const isAssociacao = Boolean(clienteData?.is_associacao)

    // Queries de contagem oficial (inclui cstat=100 autorizadas mesmo com flag legada)
    let qNfeSaidas = supabase
      .from('nfe_saidas')
      .select('id', { count: 'exact', head: true })
      .eq('cliente_id', clienteId)
      .or('is_autorizada.eq.true,cstat.eq.100')

    let qNfceSaidas = supabase
      .from('nfce_saidas')
      .select('id', { count: 'exact', head: true })
      .eq('cliente_id', clienteId)
      .or('is_autorizada.eq.true,cstat.eq.100')

    let qEntradas = supabase
      .from('nfe_entradas')
      .select('id', { count: 'exact', head: true })
      .eq('cliente_id', clienteId)

    if (startDate && endDate) {
      qNfeSaidas = qNfeSaidas.gte('data_emissao', startDate).lte('data_emissao', endDate)
      qNfceSaidas = qNfceSaidas.gte('data_emissao', startDate).lte('data_emissao', endDate)
      qEntradas = qEntradas.gte('data_emissao', startDate).lte('data_emissao', endDate)
    }

    // Correção: aplica EXATAMENTE o mesmo critério da TabelaCorrecao (paginado sem corte em 1.000)
    const filtroOrSaidas = 'is_autorizada.eq.false,is_autorizada.is.null,tem_assinatura.eq.false,tem_assinatura.is.null,cnpj_divergente.eq.true'

    const [resNfe, resNfce, resEntradas, candCorrNfe, candCorrNfce, candEntradas, resInuts] = await Promise.all([
      qNfeSaidas,
      qNfceSaidas,
      qEntradas,
      fetchAllPaginated((from, to) => {
        let q = supabase
          .from('nfe_saidas')
          .select('id, numero, serie, is_autorizada, tem_assinatura, cstat, protocolo, cnpj_divergente, cnpj_emitente, chave')
          .eq('cliente_id', clienteId)
          .or(filtroOrSaidas)
          .order('data_emissao', { ascending: false })
          .range(from, to)
        if (startDate && endDate) q = q.gte('data_emissao', startDate).lte('data_emissao', endDate)
        return q
      }),
      fetchAllPaginated((from, to) => {
        let q = supabase
          .from('nfce_saidas')
          .select('id, numero, serie, is_autorizada, tem_assinatura, cstat, protocolo, cnpj_divergente, cnpj_emitente, chave')
          .eq('cliente_id', clienteId)
          .or(filtroOrSaidas)
          .order('data_emissao', { ascending: false })
          .range(from, to)
        if (startDate && endDate) q = q.gte('data_emissao', startDate).lte('data_emissao', endDate)
        return q
      }),
      fetchAllPaginated((from, to) => {
        let q = supabase
          .from('nfe_entradas')
          .select('id, is_autorizada, cstat, protocolo, cnpj_divergente, cnpj_emitente, chave')
          .eq('cliente_id', clienteId)
          .order('data_emissao', { ascending: false })
          .range(from, to)
        if (startDate && endDate) q = q.gte('data_emissao', startDate).lte('data_emissao', endDate)
        return q
      }),
      supabase
        .from('inutilizacoes_saidas')
        .select('modelo, serie, numero_inicial, numero_final, status_sefaz')
        .eq('cliente_id', clienteId)
        .in('status_sefaz', ['102', '204', '563'])
    ])

    const inutsHomologadas = resInuts.data || []

    const notaJaInutilizada = (n: any, modCod: '55' | '65') => {
      if (['102', '204', '563'].includes(String(n.cstat || '').trim())) return true
      let numNota = parseInt(String(n.numero || '').replace(/\D/g, ''), 10)
      let serieNota = String(parseInt(String(n.serie || '1'), 10) || 1)
      if (n.chave && String(n.chave).length === 44) {
        if (!numNota || isNaN(numNota)) numNota = parseInt(String(n.chave).substring(25, 34), 10)
        serieNota = String(parseInt(String(n.chave).substring(22, 25), 10) || 1)
      }
      if (!numNota || isNaN(numNota)) return false
      return inutsHomologadas.some((inut: any) => {
        const modInut = String(inut.modelo || '').includes('55') ? '55' : '65'
        const serieInut = String(parseInt(String(inut.serie || '1'), 10) || 1)
        const ini = Number(inut.numero_inicial)
        const fin = Number(inut.numero_final ?? inut.numero_inicial)
        return modInut === modCod && serieInut === serieNota && numNota >= ini && numNota <= fin
      })
    }

    const ehPendenteSaida = (n: any, modCod: '55' | '65') => {
      const isAut = n.is_autorizada === true || n.cstat === '100' || (Boolean(n.protocolo) && Boolean(n.tem_assinatura))
      const cleanChaveCnpj = n.chave && n.chave.length === 44 ? n.chave.substring(6, 20) : ''
      const emit = limparDocumento(n.cnpj_emitente || cleanChaveCnpj)
      const isDivergente = Boolean(cleanCurrentCnpj) && Boolean(emit) && cleanCurrentCnpj !== emit
      if (!isAut && notaJaInutilizada(n, modCod)) return false
      return !isAut || !n.tem_assinatura || n.cnpj_divergente || isDivergente
    }

    const ehPendenteEntrada = (n: any) => {
      const isAut = n.is_autorizada === true || n.cstat === '100' || Boolean(n.protocolo)
      const cleanChaveCnpj = n.chave && n.chave.length === 44 ? n.chave.substring(6, 20) : ''
      const emit = limparDocumento(n.cnpj_emitente || cleanChaveCnpj)
      const emitentePropriaEmpresa = !isAssociacao && Boolean(cleanCurrentCnpj) && Boolean(emit) && cleanCurrentCnpj === emit
      return !isAut || n.cnpj_divergente || emitentePropriaEmpresa
    }

    const totalCorrNfe = candCorrNfe.filter(n => ehPendenteSaida(n, '55')).length
    const totalCorrNfce = candCorrNfce.filter(n => ehPendenteSaida(n, '65')).length
    const totalCorrEntradas = candEntradas.filter(ehPendenteEntrada).length

    const totalNfeSaidas = resNfe.count || 0
    const totalNfceSaidas = resNfce.count || 0
    const totalSaidas = totalNfeSaidas + totalNfceSaidas
    const totalEntradas = resEntradas.count || 0
    const totalCorrecao = totalCorrNfe + totalCorrNfce + totalCorrEntradas

    return NextResponse.json({
      totalNfeSaidas,
      totalNfceSaidas,
      totalSaidas,
      totalEntradas,
      totalCorrecao,
      totalInutilizar: 0 // preenchido dinamicamente se necessário
    })

  } catch (err: any) {
    console.error('Erro ao buscar contadores de notas:', err)
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
