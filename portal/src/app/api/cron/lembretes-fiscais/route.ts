import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { sendWhatsAppMessage, extrairContatosWhatsapp } from '@/utils/whatsapp'

const NOMES_MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
]

function formatarMensagemFimDeMes(
  nomeEmpresa: string,
  nomeDestinatario: string | null | undefined,
  dia: number,
  mesNome: string
): string {
  const destinatarioFormatado = (nomeDestinatario && nomeDestinatario.trim() !== nomeEmpresa.trim())
    ? nomeDestinatario.trim()
    : null

  const linhaResponsavel = destinatarioFormatado ? `👤 *A/C:* ${destinatarioFormatado}\n` : ''
  const saudacaoNome = destinatarioFormatado || nomeEmpresa

  return `🚨 *LEMBRETE IMPORTANTE DE FECHAMENTO FISCAL*
━━━━━━━━━━━━━━━━━━━━━━━━
🏢 *Empresa:* ${nomeEmpresa}
${linhaResponsavel}📅 *Hoje é o último dia do mês:* ${dia} de ${mesNome}
━━━━━━━━━━━━━━━━━━━━━━━━

Olá, ${saudacaoNome}! Tudo bem?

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
  nomeDestinatario: string | null | undefined,
  dia: number,
  mesNome: string,
  diasPassados: number,
  diasRestantes: number
): string {
  const destinatarioFormatado = (nomeDestinatario && nomeDestinatario.trim() !== nomeEmpresa.trim())
    ? nomeDestinatario.trim()
    : null

  const linhaResponsavel = destinatarioFormatado ? `👤 *A/C:* ${destinatarioFormatado}\n` : ''
  const saudacaoNome = destinatarioFormatado || nomeEmpresa

  return `☕ *BOA SEMANA & LEMBRETE PARATECH*
━━━━━━━━━━━━━━━━━━━━━━━━
🏢 *Empresa:* ${nomeEmpresa}
${linhaResponsavel}📅 *Hoje é Segunda-Feira, ${dia} de ${mesNome}*
⏱️ *O tempo voa:* Já se passaram *${diasPassados} dias* deste mês (restam ${diasRestantes} dias)
━━━━━━━━━━━━━━━━━━━━━━━━

Olá, ${saudacaoNome}! Tudo bem com você?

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
      // Modo 'auto': no último dia, o fechamento mensal é prioritário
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

    // 2. Busca os clientes ativos com contatos de faturamento e responsáveis
    let query = supabase
      .from('clientes')
      .select('id, razao_social, nome_fantasia, nome_contato, cnpj, whatsapp, whatsapp_cobranca, is_ativo, sem_conexao_fiscal')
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

    // 3. Busca logs já enviados hoje para evitar duplicidade tanto por cliente quanto por número
    const { data: logsHoje } = await supabase
      .from('whatsapp_logs')
      .select('cliente_id, destinatario_numero, modelo, created_at, status')
      .eq('modelo', modeloNome)
      .eq('status', 'sucesso')
      .gte('created_at', `${hojeDataIso}T00:00:00.000Z`)

    const telefonesJaNotificadosHoje = new Set<string>()
    if (logsHoje && !forcar) {
      for (const log of logsHoje) {
        if (log.destinatario_numero) {
          const numLimpo = log.destinatario_numero.replace(/\D/g, '')
          telefonesJaNotificadosHoje.add(numLimpo)
          if (!numLimpo.startsWith('55') && (numLimpo.length === 10 || numLimpo.length === 11)) {
            telefonesJaNotificadosHoje.add(`55${numLimpo}`)
          }
        }
      }
    }

    // Conjunto em memória para DEDUPLICAÇÃO ABSOLUTA nesta execução
    const telefonesEnviadosNestaExecucao = new Set<string>()
    const resultados = []

    for (const cliente of clientes) {
      const nomeEmpresa = (cliente.nome_fantasia || cliente.razao_social || 'Cliente').trim()

      if (cliente.sem_conexao_fiscal) {
        resultados.push({
          cliente_id: cliente.id,
          nome: nomeEmpresa,
          status: 'bloqueado_sem_conexao_fiscal',
          tipo: tipoEfetivo
        })
        continue
      }

      // Prioriza contatos de faturamento (whatsapp_cobranca); se vazio, usa o principal
      const contatos = extrairContatosWhatsapp(
        cliente.whatsapp_cobranca,
        cliente.whatsapp,
        cliente.nome_contato
      )

      if (contatos.length === 0) {
        resultados.push({
          cliente_id: cliente.id,
          nome: nomeEmpresa,
          status: 'sem_telefone_valido',
          tipo: tipoEfetivo
        })
        continue
      }

      for (const contato of contatos) {
        const telLimpo = contato.telefone

        // Trava 1: Se o número já recebeu hoje em execução anterior
        if (telefonesJaNotificadosHoje.has(telLimpo) && !forcar) {
          resultados.push({
            cliente_id: cliente.id,
            nome: nomeEmpresa,
            contato: contato.nome || 'Padrão',
            telefone: telLimpo,
            status: 'ja_enviado_hoje',
            tipo: tipoEfetivo
          })
          continue
        }

        // Trava 2: Se o mesmo número já foi enviado nesta mesma rodada (evita 2x para o mesmo número)
        if (telefonesEnviadosNestaExecucao.has(telLimpo) && !forcar) {
          resultados.push({
            cliente_id: cliente.id,
            nome: nomeEmpresa,
            contato: contato.nome || 'Padrão',
            telefone: telLimpo,
            status: 'numero_duplicado_na_rodada',
            tipo: tipoEfetivo
          })
          continue
        }

        telefonesEnviadosNestaExecucao.add(telLimpo)

        // Monta mensagem personalizada usando o nome do contato se cadastrado
        const textoMensagem = tipoEfetivo === 'fim_mes'
          ? formatarMensagemFimDeMes(nomeEmpresa, contato.nome, diaHoje, mesNome)
          : formatarMensagemSegundaFeira(nomeEmpresa, contato.nome, diaHoje, mesNome, diasPassados, diasRestantes)

        try {
          const resp = await sendWhatsAppMessage({
            to: telLimpo,
            message: textoMensagem,
            remetente: 'Robô Automático (Lembrete Fiscal)',
            destinatarioTipo: 'cliente',
            destinatarioNome: contato.nome || nomeEmpresa,
            motivo: motivoNome,
            modelo: modeloNome,
            clienteId: cliente.id,
          })

          resultados.push({
            cliente_id: cliente.id,
            nome: nomeEmpresa,
            contato: contato.nome || 'Padrão',
            telefone: telLimpo,
            status: 'sucesso',
            tipo: tipoEfetivo,
            response: resp
          })
        } catch (err: any) {
          resultados.push({
            cliente_id: cliente.id,
            nome: nomeEmpresa,
            contato: contato.nome || 'Padrão',
            telefone: telLimpo,
            status: 'falha',
            tipo: tipoEfetivo,
            erro: err?.message || String(err)
          })
        }
      }
    }

    return NextResponse.json({
      success: true,
      tipo_executado: tipoEfetivo,
      total_clientes: clientes.length,
      total_destinatarios_processados: resultados.length,
      sucesso_count: resultados.filter(r => r.status === 'sucesso').length,
      ja_enviados_hoje_count: resultados.filter(r => r.status === 'ja_enviado_hoje').length,
      duplicados_na_rodada_count: resultados.filter(r => r.status === 'numero_duplicado_na_rodada').length,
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
