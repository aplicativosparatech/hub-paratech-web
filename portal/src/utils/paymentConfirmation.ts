import { createAdminClient } from '@/utils/supabase/admin'
import { sendWhatsAppMessage, extrairTelefonesWhatsapp } from '@/utils/whatsapp'
import { gerarProximaFaturaAposPagamento } from '@/utils/billingCharges'

/**
 * Obtém o número de WhatsApp do Administrador configurado no Hub.
 * Busca nas credenciais de WhatsApp no banco, na tabela geral ou nas variáveis de ambiente.
 */
export async function obterAdminWhatsAppNumber(supabaseClient?: any): Promise<string | null> {
  const supabase = supabaseClient || createAdminClient()

  // 1. Tenta buscar nas integracoes de WhatsApp
  try {
    const { data: integracoes } = await supabase
      .from('integracoes')
      .select('credenciais, is_ativo, provedor')
      .eq('tipo', 'whatsapp')

    if (integracoes && integracoes.length > 0) {
      // Prioriza a integração ativa
      const ativa = integracoes.find((i: any) => i.is_ativo) || integracoes[0]
      const num = ativa?.credenciais?.admin_whatsapp_number ||
                  ativa?.credenciais?.admin_phone ||
                  ativa?.credenciais?.admin_whatsapp
      if (num && String(num).replace(/\D/g, '').length >= 10) {
        return String(num).trim()
      }
    }
  } catch (err: any) {
    console.warn('Erro ao consultar WhatsApp do admin nas integrações:', err.message)
  }

  // 2. Tenta buscar na tabela de configurações gerais
  try {
    const { data: cfg } = await supabase
      .from('configuracoes_portal_geral')
      .select('*')
      .eq('id', 1)
      .maybeSingle()

    if (cfg?.admin_whatsapp_number || cfg?.admin_whatsapp) {
      const num = cfg.admin_whatsapp_number || cfg.admin_whatsapp
      if (num && String(num).replace(/\D/g, '').length >= 10) {
        return String(num).trim()
      }
    }
  } catch (_) {}

  // 3. Fallback: variável de ambiente
  if (process.env.ADMIN_WHATSAPP_NUMBER) {
    return process.env.ADMIN_WHATSAPP_NUMBER.trim()
  }

  return null
}

export interface ConfirmarPagamentoOptions {
  provedor?: string
  amountPago?: number
  txid?: string
  notificarCliente?: boolean
  notificarAdmin?: boolean
  testWhatsapp?: string
  testClienteNome?: string
  baseUrl?: string
}

function formatarDataBr(isoOuYmd?: string | null): string {
  if (!isoOuYmd) return '--/--/----'
  const limpo = String(isoOuYmd).split('T')[0]
  const partes = limpo.split('-')
  if (partes.length === 3) {
    return `${partes[2]}/${partes[1]}/${partes[0]}`
  }
  const d = new Date(isoOuYmd)
  return isNaN(d.getTime()) ? String(isoOuYmd) : d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
}

function formatarDataHoraBrasilia(date: Date): string {
  return date.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

/**
 * Confirma o pagamento de uma fatura de forma centralizada:
 * 1. Atualiza status para 'pago' e data_pagamento.
 * 2. Gera a próxima fatura para o mês seguinte ajustada para o próximo dia útil (exceto testes).
 * 3. Envia mensagem no WhatsApp do CLIENTE com logo anexada e detalhamento completo.
 * 4. Envia mensagem de texto (sem logo) no WhatsApp do ADMINISTRADOR notificando o recebimento.
 */
export async function confirmarPagamentoFatura(
  faturaId: string,
  options?: ConfirmarPagamentoOptions
) {
  const supabase = createAdminClient()

  // 1. Busca os dados completos da fatura e do cliente vinculado
  const { data: fatura, error: fatError } = await supabase
    .from('faturas')
    .select(`
      *,
      clientes (
        id, razao_social, nome_fantasia, cnpj, whatsapp, whatsapp_cobranca, valor_mensalidade, dia_vencimento
      )
    `)
    .eq('id', faturaId)
    .single()

  if (fatError || !fatura) {
    throw new Error(`Fatura ${faturaId} não encontrada.`)
  }

  const isTestePix = String(fatura.competencia || '').startsWith('TESTE') || !fatura.cliente_id
  const cliente: any = Array.isArray(fatura.clientes) ? fatura.clientes[0] : fatura.clientes
  const clienteNome = (
    options?.testClienteNome ||
    cliente?.nome_fantasia ||
    cliente?.razao_social ||
    (isTestePix ? 'Cliente Teste Pix (Validação)' : 'Cliente')
  ).trim()
  const empresaNome = (cliente?.razao_social || cliente?.nome_fantasia || clienteNome).trim()

  const valorOriginal = Number(fatura.valor_original ?? fatura.valor ?? 0)
  const valorMultaDb = Number(fatura.valor_multa || 0)
  const valorJurosDb = Number(fatura.valor_juros || 0)
  const valorFinal = Number(options?.amountPago ?? fatura.valor ?? valorOriginal)
  const diferencaEncargos = Math.max(0, Math.round((valorFinal - valorOriginal) * 100) / 100)
  const totalJurosMulta = Math.max(
    Math.round((valorMultaDb + valorJurosDb) * 100) / 100,
    diferencaEncargos
  )

  const fmtBrl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  const valorOriginalFormatado = fmtBrl(valorOriginal)
  const valorPagoFormatado = fmtBrl(valorFinal)
  const encargosFormatado = fmtBrl(totalJurosMulta)

  const vencimentoFormatado = formatarDataBr(fatura.data_vencimento)
  const agoraPagamento = new Date()
  const dataHoraPagamentoFormatada = formatarDataHoraBrasilia(agoraPagamento)

  const refMes =
    fatura.competencia ||
    (fatura.data_vencimento
      ? new Date(fatura.data_vencimento).toLocaleDateString('pt-BR', { month: '2-digit', year: 'numeric' })
      : 'Avulsa')
  const faturaCodigo = `FAT-${fatura.id.split('-')[0].toUpperCase()}`
  const provedor = options?.provedor || fatura.provedor_pagamento || 'pix'

  // Se já estiver quitada, não duplica ações
  if (fatura.status === 'pago' || fatura.status === 'paga') {
    return {
      success: true,
      jaPago: true,
      fatura,
      mensagem: 'Fatura já se encontrava com status de quitada.'
    }
  }

  // 2. Atualiza a fatura para "pago"
  const { error: updError } = await supabase
    .from('faturas')
    .update({
      status: 'pago',
      data_pagamento: agoraPagamento.toISOString(),
      provedor_pagamento: provedor,
      valor: valorFinal
    })
    .eq('id', fatura.id)

  if (updError) {
    throw new Error(`Erro ao atualizar status da fatura: ${updError.message}`)
  }

  // 3. Regra de Antecipação: Gera a próxima fatura no próximo dia útil (nunca para faturas de teste)
  let proximaFatura: any = null
  if (!isTestePix && fatura.cliente_id) {
    try {
      proximaFatura = await gerarProximaFaturaAposPagamento(fatura.id)
    } catch (errAnt: any) {
      console.error('Erro ao gerar próxima fatura após quitação:', errAnt.message)
    }
  }

  // Descobre logo oficial enviada pelo cliente para anexar na confirmação do CLIENTE
  let logoConfirmacaoUrl: string | undefined
  try {
    const fsMod = require('fs')
    const pathMod = require('path')
    const logoConfPath = pathMod.join(process.cwd(), 'public', 'logo-paratech-confirmacao.png')
    if (fsMod.existsSync(logoConfPath)) {
      logoConfirmacaoUrl = 'data:image/png;base64,' + fsMod.readFileSync(logoConfPath).toString('base64')
    } else {
      logoConfirmacaoUrl = `${(options?.baseUrl || 'https://hub.paratechsolucoes.com.br').replace(/\/+$/, '')}/logo-paratech-confirmacao.png`
    }
  } catch {
    logoConfirmacaoUrl = 'https://hub.paratechsolucoes.com.br/logo-paratech-confirmacao.png'
  }

  const bannerHeader = `🏢 *PARATECH SOLUÇÕES & SISTEMAS*\n\n`

  // Extrai possível telefone salvo em teste (ex: infinitepay_slug = 'teste-wpp:5537999999999')
  let testPhoneFromSlug = ''
  if (typeof fatura.infinitepay_slug === 'string' && fatura.infinitepay_slug.startsWith('teste-wpp:')) {
    testPhoneFromSlug = fatura.infinitepay_slug.replace('teste-wpp:', '').trim()
  }

  // 4. Notifica o CLIENTE via WhatsApp (COM a logo da Paratech anexada)
  const telefonesCliente = extrairTelefonesWhatsapp(
    options?.testWhatsapp || testPhoneFromSlug || cliente?.whatsapp_cobranca || cliente?.whatsapp
  )
  if (options?.notificarCliente !== false && telefonesCliente.length > 0) {
    try {
      const linhaEncargos =
        totalJurosMulta > 0
          ? `• *Juros / Multa calculados:* + ${encargosFormatado}\n`
          : `• *Juros / Multa:* Sem acréscimos\n`

      const msgCliente = `${bannerHeader}✅ *PAGAMENTO CONFIRMADO!*

Olá, *${clienteNome}*!
Confirmamos com sucesso o recebimento do seu pagamento via *${provedor.toUpperCase()}*.

📄 *Resumo da Quitação:*
• *Referência:* ${refMes} (${faturaCodigo})
• *Data do Vencimento:* ${vencimentoFormatado}
• *Valor Original:* ${valorOriginalFormatado}
${linhaEncargos}• *Valor Pago:* *${valorPagoFormatado}*
• *Data e Hora do Pagamento:* ${dataHoraPagamentoFormatada}

✨ *Seu sistema está 100% liberado e em dia.*
Muito obrigado pela pontualidade, confiança e parceria com a Paratech Soluções & Sistemas! 🤝🚀`

      for (const tel of telefonesCliente) {
        try {
          await sendWhatsAppMessage({
            to: tel,
            message: msgCliente,
            mediaUrl: logoConfirmacaoUrl,
            remetente: 'Sistema (Confirmação Pix)',
            destinatarioTipo: 'cliente',
            destinatarioNome: clienteNome,
            motivo: 'Confirmação de Pagamento & Agradecimento',
            modelo: '4. Ao Pagar (Cliente)',
            clienteId: cliente?.id,
            faturaId: fatura.id,
          })
        } catch (errDisparo: any) {
          console.error(`Erro ao enviar confirmação para ${tel}:`, errDisparo.message)
        }
      }
    } catch (e: any) {
      console.error('Erro ao notificar cliente via WhatsApp:', e.message)
    }
  }

  // 5. Notifica o ADMINISTRADOR via WhatsApp (SOMENTE TEXTO — sem anexar a logo)
  if (options?.notificarAdmin !== false) {
    try {
      const adminPhone = await obterAdminWhatsAppNumber(supabase)
      if (adminPhone) {
        const linhaEmpresa = empresaNome && empresaNome !== clienteNome ? ` (${empresaNome})` : ''
        const linhaJurosAdmin =
          totalJurosMulta > 0
            ? `• *Juros / Multa:* + ${encargosFormatado}\n`
            : ''
        const rodapeAdmin = isTestePix
          ? `🧪 *Validação de Teste Pix/Webhook concluída com sucesso.*`
          : `✨ O sistema do cliente foi liberado e a próxima fatura (${proximaFatura?.competencia || 'Próximo mês'}) foi programada no Hub.`

        const msgAdmin = `${bannerHeader}💰 *PAGAMENTO CONFIRMADO PELO CLIENTE!*

• *Cliente:* ${clienteNome}${linhaEmpresa}
• *Data do Vencimento:* ${vencimentoFormatado}
• *Data e Hora do Pagamento:* ${dataHoraPagamentoFormatada}
• *Valor Original:* ${valorOriginalFormatado}
${linhaJurosAdmin}• *Valor Pago:* *${valorPagoFormatado}*
• *Referência:* ${refMes} (${faturaCodigo} • ${provedor})

${rodapeAdmin}`

        await sendWhatsAppMessage({
          to: adminPhone,
          message: msgAdmin,
          semImagem: true,
          remetente: 'Sistema (Alerta Financeiro)',
          destinatarioTipo: 'admin',
          destinatarioNome: 'Administrador Paratech',
          motivo: `Pagamento Recebido - ${clienteNome}`,
          modelo: '5. Ao Pagar (Admin)',
          clienteId: cliente?.id,
          faturaId: fatura.id,
        })
      }
    } catch (e: any) {
      console.error('Erro ao notificar admin via WhatsApp:', e.message)
    }
  }

  return {
    success: true,
    jaPago: false,
    faturaId: fatura.id,
    valorOriginal,
    valorEncargos: totalJurosMulta,
    valorPago: valorFinal,
    dataVencimento: vencimentoFormatado,
    dataHoraPagamento: dataHoraPagamentoFormatada,
    proximaFatura
  }
}
