export interface ContatoFechamentoContabil {
  id: string
  nome: string
  whatsapp: string
  email: string
  dia_envio: number
}

export interface DestinatarioFechamentoResolvido {
  origem: 'contabilidade' | 'cliente' | 'agendamento_manual'
  nome: string
  whatsapp: string
  email: string
  dia_envio: number
  contabilidadeNome?: string
}

/**
 * Normaliza número de WhatsApp para somente dígitos com DDI 55 (quando 10 ou 11 dígitos).
 */
export function normalizarWhatsappFechamento(raw?: string | null): string {
  if (!raw) return ''
  let limpo = String(raw).replace(/\D/g, '').trim()
  if (!limpo || limpo.length < 10) return ''
  if ((limpo.length === 10 || limpo.length === 11) && !limpo.startsWith('55')) {
    limpo = `55${limpo}`
  }
  return limpo
}

/**
 * Formata telefone para exibição amigável (+55 (37) 99999-8888).
 */
export function formatarWhatsappFechamentoVisual(num?: string | null): string {
  const limpo = normalizarWhatsappFechamento(num)
  if (!limpo) return ''
  if (limpo.startsWith('55') && limpo.length >= 12) {
    const ddi = limpo.substring(0, 2)
    const ddd = limpo.substring(2, 4)
    const resto = limpo.substring(4)
    if (resto.length === 9) {
      return `+${ddi} (${ddd}) ${resto.substring(0, 5)}-${resto.substring(5)}`
    }
    return `+${ddi} (${ddd}) ${resto.substring(0, 4)}-${resto.substring(4)}`
  }
  return limpo
}

/**
 * Faz o parse seguro de um campo JSONB/array de contatos de fechamento.
 */
export function parseContatosFechamento(raw: any): ContatoFechamentoContabil[] {
  if (!raw) return []
  let lista = raw
  if (typeof raw === 'string') {
    try {
      lista = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(lista)) return []

  return lista
    .filter(item => item && typeof item === 'object')
    .map((item, idx) => ({
      id: String(item.id || `contato_${idx}_${Date.now()}`),
      nome: String(item.nome || '').trim(),
      whatsapp: normalizarWhatsappFechamento(item.whatsapp),
      email: String(item.email || '').trim().toLowerCase(),
      dia_envio: Math.min(Math.max(Number(item.dia_envio) || 5, 1), 31)
    }))
    .filter(c => Boolean(c.whatsapp || (c.email && c.email.includes('@'))))
}

/**
 * Extrai todos os contatos de fechamento cadastrados em uma Contabilidade.
 * Prioriza a nova lista estruturada `contatos_fechamento`.
 * Se vazia e houver configuração legada (`whatsapp_arquivos_fiscais`/`email_arquivos_fiscais`), inclui como fallback.
 */
export function resolverContatosContabilidade(contab: any): DestinatarioFechamentoResolvido[] {
  if (!contab) return []
  const contabNome = contab.nome_fantasia || contab.razao_social || 'Contabilidade'
  const estruturados = parseContatosFechamento(contab.contatos_fechamento)
  const permiteWpp = contab.admin_permite_envio_whatsapp !== false
  const permiteMail = contab.admin_permite_envio_email !== false

  if (estruturados.length > 0) {
    return estruturados
      .map(c => ({
        origem: 'contabilidade' as const,
        nome: c.nome || contab.nome_responsavel || contabNome,
        whatsapp: permiteWpp ? c.whatsapp : '',
        email: permiteMail ? c.email : '',
        dia_envio: c.dia_envio,
        contabilidadeNome: contabNome
      }))
      .filter(c => Boolean(c.whatsapp || (c.email && c.email.includes('@'))))
  }

  // Fallback padrão: sempre leva os contatos principais ou específicos de arquivos da contabilidade
  const wppLegado = permiteWpp ? normalizarWhatsappFechamento(contab.whatsapp_arquivos_fiscais || contab.whatsapp) : ''
  const mailLegado = permiteMail ? String(contab.email_arquivos_fiscais || contab.email_contato || '').trim().toLowerCase() : ''

  if (wppLegado || (mailLegado && mailLegado.includes('@'))) {
    return [
      {
        origem: 'contabilidade',
        nome: contab.nome_responsavel || contabNome,
        whatsapp: wppLegado,
        email: mailLegado,
        dia_envio: 5,
        contabilidadeNome: contabNome
      }
    ]
  }

  return []
}

/**
 * Resolve e deduplica todos os destinatários efetivos para envio do fechamento fiscal de um cliente.
 * Respeita as escolhas:
 * - Enviar para os contatos cadastrados na Contabilidade (`fechamento_usar_contabilidade`)
 * - Enviar para os contatos próprios / diferentes cadastrados no Cliente (`fechamento_usar_proprios`)
 * - Ambas simultaneamente!
 * - E também um eventual agendamento manual em `integracoes` (`fechamento_agendamento`)
 */
export function resolverDestinatariosFechamento(params: {
  cliente?: any
  contabilidade?: any
  agendamentoCred?: any
  agendamentoAtivo?: boolean
}): {
  destinatarios: DestinatarioFechamentoResolvido[]
  whatsappsUnicos: Array<{ nome: string; whatsapp: string; dia_envio: number; origem: string }>
  emailsUnicos: Array<{ nome: string; email: string; dia_envio: number; origem: string }>
} {
  const { cliente, contabilidade, agendamentoCred, agendamentoAtivo } = params
  const listaBruta: DestinatarioFechamentoResolvido[] = []

  const usarContabilidade = cliente?.fechamento_usar_contabilidade ?? true
  const usarProprios = cliente?.fechamento_usar_proprios ?? false

  // 1. Contatos da Contabilidade vinculada
  if (usarContabilidade && contabilidade) {
    const contatosContab = resolverContatosContabilidade(contabilidade)
    listaBruta.push(...contatosContab)
  }

  // 2. Contatos próprios / diferentes do Cliente
  if (usarProprios && cliente) {
    const proprios = parseContatosFechamento(cliente.contatos_fechamento)
    for (const c of proprios) {
      listaBruta.push({
        origem: 'cliente',
        nome: c.nome || cliente.nome_contato || cliente.nome_fantasia || cliente.razao_social || 'Responsável',
        whatsapp: c.whatsapp,
        email: c.email,
        dia_envio: c.dia_envio
      })
    }
  }

  // 3. Agendamento manual legado/painel (integracoes tipo fechamento_agendamento)
  if (agendamentoAtivo && agendamentoCred) {
    const wppManual = normalizarWhatsappFechamento(agendamentoCred.whatsapp)
    const mailManual = String(agendamentoCred.email || '').trim().toLowerCase()
    const diaManual = Math.min(Math.max(Number(agendamentoCred.dia_mes) || 5, 1), 31)
    if (wppManual || (mailManual && mailManual.includes('@'))) {
      listaBruta.push({
        origem: 'agendamento_manual',
        nome: agendamentoCred.nome_responsavel || cliente?.nome_contato || cliente?.nome_fantasia || cliente?.razao_social || 'Responsável',
        whatsapp: wppManual,
        email: mailManual,
        dia_envio: diaManual
      })
    }
  }

  // Deduplicação absoluta por canal (para nunca disparar 2x para o mesmo número ou mesmo e-mail)
  const wppVistos = new Set<string>()
  const emailVistos = new Set<string>()
  const whatsappsUnicos: Array<{ nome: string; whatsapp: string; dia_envio: number; origem: string }> = []
  const emailsUnicos: Array<{ nome: string; email: string; dia_envio: number; origem: string }> = []

  for (const item of listaBruta) {
    if (item.whatsapp && !wppVistos.has(item.whatsapp)) {
      wppVistos.add(item.whatsapp)
      whatsappsUnicos.push({
        nome: item.nome,
        whatsapp: item.whatsapp,
        dia_envio: item.dia_envio,
        origem: item.origem
      })
    }
    if (item.email && item.email.includes('@') && !emailVistos.has(item.email)) {
      emailVistos.add(item.email)
      emailsUnicos.push({
        nome: item.nome,
        email: item.email,
        dia_envio: item.dia_envio,
        origem: item.origem
      })
    }
  }

  return {
    destinatarios: listaBruta,
    whatsappsUnicos,
    emailsUnicos
  }
}

export const JANELA_ANTIDUPLICIDADE_FECHAMENTO_MS = 24 * 60 * 60 * 1000

/**
 * Gera variantes equivalentes de um telefone brasileiro (com/sem DDI 55 e com/sem 9º dígito)
 * para garantir comparação exata contra logs gravados anteriormente.
 */
export function gerarVariantesWhatsapp(raw?: string | null): string[] {
  const norm = normalizarWhatsappFechamento(raw)
  if (!norm) return []

  const set = new Set<string>([norm])
  if (norm.startsWith('55') && norm.length >= 12) {
    set.add(norm.slice(2))
    const ddd = norm.slice(2, 4)
    const rest = norm.slice(4)
    if (rest.length === 9 && rest.startsWith('9')) {
      set.add(`55${ddd}${rest.slice(1)}`)
      set.add(`${ddd}${rest.slice(1)}`)
    } else if (rest.length === 8 && ['6', '7', '8', '9'].includes(rest[0])) {
      set.add(`55${ddd}9${rest}`)
      set.add(`${ddd}9${rest}`)
    }
  }
  return Array.from(set)
}

/**
 * Consulta no banco (`whatsapp_logs`) quais números já receberam fechamento fiscal
 * com sucesso nas últimas 24 horas para evitar envio em duplicidade.
 * Retorna Map chaveado por variante do número (ou `${cliente_id}__${variante}` quando `porCliente=true`).
 */
export async function carregarFechamentosEnviados24h(params: {
  supabase: any
  clienteId?: string | null
  porCliente?: boolean
  agoraMs?: number
}): Promise<Map<string, string>> {
  const { supabase, clienteId, porCliente = false, agoraMs = Date.now() } = params
  const cutoff24hIso = new Date(agoraMs - JANELA_ANTIDUPLICIDADE_FECHAMENTO_MS).toISOString()

  let query = supabase
    .from('whatsapp_logs')
    .select('cliente_id, destinatario_numero, created_at')
    .eq('status', 'sucesso')
    .ilike('modelo', 'Fechamento Fiscal%')
    .gte('created_at', cutoff24hIso)
    .order('created_at', { ascending: false })

  if (clienteId) {
    query = query.eq('cliente_id', clienteId)
  }

  const { data } = await query
  const mapa = new Map<string, string>()

  for (const row of data || []) {
    const variantes = gerarVariantesWhatsapp(row.destinatario_numero)
    for (const v of variantes) {
      const chave = porCliente && row.cliente_id ? `${row.cliente_id}__${v}` : v
      if (!mapa.has(chave) && row.created_at) {
        mapa.set(chave, row.created_at)
      }
    }
  }

  return mapa
}

/**
 * Busca a data/hora do último envio nas últimas 24h caso o número (em qualquer variante) já tenha sido atendido.
 */
export function encontrarEnvio24hParaNumero(
  mapa: Map<string, string>,
  numero: string,
  clienteId?: string | null
): string | null {
  const variantes = gerarVariantesWhatsapp(numero)
  for (const v of variantes) {
    if (clienteId) {
      const comCliente = mapa.get(`${clienteId}__${v}`)
      if (comCliente) return comCliente
    }
    const direto = mapa.get(v)
    if (direto) return direto
  }
  return null
}
