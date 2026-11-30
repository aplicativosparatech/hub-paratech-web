import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { sendWhatsAppMessage, extrairTelefonesWhatsapp } from '@/utils/whatsapp'

const NOMES_MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
]

function formatarMensagemFimDeMes(nomeEmpresa: string, dia: number, mesNome: string): string {
  return `🚨 *LEMBRETE IMPORTANTE DE FECHAMENTO FISCAL*
━━━━━━━━━━━━━━━━━━━━━━━━
🏢 *Empresa:* ${nomeEmpresa}
📅 *Hoje é o último dia do mês:* ${dia} de ${mesNome}
━━━━━━━━━━━━━━━━━━━━━━━━

Olá, ${nomeEmpresa}! Tudo bem?

Passando para um lembrete amigo e muito importante: hoje é o *último dia do mês* e se encerra o período fiscal de ${mesNome}.

Para evitar qualquer dor de cabeça com a fiscalização e garantir que sua empresa fique 100% protegida contra multas ou autuações por esquecimento, vale a pena dar aquela checada rápida no sistema:

📋 *Checklist Rápido de Hoje:*
1️⃣ *Notas em Contingência:* Verifique se não ficou nenhuma NFC-e ou NF-e emitida em contingência (sem internet) no PDV aguardando transmissão à SEFAZ.
2️⃣ *Vendas do Dia:* Certifique-se de que todas as vendas e cupons fiscais emitidos foram devidamente sincronizados.
3️⃣ *Inutilização de Falhas:* Se houve quebra de numeração ou notas canceladas/rejeitadas, saneie para fechar o mês redondinho para a contabilidade.

Ajustar isso hoje leva apenas alguns minutos e garante que sua empresa cumpra todas as obrigações fiscais com total tranquilidade!

Conte com nosso apoio técnico se precisar de qualquer suporte. Desejamos um excelente fechamento de mês e muito sucesso nas vendas! 🚀

━━━━━━━━━━━━━━━━━━━━━━━━
_HubFiscal é um produto Paratech Soluções 🤝 Tecnologia e parceria para manter sua empresa sempre protegida._`
}

function formatarMensagemSegundaFeira(
  nomeEmpresa: string,
  dia: number,
  mesNome: string,
  diasPassados: number,
  diasRestantes: number
): string {
  return `☕ *BOA SEMANA & LEMBRETE PARATECH*
━━━━━━━━━━━━━━━━━━━━━━━━
🏢 *Empresa:* ${nomeEmpresa}
📅 *Hoje é Segunda-Feira, ${dia} de ${mesNome}*
⏱️ *O tempo voa:* Já se passaram *${diasPassados} dias* deste mês (restam ${diasRestantes} dias)
━━━━━━━━━━━━━━━━━━━━━━━━

Olá, ${nomeEmpresa}! Tudo bem com você?

Passando para desejar uma semana abençoada, cheia de boas vendas e muito sucesso para a sua equipe! 🚀

Como bons parceiros da sua caminhada, queremos te ajudar a manter a rotina leve e sem estresse. Por isso, fica aqui uma dica rápida de amigo para começar a semana com tudo em ordem:

☕ *Dica Rápida de Segunda-Feira:*
Dê uma olhadinha no seu sistema hoje: verifique se não ficou nenhuma nota emitida em contingência (sem internet) no final de semana ou alguma pendência parada no PDV aguardando envio para a SEFAZ.

Ajustar isso no início de cada semana leva menos de 2 minutinhos e evita aquela correria de última hora no fechamento contábil.

Conte sempre com a gente para o que precisar. Desejamos uma semana próspera e produtiva! 🤝

━━━━━━━━━━━━━━━━━━━━━━━━
_HubFiscal é um produto Paratech Soluções 🤝 Tecnologia e parceria para manter sua empresa sempre protegida._`
}

async function handleLembretesFiscais(request: Request) {
  const supabase = createAdminClient()

  try {
    const url = new URL(request.url)
    const tipoParam = (url.searchParams.get('tipo') || 'auto').toLowerCase() // 'fim_mes' | 'segunda' | 'auto'
    const forcar = url.searchParams.get('forcar') === 'true'
    const clienteIdFiltro = url.searchParams.get('cliente_id')
    const cnpjFiltro = url.searchParams.get('cnpj')

    // Horário oficial de Brasília (America/Sao_Paulo)
    const agoraSpStr = new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })
    const agoraSp = new Date(agoraSpStr)
    const diaSemana = agoraSp.getDay() // 0 = Domingo, 1 = Segunda, ...
    const diaHoje = agoraSp.getDate()
    const anoAtual = agoraSp.getFullYear()
    const mesIndex = agoraSp.getMonth() // 0 a 11
    const totalDiasMes = new Date(anoAtual, mesIndex + 1, 0).getDate()
    const mesNome = NOMES_MESES[mesIndex]

    const ehUltimoDia = diaHoje === totalDiasMes
    const ehSegunda = diaSemana === 1
    const diasPassados = diaHoje
    const diasRestantes = totalDiasMes - diaHoje
    const hojeDataIso = agoraSp.toISOString().split('T')[0]

    // Determina o tipo efetivo da rotina
    let tipoEfetivo: 'fim_mes' | 'segunda' | null = null
    if (tipoParam === 'fim_mes') {
      tipoEfetivo = 'fim_mes'
    } else if (tipoParam === 'segunda') {
      tipoEfetivo = 'segunda'
    } else {
      // Modo 'auto': se hoje for último dia, o fechamento mensal é prioritário
      if (ehUltimoDia) {
        tipoEfetivo = 'fim_mes'
      } else if (ehSegunda) {
        tipoEfetivo = 'segunda'
      }
    }

    if (!tipoEfetivo && !forcar) {
      return NextResponse.json({
        success: true,
        ignorado: true,
        motivo: `Hoje é dia ${diaHoje}/${mesIndex + 1} (dia da semana ${diaSemana}), não sendo segunda-feira nem o último dia do mês (${totalDiasMes}). Para disparar em modo de teste, passe forcar=true.`,
        data_brasilia: agoraSpStr,
        eh_ultimo_dia: ehUltimoDia,
        eh_segunda: ehSegunda,
      })
    }

    // Se foi forçado mas o tipo não veio definido, assume 'segunda' por padrão
    if (!tipoEfetivo && forcar) {
      tipoEfetivo = 'segunda'
    }

    // 1. Checa trava geral do sistema
    const { data: configGeral } = await supabase
      .from('configuracoes_portal_geral')
      .select('cron_whatsapp_ativo')
      .eq('id', 1)
      .maybeSingle()

    const { data: wppIntegracao } = await supabase
      .from('integracoes')
      .select('*')
      .eq('tipo', 'whatsapp')
      .eq('is_ativo', true)
      .maybeSingle()

    const isCronAtivo = configGeral?.cron_whatsapp_ativo ?? (wppIntegracao?.credenciais?.cron_ativo !== false)
    if (!isCronAtivo && !forcar) {
      return NextResponse.json({
        success: true,
        cron_ativo: false,
        message: 'Crons de WhatsApp estão temporariamente desativados pelo Administrador.',
        disparos: []
      })
    }

    if (!wppIntegracao) {
      return NextResponse.json(
        { success: false, error: 'Nenhuma integração de WhatsApp ativa encontrada.' },
        { status: 400 }
      )
    }

    // 2. Busca os clientes ativos
    let query = supabase
      .from('clientes')
      .select('id, razao_social, nome_fantasia, cnpj, whatsapp, whatsapp_cobranca, is_ativo')
      .eq('is_ativo', true)

    if (clienteIdFiltro) {
      query = query.eq('id', clienteIdFiltro)
    } else if (cnpjFiltro) {
      const cnpjLimpo = cnpjFiltro.replace(/\D/g, '')
      query = query.ilike('cnpj', `%${cnpjLimpo}%`)
    }

    const { data: clientes, error: clienteError } = await query
    if (clienteError) throw clienteError

    if (!clientes || clientes.length === 0) {
      return NextResponse.json({
        success: true,
        message: 'Nenhum cliente ativo encontrado para receber o lembrete.',
        disparos: []
      })
    }

    const modeloNome = tipoEfetivo === 'fim_mes'
      ? 'Lembrete Fiscal Fim de Mês'
      : 'Lembrete Fiscal Segunda-Feira'

    const motivoNome = tipoEfetivo === 'fim_mes'
      ? 'Fechamento Fiscal Mensal'
      : 'Aviso Preventivo Semanal'

    // 3. Busca logs já enviados hoje para evitar duplicidade
    const { data: logsHoje } = await supabase
      .from('whatsapp_logs')
      .select('cliente_id, modelo, created_at, status')
      .eq('modelo', modeloNome)
      .eq('status', 'sucesso')
      .gte('created_at', `${hojeDataIso}T00:00:00.000Z`)

    const clientesJaNotificadosHoje = new Set<string>()
    if (logsHoje && !forcar) {
      for (const log of logsHoje) {
        if (log.cliente_id) {
          clientesJaNotificadosHoje.add(log.cliente_id)
        }
      }
    }

    const resultados = []

    for (const cliente of clientes) {
      if (clientesJaNotificadosHoje.has(cliente.id) && !forcar) {
        resultados.push({
          cliente_id: cliente.id,
          nome: cliente.nome_fantasia || cliente.razao_social,
          status: 'ja_enviado_hoje',
          tipo: tipoEfetivo
        })
        continue
      }

      // Extrai números válidos
      const telefones = Array.from(new Set([
        ...extrairTelefonesWhatsapp(cliente.whatsapp),
        ...extrairTelefonesWhatsapp(cliente.whatsapp_cobranca)
      ]))

      if (telefones.length === 0) {
        resultados.push({
          cliente_id: cliente.id,
          nome: cliente.nome_fantasia || cliente.razao_social,
          status: 'sem_telefone_valido',
          tipo: tipoEfetivo
        })
        continue
      }

      const nomeEmpresa = (cliente.nome_fantasia || cliente.razao_social || 'Cliente').trim()

      const textoMensagem = tipoEfetivo === 'fim_mes'
        ? formatarMensagemFimDeMes(nomeEmpresa, diaHoje, mesNome)
        : formatarMensagemSegundaFeira(nomeEmpresa, diaHoje, mesNome, diasPassados, diasRestantes)

      // Envia preferencialmente para o primeiro número válido
      const telPrincipal = telefones[0]
      try {
        const resp = await sendWhatsAppMessage({
          to: telPrincipal,
          message: textoMensagem,
          remetente: 'Robô Automático (Lembrete Fiscal)',
          destinatarioTipo: 'cliente',
          destinatarioNome: nomeEmpresa,
          motivo: motivoNome,
          modelo: modeloNome,
          clienteId: cliente.id,
        })

        resultados.push({
          cliente_id: cliente.id,
          nome: nomeEmpresa,
          telefone: telPrincipal,
          status: 'sucesso',
          tipo: tipoEfetivo,
          response: resp
        })
      } catch (err: any) {
        resultados.push({
          cliente_id: cliente.id,
          nome: nomeEmpresa,
          telefone: telPrincipal,
          status: 'falha',
          tipo: tipoEfetivo,
          erro: err?.message || String(err)
        })
      }
    }

    return NextResponse.json({
      success: true,
      tipo_executado: tipoEfetivo,
      total_processados: clientes.length,
      sucesso_count: resultados.filter(r => r.status === 'sucesso').length,
      ja_enviados_hoje_count: resultados.filter(r => r.status === 'ja_enviado_hoje').length,
      falha_count: resultados.filter(r => r.status === 'falha').length,
      sem_telefone_count: resultados.filter(r => r.status === 'sem_telefone_valido').length,
      detalhes: resultados
    })

  } catch (error: any) {
    console.error('Erro na rota cron de lembretes fiscais:', error)
    return NextResponse.json(
      { success: false, error: error.message || 'Erro interno no servidor' },
      { status: 500 }
    )
  }
}

export async function GET(request: Request) {
  return handleLembretesFiscais(request)
}

export async function POST(request: Request) {
  return handleLembretesFiscais(request)
}
