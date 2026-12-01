import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import {
  createInfinitePayLink,
  isChavePixValidaBacen,
  normalizarHandleInfinitePay,
  obterCredenciaisInfinitePay,
} from '@/utils/infinitepay'
import { obterAdminWhatsAppNumber } from '@/utils/paymentConfirmation'

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const creds = await obterCredenciaisInfinitePay()
    const supabase = createAdminClient()

    const handleInformado = String(body.handle ?? creds.handle ?? '').trim()
    const handleNormalizado = normalizarHandleInfinitePay(handleInformado)
    const apiKeyInformada = String(body.api_key ?? creds.apiKey ?? '').trim()
    const chavePixInformada = String(body.chave_pix ?? creds.chavePix ?? '').trim()
    const valor = Number(body.valor) >= 1 ? Number(body.valor) : 1.0
    const registrarFaturaTeste = Boolean(body.criar_fatura_teste)

    let avisoChavePix: string | null = null
    if (chavePixInformada && !isChavePixValidaBacen(chavePixInformada)) {
      avisoChavePix =
        'O valor informado em Chave Pix não é uma chave BACEN válida (use CPF, CNPJ, E-mail, Telefone +55 ou EVP). O QR Code Pix direto não será gerado até corrigir, mas o Link de Checkout InfinitePay funcionará normalmente com a API Key / InfiniteTag.'
    }

    if (!handleNormalizado && !apiKeyInformada) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Informe sua API Key (inchk_...) ou uma InfiniteTag / Handle válida (ex: $sua_loja) para gerar Links de Checkout na InfinitePay.',
          aviso_chave_pix: avisoChavePix,
        },
        { status: 400 }
      )
    }

    const faturaId = registrarFaturaTeste ? crypto.randomUUID() : `teste-${Date.now()}`

    const res = await createInfinitePayLink({
      amount: valor,
      description: registrarFaturaTeste
        ? 'Teste Real Checkout InfinitePay (Webhook Automatico)'
        : 'Teste Conexao Checkout InfinitePay - Hub Paratech',
      invoiceId: faturaId,
      handleOverride: handleNormalizado || undefined,
      apiKeyOverride: apiKeyInformada || undefined,
    })

    if (!res.success || !res.payment_url) {
      return NextResponse.json(
        {
          success: false,
          handle_usado: handleNormalizado || null,
          aviso_chave_pix: avisoChavePix,
          error: res.error || 'A InfinitePay não retornou uma URL de pagamento.',
          raw: res.raw,
        },
        { status: 400 }
      )
    }

    const matchHandle = res.payment_url.match(/checkout\.infinitepay\.io\/([^/]+)/i)
    const handleDetectado = handleNormalizado || matchHandle?.[1] || ''

    // Opcionalmente registra fatura TESTE-CHECKOUT no banco para receber o webhook REAL da InfinitePay
    if (registrarFaturaTeste) {
      let whatsappTeste = String(body.whatsapp_teste || '').replace(/\D/g, '')
      if (!whatsappTeste) {
        const adminWpp = await obterAdminWhatsAppNumber(supabase)
        whatsappTeste = String(adminWpp || '').replace(/\D/g, '')
      }
      if ((whatsappTeste.length === 10 || whatsappTeste.length === 11) && !whatsappTeste.startsWith('55')) {
        whatsappTeste = `55${whatsappTeste}`
      }
      const hojeSp = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
      const { error: insErr } = await supabase.from('faturas').insert({
        id: faturaId,
        cliente_id: null,
        competencia: 'TESTE-CHECKOUT',
        data_vencimento: hojeSp,
        valor,
        valor_original: valor,
        valor_multa: 0,
        valor_juros: 0,
        status: 'pendente',
        payment_url: res.payment_url,
        infinitepay_slug: whatsappTeste ? `teste-wpp:${whatsappTeste}` : (res.slug || null),
        provedor_pagamento: 'infinitepay',
      })

      if (insErr) {
        return NextResponse.json(
          { success: false, error: `Link gerado, mas falhou ao salvar teste no banco: ${insErr.message}` },
          { status: 500 }
        )
      }
    }

    return NextResponse.json({
      success: true,
      fatura_id: registrarFaturaTeste ? faturaId : null,
      fatura_url: registrarFaturaTeste ? `https://hub.paratechsolucoes.com.br/fatura/${faturaId}` : null,
      handle_usado: handleDetectado,
      payment_url: res.payment_url,
      slug: res.slug,
      aviso_chave_pix: avisoChavePix,
      message: registrarFaturaTeste
        ? `Link Checkout InfinitePay R$ ${valor.toFixed(2).replace('.', ',')} criado! Ao pagar por ele, a InfinitePay disparará o webhook automático de verdade.`
        : `Link de Checkout InfinitePay gerado com sucesso${handleDetectado ? ` para @${handleDetectado}` : ''}! (API api.checkout.infinitepay.io)`,
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Erro interno ao testar InfinitePay' },
      { status: 500 }
    )
  }
}
