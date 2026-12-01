import { createAdminClient } from '@/utils/supabase/admin'

export interface InfinitePayConfig {
  is_ativo: boolean
  handle: string // InfiniteTag sem o '$'
  apiKey: string
  chavePix: string
  titularPix: string
  cidadePix: string
}

export function isChavePixValidaBacen(val?: string | null): boolean {
  if (!val) return false
  const s = val.trim()
  if (!s) return false
  // 1. E-mail
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return true
  // 2. EVP (UUID v4 de 36 chars com hífens)
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true
  // 3. Telefone (+55...)
  if (/^\+55\d{10,11}$/.test(s)) return true
  // 4. CPF (11 dígitos) ou CNPJ (14 dígitos)
  const digits = s.replace(/\D/g, '')
  if (digits.length === 11 || digits.length === 14) return true
  return false
}

export function normalizarHandleInfinitePay(raw?: string | null): string {
  if (!raw) return ''
  let s = raw.trim()
  // Remove '$' inicial caso o usuário cole '$paratech'
  if (s.startsWith('$') || s.startsWith('@')) {
    s = s.substring(1).trim()
  }
  // Se for um UUID (36 chars), não é um Handle/InfiniteTag de checkout público (provavelmente é Wallet ID antigo ou EVP)
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) {
    return ''
  }
  return s
}

export async function obterCredenciaisInfinitePay(): Promise<InfinitePayConfig> {
  const supabase = createAdminClient()

  const [intRes, gwRes] = await Promise.all([
    supabase
      .from('integracoes')
      .select('*')
      .eq('tipo', 'gateway')
      .eq('provedor', 'infinitepay')
      .maybeSingle(),
    supabase
      .from('gateways')
      .select('*')
      .eq('provedor', 'infinitepay')
      .maybeSingle()
  ])

  const infInt = intRes.data
  const infGw = gwRes.data
  const creds = infInt?.credenciais || {}

  const is_ativo = Boolean(infInt?.is_ativo || infGw?.is_ativo)
  const apiKey = String(creds.api_key || infGw?.api_key || creds.secret_key || infGw?.client_secret || '').trim()

  const rawHandle = String(
    creds.handle ||
    creds.infinite_tag ||
    creds.wallet_id ||
    infGw?.wallet_id ||
    ''
  ).trim()

  const handle = normalizarHandleInfinitePay(rawHandle)

  // Chave Pix explícita ou detectada
  let chavePix = String(creds.chave_pix || '').trim()
  if (!chavePix) {
    const candidatos = [creds.wallet_id, creds.infinite_tag, infGw?.wallet_id]
    for (const cand of candidatos) {
      if (isChavePixValidaBacen(cand)) {
        chavePix = String(cand).trim()
        break
      }
    }
  }

  const titularPix = String(creds.titular_pix || creds.beneficiario_nome || '').trim()
  const cidadePix = String(creds.cidade_pix || creds.beneficiario_cidade || '').trim()

  return { is_ativo, handle, apiKey, chavePix, titularPix, cidadePix }
}

interface CreatePaymentLinkParams {
  amount: number // Ex: 150.00
  description?: string
  customerName?: string
  customerEmail?: string
  customerPhone?: string
  invoiceId: string
  baseUrl?: string
  handleOverride?: string
  apiKeyOverride?: string
}

export async function createInfinitePayLink({
  amount,
  description,
  customerName,
  customerEmail,
  customerPhone,
  invoiceId,
  baseUrl = 'https://hub.paratechsolucoes.com.br',
  handleOverride,
  apiKeyOverride
}: CreatePaymentLinkParams): Promise<{
  success: boolean
  payment_url?: string
  slug?: string
  error?: string
  raw?: any
}> {
  const cfg = await obterCredenciaisInfinitePay()
  const handle = normalizarHandleInfinitePay(handleOverride) || cfg.handle
  const apiKey = String(apiKeyOverride ?? cfg.apiKey ?? '').trim()

  if (!cfg.is_ativo && !handleOverride && !apiKeyOverride) {
    return { success: false, error: 'Gateway InfinitePay não está ativo no sistema.' }
  }

  if (!handle && !apiKey) {
    return {
      success: false,
      error: 'Informe sua API Key (inchk_...) ou InfiniteTag/Handle no card da InfinitePay em Integrações.'
    }
  }

  const priceCents = Math.max(100, Math.round(Number(amount) * 100))
  const cleanSiteUrl = baseUrl.replace(/\/+$/, '')

  const payload: Record<string, any> = {
    ...(handle ? { handle } : {}),
    items: [
      {
        quantity: 1,
        price: priceCents,
        description: (description || `Fatura Hub Paratech #${invoiceId.slice(0, 8)}`).substring(0, 120)
      }
    ],
    order_nsu: invoiceId,
    redirect_url: `${cleanSiteUrl}/fatura/${invoiceId}`,
    webhook_url: `${cleanSiteUrl}/api/webhooks/infinitepay`,
    ...(apiKey ? { options: { require_delivery_address: false } } : {})
  }

  // Adiciona dados do cliente se válidos (pré-preenche etapa Contato do Checkout)
  if (customerName || customerEmail || customerPhone) {
    const customer: Record<string, string> = {}
    if (customerName) customer.name = customerName.substring(0, 80)
    if (customerEmail && customerEmail.includes('@')) customer.email = customerEmail.trim().toLowerCase()
    if (customerPhone) {
      const primeiroNumero = customerPhone.split(/[,;\n/]+/)[0] || customerPhone
      const digits = primeiroNumero.replace(/\D/g, '')
      if (digits.length >= 10 && digits.length <= 13) {
        customer.phone_number = digits.startsWith('55') ? `+${digits}` : `+55${digits}`
      }
    }
    if (Object.keys(customer).length > 0) {
      payload.customer = customer
    }
  }

  // URL oficial atualizada do Checkout Integrado da InfinitePay (substitui api.infinitepay.io/invoices/public/checkout/*)
  const checkoutUrl = 'https://api.checkout.infinitepay.io/links'

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
    if (apiKey) {
      headers['X-Api-Key'] = apiKey
    }

    const response = await fetch(checkoutUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    })

    const textResp = await response.text()
    let data: any = null
    try {
      data = JSON.parse(textResp)
    } catch {
      data = { raw: textResp }
    }

    if (response.ok && (data?.url || data?.checkout_url || data?.link)) {
      const paymentUrl = data.url || data.checkout_url || data.link
      let slug = data.slug || ''
      if (!slug && typeof paymentUrl === 'string') {
        const matchSlug = paymentUrl.match(/\/([a-zA-Z0-9_-]+)(?:\?|$)/)
        if (matchSlug) slug = matchSlug[1]
      }

      return {
        success: true,
        payment_url: paymentUrl,
        slug,
        raw: data
      }
    }

    const errMsg = data?.message || data?.error || `HTTP ${response.status}: ${textResp.slice(0, 200)}`
    console.warn(`[InfinitePay Checkout] Falha em ${checkoutUrl}:`, errMsg)
    return { success: false, error: errMsg, raw: data }
  } catch (err: any) {
    const errMsg = err?.message || String(err)
    console.warn(`[InfinitePay Checkout] Exceção em ${checkoutUrl}:`, errMsg)
    return { success: false, error: errMsg }
  }
}

export async function verificarPagamentoInfinitePay(params: {
  handle?: string
  orderNsu: string
  transactionNsu: string
  slug: string
}): Promise<{
  success: boolean
  paid: boolean
  amount?: number
  paid_amount?: number
  capture_method?: string
  raw?: any
}> {
  const cfg = await obterCredenciaisInfinitePay()
  const handle = normalizarHandleInfinitePay(params.handle) || cfg.handle

  if ((!handle && !cfg.apiKey) || !params.orderNsu || !params.transactionNsu || !params.slug) {
    return { success: false, paid: false }
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
    if (cfg.apiKey) {
      headers['X-Api-Key'] = cfg.apiKey
    }

    const res = await fetch('https://api.checkout.infinitepay.io/payment_check', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...(handle ? { handle } : {}),
        order_nsu: params.orderNsu,
        transaction_nsu: params.transactionNsu,
        slug: params.slug
      })
    })

    if (!res.ok) {
      return { success: false, paid: false }
    }

    const data = await res.json()
    return {
      success: Boolean(data?.success ?? true),
      paid: Boolean(data?.paid),
      amount: data?.amount,
      paid_amount: data?.paid_amount,
      capture_method: data?.capture_method,
      raw: data
    }
  } catch (err) {
    console.error('[InfinitePay payment_check] Erro:', err)
    return { success: false, paid: false }
  }
}
