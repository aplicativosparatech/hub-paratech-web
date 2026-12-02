const NOMES_MESES_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]

function sanitizarParteNomePasta(valor?: string | null, maxLen = 60): string {
  if (!valor) return ''
  return String(valor)
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/[\x00-\x1F\x7F]+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.\-]+|[\s.\-]+$/g, '')
    .slice(0, maxLen)
    .trim()
}

/**
 * Formata a competência 'YYYY-MM' em 'Mes Ano' (ex: 'Novembro 2026').
 */
export function formatarMesAnoNomePasta(competencia?: string | null): string {
  if (!competencia) return ''
  const match = String(competencia).trim().match(/^(\d{4})-(\d{1,2})/)
  if (!match) return sanitizarParteNomePasta(competencia, 20)
  const ano = match[1]
  const mesIdx = parseInt(match[2], 10) - 1
  const nomeMes = NOMES_MESES_PT[mesIdx] || match[2].padStart(2, '0')
  return `${nomeMes} ${ano}`
}

/**
 * Monta o nome padronizado da pasta e do arquivo ZIP do Fechamento Contábil:
 * "Fechamento Contabil - <Nome Fantasia> - <CNPJ> - <Razao Social> - <Mes Ano>"
 */
export function gerarNomePastaFechamento(params: {
  nomeFantasia?: string | null
  razaoSocial?: string | null
  cnpj?: string | null
  competencia?: string | null
}): string {
  const fantasia = sanitizarParteNomePasta(params.nomeFantasia, 55)
  const razao = sanitizarParteNomePasta(params.razaoSocial, 65)
  const cnpjLimpo = String(params.cnpj || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  const mesAno = formatarMesAnoNomePasta(params.competencia)

  const partes: string[] = ['Fechamento Contabil']
  if (fantasia) {
    partes.push(fantasia)
  }
  if (cnpjLimpo) {
    partes.push(cnpjLimpo)
  }
  if (razao) {
    partes.push(razao)
  } else if (!fantasia) {
    partes.push('Cliente')
  }
  if (mesAno) {
    partes.push(mesAno)
  }

  return partes.join(' - ')
}

export function gerarNomeZipFechamento(params: {
  nomeFantasia?: string | null
  razaoSocial?: string | null
  cnpj?: string | null
  competencia?: string | null
}): string {
  return `${gerarNomePastaFechamento(params)}.zip`
}
