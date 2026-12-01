import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { gerarPixOficialBacen } from '@/utils/pix'
import { isChavePixValidaBacen, obterCredenciaisInfinitePay } from '@/utils/infinitepay'
import { obterAdminWhatsAppNumber } from '@/utils/paymentConfirmation'

export async function GET(request: Request) {
  try {
    const url = new URL(request.url)
    const faturaId = url.searchParams.get('fatura_id')
    if (!faturaId) {
      return NextResponse.json({ success: false, error: 'fatura_id obrigatório' }, { status: 400 })
    }

    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from('faturas')
      .select('id, status, data_pagamento, valor, valor_original, valor_multa, valor_juros, data_vencimento, competencia, provedor_pagamento')
      .eq('id', faturaId)
      .maybeSingle()

    if (error || !data) {
      return NextResponse.json({ success: false, error: 'Fatura de teste não encontrada' }, { status: 404 })
    }

    return NextResponse.json({ success: true, fatura: data })
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Erro interno' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const creds = await obterCredenciaisInfinitePay()
    const supabase = createAdminClient()

    const chavePix = String(body.chave_pix ?? creds.chavePix ?? '').trim()
    const titularPix = String(body.titular_pix ?? creds.titularPix ?? 'PARATECH SISTEMAS').trim() || 'PARATECH SISTEMAS'
    const cidadePix = String(body.cidade_pix ?? creds.cidadePix ?? 'PARA DE MINAS').trim() || 'PARA DE MINAS'
    const valorTeste = 0.10

    if (!isChavePixValidaBacen(chavePix)) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Informe uma Chave Pix BACEN válida (CPF, CNPJ, E-mail, Telefone +55 ou Chave Aleatória EVP) para gerar o QR Code Pix de R$ 0,10.',
        },
        { status: 400 }
      )
    }

    // Telefone para receber a confirmação do "Cliente Teste" (fallback para o WhatsApp do Admin se não informado)
    let whatsappTeste = String(body.whatsapp_teste || '').replace(/\D/g, '')
    if (!whatsappTeste) {
      const adminWpp = await obterAdminWhatsAppNumber(supabase)
      whatsappTeste = String(adminWpp || '').replace(/\D/g, '')
    }
    if ((whatsappTeste.length === 10 || whatsappTeste.length === 11) && !whatsappTeste.startsWith('55')) {
      whatsappTeste = `55${whatsappTeste}`
    }

    const faturaId = crypto.randomUUID()
    const txid = `FAT${faturaId.replace(/-/g, '').substring(0, 15).toUpperCase()}`
    const hojeSp = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

    const qrCodePayload = gerarPixOficialBacen({
      chavePix,
      beneficiarioNome: titularPix,
      beneficiarioCidade: cidadePix,
      valor: valorTeste,
      txid,
    })

    const slugMarker = whatsappTeste ? `teste-wpp:${whatsappTeste}` : 'teste-pix'

    const { error: insError } = await supabase.from('faturas').insert({
      id: faturaId,
      cliente_id: null,
      competencia: 'TESTE-PIX',
      data_vencimento: hojeSp,
      valor: valorTeste,
      valor_original: valorTeste,
      valor_multa: 0,
      valor_juros: 0,
      status: 'pendente',
      qr_code_payload: qrCodePayload,
      infinitepay_txid: txid,
      infinitepay_slug: slugMarker,
      provedor_pagamento: 'infinitepay',
    })

    if (insError) {
      return NextResponse.json(
        { success: false, error: `Falha ao registrar fatura de teste: ${insError.message}` },
        { status: 500 }
      )
    }

    return NextResponse.json({
      success: true,
      fatura_id: faturaId,
      txid,
      valor: valorTeste,
      titular_usado: titularPix,
      cidade_usada: cidadePix,
      chave_pix_usada: chavePix,
      whatsapp_teste: whatsappTeste || null,
      qr_code_payload: qrCodePayload,
      fatura_url: `https://hub.paratechsolucoes.com.br/fatura/${faturaId}`,
      webhook_url: 'https://hub.paratechsolucoes.com.br/api/webhooks/infinitepay',
      message: 'QR Code Pix de R$ 0,10 gerado! Escaneie ou valide pelo webhook para ver a animação e as confirmações no WhatsApp.',
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Erro ao gerar QR Code de teste R$ 0,10' },
      { status: 500 }
    )
  }
}
