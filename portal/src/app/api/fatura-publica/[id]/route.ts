import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { obterOuGerarPixFatura } from '@/utils/pix'
import { calcularCompetenciaEMesAnterior } from '@/utils/billing'
import { verificarPagamentoInfinitePay } from '@/utils/infinitepay'
import { confirmarPagamentoFatura } from '@/utils/paymentConfirmation'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const url = new URL(request.url)
    const transactionNsu = url.searchParams.get('transaction_nsu')
    const slugParam = url.searchParams.get('slug') || url.searchParams.get('invoice_slug')
    const orderNsuParam = url.searchParams.get('order_nsu')

    if (!id) {
      return NextResponse.json({ error: 'ID da fatura não fornecido' }, { status: 400 })
    }

    const supabase = createAdminClient()

    const { data: fatura, error } = await supabase
      .from('faturas')
      .select(`
        id, competencia, data_vencimento, valor, valor_original, valor_multa, valor_juros,
        status, qr_code_payload, payment_url, infinitepay_slug, infinitepay_transaction_nsu, data_pagamento, created_at,
        clientes (
          razao_social, nome_fantasia, cnpj, nome_sistema_utilizado
        )
      `)
      .eq('id', id)
      .single()

    if (error || !fatura) {
      return NextResponse.json({ error: 'Fatura não encontrada' }, { status: 404 })
    }

    const cliente: any = Array.isArray(fatura.clientes) ? fatura.clientes[0] : fatura.clientes

    let statusAtual = fatura.status
    let pagoEmAtual = fatura.data_pagamento

    // Se o cliente retornou da tela de pagamento InfinitePay com transaction_nsu, verifica e confirma na hora
    if (statusAtual === 'pendente' && transactionNsu && (slugParam || fatura.infinitepay_slug)) {
      try {
        const check = await verificarPagamentoInfinitePay({
          orderNsu: orderNsuParam || fatura.id,
          transactionNsu,
          slug: slugParam || fatura.infinitepay_slug,
        })

        if (check.success && check.paid) {
          await supabase
            .from('faturas')
            .update({
              infinitepay_transaction_nsu: transactionNsu,
              ...(slugParam ? { infinitepay_slug: slugParam } : {}),
            })
            .eq('id', fatura.id)

          const valFat = Number(fatura.valor || 0)
          const amountPagoNorm =
            check.paid_amount && check.paid_amount > 0
              ? valFat > 0 && Math.abs(check.paid_amount / 100 - valFat) < Math.abs(check.paid_amount - valFat)
                ? check.paid_amount / 100
                : check.paid_amount
              : valFat

          await confirmarPagamentoFatura(fatura.id, {
            provedor: check.capture_method ? `infinitepay (${check.capture_method})` : 'infinitepay',
            amountPago: amountPagoNorm,
            txid: transactionNsu,
            notificarCliente: true,
            notificarAdmin: true,
          })

          statusAtual = 'pago'
          pagoEmAtual = new Date().toISOString()
        }
      } catch (errCheck) {
        console.error('Falha ao verificar retorno InfinitePay:', errCheck)
      }
    }

    // Se estiver pendente e sem Link Checkout (ou sem Pix quando outro gateway), gera automaticamente
    let qrCodePayload = fatura.qr_code_payload
    let paymentUrl = fatura.payment_url
    if (statusAtual === 'pendente' && !paymentUrl && !qrCodePayload) {
      try {
        const pixRes = await obterOuGerarPixFatura(id)
        if (pixRes.payment_url) paymentUrl = pixRes.payment_url
        if (pixRes.qr_code_payload) qrCodePayload = pixRes.qr_code_payload
      } catch (errPix) {
        console.error('Falha ao gerar Pix/Link para fatura pública:', errPix)
      }
    }

    // Opção 1: Quando houver link oficial InfinitePay (payment_url), não expõe QR Code estático sem webhook
    const qrPayloadFinal = paymentUrl ? null : qrCodePayload

    const { mesAnteriorNome } = calcularCompetenciaEMesAnterior(new Date(), fatura.competencia)

    return NextResponse.json({
      success: true,
      fatura: {
        id: fatura.id,
        competencia: fatura.competencia,
        mesAnteriorReferencia: mesAnteriorNome,
        data_vencimento: fatura.data_vencimento,
        valor: Number(fatura.valor),
        valor_original: fatura.valor_original ? Number(fatura.valor_original) : Number(fatura.valor),
        valor_multa: Number(fatura.valor_multa || 0),
        valor_juros: Number(fatura.valor_juros || 0),
        status: statusAtual,
        qr_code_payload: qrPayloadFinal,
        payment_url: paymentUrl,
        pago_em: pagoEmAtual,
        created_at: fatura.created_at
      },
      cliente: {
        razao_social: cliente?.razao_social || 'Cliente Paratech',
        nome_fantasia: cliente?.nome_fantasia || cliente?.razao_social || 'Cliente',
        cnpj: cliente?.cnpj || '',
        nome_sistema_utilizado: cliente?.nome_sistema_utilizado || 'MEI Simples'
      }
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Erro interno' }, { status: 500 })
  }
}
