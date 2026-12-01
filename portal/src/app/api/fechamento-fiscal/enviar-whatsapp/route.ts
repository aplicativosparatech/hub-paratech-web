import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { sendWhatsAppMessage } from '@/utils/whatsapp'
import { normalizarWhatsappFechamento, resolverDestinatariosFechamento } from '@/utils/fechamentoContatos'

function formatCurrency(val: number) {
  return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { cliente_id, competencia, whatsapp, usar_cadastrados, resumo, empresa } = body

    if (!cliente_id && !empresa) {
      return NextResponse.json({ error: 'Identificação da empresa é obrigatória.' }, { status: 400 })
    }

    const supabase = createAdminClient()

    let nomeEmpresa = empresa?.nome_fantasia || empresa?.razao_social
    let cnpjEmpresa = empresa?.cnpj
    const numeroInformado = normalizarWhatsappFechamento(whatsapp)

    const alvosEnvio: Array<{ nome: string; whatsapp: string; tipo: 'cliente' | 'contabilidade' }> = []
    const numerosVistos = new Set<string>()

    if (cliente_id) {
      const { data: cli } = await supabase
        .from('clientes')
        .select('id, razao_social, nome_fantasia, nome_contato, cnpj, whatsapp, contabilidade_id, fechamento_usar_contabilidade, fechamento_usar_proprios, contatos_fechamento')
        .eq('id', cliente_id)
        .maybeSingle()

      if (cli) {
        if (!nomeEmpresa) nomeEmpresa = cli.nome_fantasia || cli.razao_social
        if (!cnpjEmpresa) cnpjEmpresa = cli.cnpj

        let contab: any = null
        if (cli.contabilidade_id) {
          const { data: cData } = await supabase
            .from('contabilidades')
            .select('id, razao_social, nome_fantasia, nome_responsavel, whatsapp, email_contato, whatsapp_arquivos_fiscais, email_arquivos_fiscais, receber_arquivos_whatsapp, receber_arquivos_email, admin_permite_envio_whatsapp, admin_permite_envio_email, contatos_fechamento')
            .eq('id', cli.contabilidade_id)
            .maybeSingle()
          contab = cData
        }

        // Se pediu para incluir cadastrados OU não informou número específico no input
        if (usar_cadastrados || !numeroInformado) {
          const resolvidos = resolverDestinatariosFechamento({ cliente: cli, contabilidade: contab })
          for (const w of resolvidos.whatsappsUnicos) {
            if (!numerosVistos.has(w.whatsapp)) {
              numerosVistos.add(w.whatsapp)
              alvosEnvio.push({
                nome: w.nome,
                whatsapp: w.whatsapp,
                tipo: w.origem === 'contabilidade' ? 'contabilidade' : 'cliente'
              })
            }
          }
        }

        // Fallback final: se nenhum cadastrado foi marcado/encontrado e não veio número manual, tenta whatsapp principal do cliente
        if (alvosEnvio.length === 0 && !numeroInformado && cli.whatsapp) {
          const fallbackNum = normalizarWhatsappFechamento(cli.whatsapp)
          if (fallbackNum && !numerosVistos.has(fallbackNum)) {
            numerosVistos.add(fallbackNum)
            alvosEnvio.push({
              nome: cli.nome_contato || nomeEmpresa || 'Responsável',
              whatsapp: fallbackNum,
              tipo: 'cliente'
            })
          }
        }
      }
    }

    // Se o administrador digitou explicitamente um número no campo do painel, garante que ele também receba (sem duplicar!)
    if (numeroInformado && !numerosVistos.has(numeroInformado)) {
      numerosVistos.add(numeroInformado)
      alvosEnvio.unshift({
        nome: nomeEmpresa || 'Responsável',
        whatsapp: numeroInformado,
        tipo: 'contabilidade'
      })
    }

    if (alvosEnvio.length === 0) {
      return NextResponse.json({
        error: 'Nenhum número de WhatsApp válido foi informado nem encontrado nas configurações da Contabilidade/Cliente.'
      }, { status: 400 })
    }

    // Formata competência
    let compFormatada = competencia || 'Mês Atual'
    if (competencia && competencia.includes('-')) {
      const [ano, mes] = competencia.split('-')
      const nomesMeses = [
        'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
        'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
      ]
      const idx = Number(mes) - 1
      if (idx >= 0 && idx < 12) {
        compFormatada = `${nomesMeses[idx]} de ${ano} (${mes}/${ano})`
      }
    }

    // Demonstrativo dos documentos fiscais
    const det = resumo?.detalhes || {}
    const nfeEnt = det.nfeEntrada || { qtd: 0, valor: 0 }
    const nfseEnt = det.nfseEntrada || { qtd: 0, valor: 0 }
    const nfeSai = det.nfeSaida || { qtd: 0, valor: 0 }
    const nfceSai = det.nfceSaida || { qtd: 0, valor: 0 }
    const nfseSai = det.nfseSaida || { qtd: 0, valor: 0 }
    const monof = det.monofasicos || { qtd: 0, valor: 0 }

    const totalXmls = resumo?.totalXmls ?? (nfeEnt.qtd + nfseEnt.qtd + nfeSai.qtd + nfceSai.qtd + nfseSai.qtd)
    const valorMovimentado = resumo?.valorTotal ?? (nfeSai.valor + nfceSai.valor + nfseSai.valor + nfeEnt.valor)

    const linhasDemonstrativo: string[] = []
    if (nfeEnt.qtd > 0) linhasDemonstrativo.push(`📥 *NF-e Compras (Entradas):* ${nfeEnt.qtd} notas (${formatCurrency(nfeEnt.valor)})`)
    if (nfseEnt.qtd > 0) linhasDemonstrativo.push(`📥 *NFS-e Tomados (Serviços):* ${nfseEnt.qtd} notas (${formatCurrency(nfseEnt.valor)})`)
    if (nfeSai.qtd > 0) linhasDemonstrativo.push(`📤 *NF-e Vendas (Mod 55):* ${nfeSai.qtd} notas (${formatCurrency(nfeSai.valor)})`)
    if (nfceSai.qtd > 0) linhasDemonstrativo.push(`📤 *NFC-e Consumidor (Mod 65):* ${nfceSai.qtd} notas (${formatCurrency(nfceSai.valor)})`)
    if (nfseSai.qtd > 0) linhasDemonstrativo.push(`📤 *NFS-e Prestados (Serviços):* ${nfseSai.qtd} notas (${formatCurrency(nfseSai.valor)})`)
    if (monof.qtd > 0) linhasDemonstrativo.push(`✨ *Produtos Monofásicos PIS/COFINS:* ${monof.qtd} itens segregados (${formatCurrency(monof.valor)})`)

    const demonstrativoTexto = linhasDemonstrativo.length > 0
      ? linhasDemonstrativo.join('\n')
      : '• Nenhum documento emitido na competência.'

    const enviados: string[] = []
    const falhas: string[] = []

    for (const alvo of alvosEnvio) {
      const saudacao = alvo.nome && alvo.nome !== nomeEmpresa ? `👤 *A/C:* ${alvo.nome}\n` : ''

      const mensagem = [
        `📦 *FECHAMENTO FISCAL MENSAL CONCLUÍDO*`,
        `━━━━━━━━━━━━━━━━━━━━━━━━`,
        `🏢 *Empresa:* ${nomeEmpresa || 'Empresa Cliente'}`,
        saudacao ? saudacao.trimEnd() : null,
        cnpjEmpresa ? `📄 *CNPJ:* ${cnpjEmpresa}` : null,
        `📅 *Competência:* ${compFormatada}`,
        `━━━━━━━━━━━━━━━━━━━━━━━━`,
        ``,
        `Olá${alvo.nome && alvo.nome !== nomeEmpresa ? `, ${alvo.nome}` : ''}! Segue o consolidado contábil referente à competência informada:`,
        ``,
        `📊 *Demonstrativo de Documentos Apurados:*`,
        demonstrativoTexto,
        ``,
        `📁 *Resumo do Pacote ZIP:*`,
        `• *Total de XMLs Arquivados:* ${totalXmls}`,
        resumo?.totalRelatorios ? `• *Relatórios Consolidados:* ${resumo.totalRelatorios}` : null,
        `• *Movimentação Contábil Geral:* ${formatCurrency(valorMovimentado)}`,
        ``,
        `✅ *Status:* Todos os documentos foram auditados, organizados por modalidade sem pastas vazias e empacotados em conformidade contábil.`,
        ``,
        `━━━━━━━━━━━━━━━━━━━━━━━━`,
        `_HubFiscal é um produto Paratech Soluções 🤝 Tecnologia e parceria para manter sua empresa sempre protegida._`
      ].filter(Boolean).join('\n')

      try {
        await sendWhatsAppMessage({
          to: alvo.whatsapp,
          message: mensagem,
          remetente: 'Administrador (Manual)',
          destinatarioTipo: alvo.tipo,
          destinatarioNome: alvo.nome || nomeEmpresa || 'Destinatário',
          motivo: `Fechamento Fiscal Manual (${compFormatada})`,
          modelo: 'Fechamento Fiscal Completo',
          clienteId: cliente_id || undefined,
        })
        enviados.push(`${alvo.nome} (${alvo.whatsapp})`)
      } catch (errEnv: any) {
        falhas.push(`${alvo.whatsapp}: ${errEnv?.message || 'Erro'}`)
      }
    }

    if (enviados.length === 0) {
      throw new Error(`Falha ao disparar para o(s) destinatário(s): ${falhas.join(' | ')}`)
    }

    return NextResponse.json({
      success: true,
      message: enviados.length === 1
        ? `Fechamento Fiscal enviado com sucesso para ${enviados[0]}!`
        : `Fechamento Fiscal enviado com sucesso para ${enviados.length} destinatário(s): ${enviados.join(', ')}!`,
      destinatarios: enviados,
      falhas
    })

  } catch (err: any) {
    console.error('Erro ao enviar fechamento via WhatsApp:', err)
    return NextResponse.json({
      success: false,
      error: err.message || 'Falha ao comunicar com a API do WhatsApp.'
    }, { status: 500 })
  }
}
