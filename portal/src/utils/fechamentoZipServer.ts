import crypto from 'crypto'
import JSZip from 'jszip'
import { createAdminClient } from '@/utils/supabase/admin'
import { obterIntervaloMesBrasil } from '@/utils/dateBrasil'
import { gerarNomePastaFechamento } from '@/utils/fechamentoNome'

export interface ZipFechamentoServerResult {
  zipBuffer: Buffer
  filename: string
  totalXmls: number
  sizeMb: string
  detalhes: {
    nfeSaida: number
    nfceSaida: number
    nfeEntrada: number
    valorTotal: number
  }
}

async function fetchAllNotas(queryBase: any) {
  const all: any[] = []
  let from = 0
  const pageSize = 1000
  while (true) {
    const { data, error } = await queryBase.range(from, from + pageSize - 1)
    if (error || !data || data.length === 0) break
    all.push(...data)
    from += pageSize
    if (data.length < pageSize) break
  }
  return all
}

/**
 * Monta o pacote ZIP de fechamento no servidor a partir dos XMLs armazenados no Supabase Storage,
 * preservando pastas por modalidade sem pastas vazias e incluindo um resumo CSV consolidado.
 */
export async function gerarZipFechamentoServer(params: {
  clienteId: string
  competencia: string // YYYY-MM
  nomeEmpresa?: string
  nomeFantasia?: string | null
  razaoSocial?: string | null
  cnpjEmpresa?: string
}): Promise<ZipFechamentoServerResult | null> {
  const { clienteId, competencia, nomeEmpresa, nomeFantasia, razaoSocial, cnpjEmpresa } = params
  const supabase = createAdminClient()
  const { startDate, endDate } = obterIntervaloMesBrasil(competencia)

  const [nfeSaidas, nfceSaidas, nfeEntradas] = await Promise.all([
    fetchAllNotas(
      supabase
        .from('nfe_saidas')
        .select('chave, numero, valor, data_emissao, storage_path, cstat, is_autorizada')
        .eq('cliente_id', clienteId)
        .eq('is_autorizada', true)
        .gte('data_emissao', startDate)
        .lte('data_emissao', endDate)
    ),
    fetchAllNotas(
      supabase
        .from('nfce_saidas')
        .select('chave, numero, valor, data_emissao, storage_path, cstat, is_autorizada')
        .eq('cliente_id', clienteId)
        .eq('is_autorizada', true)
        .gte('data_emissao', startDate)
        .lte('data_emissao', endDate)
    ),
    fetchAllNotas(
      supabase
        .from('nfe_entradas')
        .select('chave, numero, valor, data_emissao, storage_path')
        .eq('cliente_id', clienteId)
        .gte('data_emissao', startDate)
        .lte('data_emissao', endDate)
    ),
  ])

  const totalXmls = nfeSaidas.length + nfceSaidas.length + nfeEntradas.length
  if (totalXmls === 0) {
    return null
  }

  const nomePastaRaiz = gerarNomePastaFechamento({
    nomeFantasia: nomeFantasia ?? null,
    razaoSocial: razaoSocial || nomeEmpresa,
    cnpj: cnpjEmpresa,
    competencia,
  })
  const zip = new JSZip()
  const raiz = zip.folder(nomePastaRaiz) || zip

  const baixarParaPasta = async (items: any[], folderName: string) => {
    if (!items || items.length === 0) return 0
    const folder = raiz.folder(folderName)
    if (!folder) return 0
    let baixados = 0
    const chunk = 15
    for (let i = 0; i < items.length; i += chunk) {
      const slice = items.slice(i, i + chunk)
      await Promise.all(
        slice.map(async (item) => {
          if (!item.storage_path) return
          try {
            const { data, error } = await supabase.storage.from('xmls').download(item.storage_path)
            if (!error && data) {
              const ab = await data.arrayBuffer()
              folder.file(`${item.chave || item.numero || item.id}.xml`, ab)
              baixados++
            }
          } catch {
            // Segue com os demais XMLs
          }
        })
      )
    }
    return baixados
  }

  await Promise.all([
    baixarParaPasta(nfeSaidas, 'NFE_Saidas'),
    baixarParaPasta(nfceSaidas, 'NFCE_Saidas'),
    baixarParaPasta(nfeEntradas, 'NFE_Entradas'),
  ])

  const sumVal = (arr: any[]) => arr.reduce((acc, n) => acc + Number(n.valor || 0), 0)
  const valNfeSai = sumVal(nfeSaidas)
  const valNfceSai = sumVal(nfceSaidas)
  const valNfeEnt = sumVal(nfeEntradas)
  const valorTotal = valNfeSai + valNfceSai + valNfeEnt

  const csvLines = [
    'Modalidade;Quantidade;Valor Total (BRL)',
    `NF-e Saidas (Mod 55);${nfeSaidas.length};${valNfeSai.toFixed(2).replace('.', ',')}`,
    `NFC-e Saidas (Mod 65);${nfceSaidas.length};${valNfceSai.toFixed(2).replace('.', ',')}`,
    `NF-e Entradas (Compras);${nfeEntradas.length};${valNfeEnt.toFixed(2).replace('.', ',')}`,
    `TOTAL GERAL;${totalXmls};${valorTotal.toFixed(2).replace('.', ',')}`,
  ]
  const csvHeader = [
    `Empresa;${(nomeEmpresa || 'Empresa').replace(/;/g, ' ')}`,
    `CNPJ;${cnpjEmpresa || ''}`,
    `Competencia;${competencia}`,
    '',
    ...csvLines,
  ].join('\n')

  raiz.folder('Relatorios')?.file(`Resumo_Contabil_${competencia}.csv`, '\uFEFF' + csvHeader)

  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  })

  const filename = `${nomePastaRaiz}.zip`
  const sizeMb = (zipBuffer.length / (1024 * 1024)).toFixed(2)

  return {
    zipBuffer,
    filename,
    totalXmls,
    sizeMb,
    detalhes: {
      nfeSaida: nfeSaidas.length,
      nfceSaida: nfceSaidas.length,
      nfeEntrada: nfeEntradas.length,
      valorTotal,
    },
  }
}

/**
 * Persiste o arquivo ZIP no bucket privado `xmls/fechamentos/...` e retorna um link curto oficial
 * (`https://hub.paratechsolucoes.com.br/z/<codigo>`) válido por 7 dias (com fallback para URL assinada).
 */
export async function salvarZipFechamentoStorage(params: {
  clienteId: string
  competencia: string
  zipBuffer: Buffer
  filename: string
}): Promise<string | null> {
  try {
    const supabase = createAdminClient()
    const safeKeyName = params.filename
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/_+/g, '_')
    const storagePath = `fechamentos/${params.clienteId}/${params.competencia}/${safeKeyName}`

    const { error: upErr } = await supabase.storage
      .from('xmls')
      .upload(storagePath, params.zipBuffer, {
        contentType: 'application/zip',
        upsert: true,
      })

    if (upErr) {
      console.warn('Falha ao salvar ZIP de fechamento no Storage:', upErr.message)
      return null
    }

    const codigoCurto = crypto.randomBytes(6).toString('base64url').slice(0, 8)
    const expiraEm = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
    const basePortalUrl = (
      process.env.NEXT_PUBLIC_PORTAL_URL ||
      'https://hub.paratechsolucoes.com.br'
    ).replace(/\/+$/, '')

    const { error: linkErr } = await supabase.from('integracoes').insert({
      tipo: 'zip_link_curto',
      provedor: codigoCurto,
      is_ativo: true,
      credenciais: {
        storage_path: storagePath,
        filename: params.filename,
        cliente_id: params.clienteId,
        competencia: params.competencia,
        expires_at: expiraEm,
      },
      updated_at: new Date().toISOString(),
    })

    if (!linkErr) {
      return `${basePortalUrl}/z/${codigoCurto}`
    }

    const { data: signedData } = await supabase.storage
      .from('xmls')
      .createSignedUrl(storagePath, 60 * 60 * 24 * 7, { download: params.filename })

    return signedData?.signedUrl || null
  } catch (err: any) {
    console.warn('Exceção ao gerar link do ZIP:', err?.message)
    return null
  }
}
