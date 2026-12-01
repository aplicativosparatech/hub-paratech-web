import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import {
  createInfinitePayLink,
  isChavePixValidaBacen,
  normalizarHandleInfinitePay,
  obterCredenciaisInfinitePay,
} from '@/utils/infinitepay'
import { obterAdminWhatsAppNumber } from '@/utils/paymentConfirmation'
import { sendWhatsAppMessage } from '@/utils/whatsapp'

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

    // Prepara telefone teste antecipadamente para pré-preencher a etapa Contato do Checkout InfinitePay
    let whatsappTestePrep = String(body.whatsapp_teste || '').replace(/\D/g, '')
    if (registrarFaturaTeste && !whatsappTestePrep) {
      const adminWpp = await obterAdminWhatsAppNumber(supabase)
      whatsappTestePrep = String(adminWpp || '').replace(/\D/g, '')
    }
    if ((whatsappTestePrep.length === 10 || whatsappTestePrep.length === 11) && !whatsappTestePrep.startsWith('55')) {
      whatsappTestePrep = `55${whatsappTestePrep}`
    }

    const res = await createInfinitePayLink({
      amount: valor,
      description: registrarFaturaTeste
        ? 'Teste Real Checkout InfinitePay (Webhook Automatico)'
        : 'Teste Conexao Checkout InfinitePay - Hub Paratech',
      customerName: registrarFaturaTeste ? 'Cliente Teste Paratech' : undefined,
      customerEmail: registrarFaturaTeste ? 'financeiro@paratechsolucoes.com.br' : undefined,
      customerPhone: whatsappTestePrep || undefined,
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
    let whatsappCobrancaEnviado = false
    let whatsappDestinoUsado: string | null = null
    let whatsappErro: string | null = null

    if (registrarFaturaTeste) {
      const whatsappTeste = whatsappTestePrep
      whatsappDestinoUsado = whatsappTeste || null

      const hojeSp = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
      const [anoH, mesH, diaH] = hojeSp.split('-')
      const vencBr = `${diaH}/${mesH}/${anoH}`
      const valorBr = valor.toFixed(2).replace('.', ',')
      const faturaUrlPublica = `https://hub.paratechsolucoes.com.br/fatura/${faturaId}`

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

      // Dispara a mensagem inicial de cobrança igual à enviada ao cliente real (Opção 1)
      if (body.enviar_whatsapp_cobranca && whatsappTeste) {
        try {
          const msgTesteCobranca = [
            `Olá, *Cliente Teste*! 👋`,
            ``,
            `Este é um *teste real do fluxo de cobrança* do Hub Paratech (Opção 1 • InfinitePay Checkout).`,
            ``,
            `📄 *Detalhes da Fatura Teste:*`,
            `• *Competência:* TESTE-CHECKOUT`,
            `• *Valor:* R$ ${valorBr}`,
            `• *Vencimento:* ${vencBr}`,
            ``,
            `💳 *Pagar Agora Online via InfinitePay (Pix / Cartão):*`,
            `${res.payment_url}`,
            ``,
            `🔗 *Visualizar Fatura Completa no Portal:*`,
            `${faturaUrlPublica}`,
            ``,
            `_Ao pagar pelo link da InfinitePay, o sistema confirma automaticamente em segundos e envia seu comprovante com nossa logo!_`,
            `*Paratech Soluções & Sistemas*`,
          ].join('\n')

          await sendWhatsAppMessage({
            to: whatsappTeste,
            message: msgTesteCobranca,
            remetente: 'Teste Fluxo InfinitePay',
            destinatarioTipo: 'cliente',
            destinatarioNome: 'Cliente Teste InfinitePay',
            motivo: 'Teste Fluxo Opção 1 (Envio de Fatura)',
            modelo: 'Teste Fatura InfinitePay',
            faturaId,
          })
          whatsappCobrancaEnviado = true
        } catch (errWpp: any) {
          whatsappErro = errWpp?.message || 'Falha ao enviar WhatsApp de cobrança teste'
        }
      }
    }

    return NextResponse.json({
      success: true,
      fatura_id: registrarFaturaTeste ? faturaId : null,
      fatura_url: registrarFaturaTeste ? `https://hub.paratechsolucoes.com.br/fatura/${faturaId}` : null,
      handle_usado: handleDetectado,
      payment_url: res.payment_url,
      slug: res.slug,
      whatsapp_teste: whatsappDestinoUsado,
      whatsapp_cobranca_enviado: whatsappCobrancaEnviado,
      whatsapp_erro: whatsappErro,
      aviso_chave_pix: avisoChavePix,
      message: registrarFaturaTeste
        ? `Fatura Teste R$ ${valor.toFixed(2).replace('.', ',')} criada${whatsappCobrancaEnviado ? ` e enviada no WhatsApp (${whatsappDestinoUsado})` : ''}!`
        : `Link de Checkout InfinitePay gerado com sucesso${handleDetectado ? ` para @${handleDetectado}` : ''}! (API api.checkout.infinitepay.io)`,
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Erro interno ao testar InfinitePay' },
      { status: 500 }
    )
  }
}
