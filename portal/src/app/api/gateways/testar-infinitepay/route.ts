import { NextResponse } from 'next/server'
import {
  createInfinitePayLink,
  isChavePixValidaBacen,
  normalizarHandleInfinitePay,
  obterCredenciaisInfinitePay,
} from '@/utils/infinitepay'

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const creds = await obterCredenciaisInfinitePay()

    const handleInformado = String(body.handle ?? creds.handle ?? '').trim()
    const handleNormalizado = normalizarHandleInfinitePay(handleInformado)
    const apiKeyInformada = String(body.api_key ?? creds.apiKey ?? '').trim()
    const chavePixInformada = String(body.chave_pix ?? creds.chavePix ?? '').trim()
    const valor = Number(body.valor) >= 1 ? Number(body.valor) : 1.0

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

    const res = await createInfinitePayLink({
      amount: valor,
      description: 'Teste Conexao Checkout InfinitePay - Hub Paratech',
      invoiceId: `teste-${Date.now()}`,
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

    return NextResponse.json({
      success: true,
      handle_usado: handleDetectado,
      payment_url: res.payment_url,
      slug: res.slug,
      aviso_chave_pix: avisoChavePix,
      message: `Link de Checkout InfinitePay gerado com sucesso${handleDetectado ? ` para @${handleDetectado}` : ''}! (API api.checkout.infinitepay.io)`,
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Erro interno ao testar InfinitePay' },
      { status: 500 }
    )
  }
}
