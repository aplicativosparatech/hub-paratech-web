import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { sendWhatsAppMessage, sendWhatsAppDocument } from '@/utils/whatsapp'
import { sendEmail } from '@/utils/email'
import { obterIntervaloMesBrasil } from '@/utils/dateBrasil'
import {
  resolverDestinatariosFechamento,
  carregarFechamentosEnviados24h,
  encontrarEnvio24hParaNumero,
  gerarVariantesWhatsapp
} from '@/utils/fechamentoContatos'
import { gerarZipFechamentoServer, salvarZipFechamentoStorage } from '@/utils/fechamentoZipServer'
import { sincronizarTodasEntradasSefazCompetencia } from '@/utils/sefazDfeSyncHub'

export const maxDuration = 900

function formatCurrency(val: number) {
  return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export async function GET(request: Request) {
  const supabase = createAdminClient()

  // Data atual no fuso oficial de Brasília
  const agoraSpStr = new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })
  const agoraSp = new Date(agoraSpStr)
  const diaHoje = agoraSp.getDate()
  const horaAtualSp = agoraSp.getHours()
  const hojeDataIso = agoraSp.toISOString().split('T')[0]

  const url = new URL(request.url)
  const forcar = url.searchParams.get('forcar') === 'true'
  const clienteIdFiltro = url.searchParams.get('cliente_id')

  // Regra fixa de horário de disparo automático: 09:00 (Brasília)
  if (!forcar && horaAtualSp < 9) {
    return NextResponse.json({
      success: true,
      ignorado: true,
      horario_fixo_disparo: '09:00 (America/Sao_Paulo)',
      hora_atual_brasilia: `${String(horaAtualSp).padStart(2, '0')}:${String(agoraSp.getMinutes()).padStart(2, '0')}`,
      motivo: 'Aguardando horário fixo das 09:00 (Brasília) para disparo dos fechamentos automáticos.'
    })
  }

  // Competência anterior (ex: em 01/12/2026 fecha 11/2026 -> '2026-11')
  const anoAtual = agoraSp.getFullYear()
  const mesAtual = agoraSp.getMonth() // 0-indexed (11 = Dez)

  let anoComp = anoAtual
  let mesComp = mesAtual // mês anterior em 1-based
  if (mesComp === 0) {
    mesComp = 12
    anoComp = anoAtual - 1
  }
  const competenciaStr = `${anoComp}-${String(mesComp).padStart(2, '0')}`

  const nomesMeses = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
  ]
  const nomeCompetencia = `${nomesMeses[mesComp - 1]} de ${anoComp} (${String(mesComp).padStart(2, '0')}/${anoComp})`

  try {
    // 0. Verifica trava global de WhatsApp
    const { data: configGeral } = await supabase
      .from('configuracoes_portal_geral')
      .select('cron_whatsapp_ativo')
      .eq('id', 1)
      .maybeSingle()

    const wppGlobalAtivo = configGeral?.cron_whatsapp_ativo !== false

    // 1. Busca todos os clientes ativos, todas as contabilidades e todos os agendamentos manuais
    let queryClientes = supabase
      .from('clientes')
      .select('id, razao_social, nome_fantasia, nome_contato, cnpj, whatsapp, email_fiscal, is_ativo, sem_conexao_fiscal, contabilidade_id, fechamento_usar_contabilidade, fechamento_usar_proprios, contatos_fechamento')
      .eq('is_ativo', true)

    if (clienteIdFiltro) {
      queryClientes = queryClientes.eq('id', clienteIdFiltro)
    }

    const [clientesRes, contabRes, agendamentosRes, resendRes, jaEnviados24h] = await Promise.all([
      queryClientes,
      supabase.from('contabilidades').select('id, razao_social, nome_fantasia, nome_responsavel, whatsapp, email_contato, whatsapp_arquivos_fiscais, email_arquivos_fiscais, receber_arquivos_whatsapp, receber_arquivos_email, admin_permite_envio_whatsapp, admin_permite_envio_email, contatos_fechamento'),
      supabase.from('integracoes').select('*').eq('tipo', 'fechamento_agendamento'),
      supabase.from('integracoes').select('is_ativo, credenciais').eq('tipo', 'email').eq('provedor', 'resend').maybeSingle(),
      carregarFechamentosEnviados24h({ supabase, porCliente: true })
    ])

    const clientes = clientesRes.data || []
    const contabilidadesMap = new Map<string, any>()
    for (const ct of contabRes.data || []) {
      contabilidadesMap.set(ct.id, ct)
    }

    const agendamentosMap = new Map<string, any>()
    for (const ag of agendamentosRes.data || []) {
      const cid = ag.provedor || ag.credenciais?.cliente_id
      if (cid) agendamentosMap.set(cid, ag)
    }

    const resendAtivo = Boolean(resendRes.data?.is_ativo && resendRes.data?.credenciais?.api_key)

    const disparosRealizados: any[] = []
    const { startDate: inicioMes, endDate: fimMes } = obterIntervaloMesBrasil(competenciaStr)

    for (const cliente of clientes) {
      if (cliente.sem_conexao_fiscal) {
        disparosRealizados.push({
          canal: 'geral',
          cliente: cliente.nome_fantasia || cliente.razao_social,
          status: 'bloqueado_sem_conexao_fiscal'
        })
        continue
      }

      const contabilidade = cliente.contabilidade_id ? contabilidadesMap.get(cliente.contabilidade_id) : null
      const agendamento = agendamentosMap.get(cliente.id)

      const resolvidos = resolverDestinatariosFechamento({
        cliente,
        contabilidade,
        agendamentoCred: agendamento?.credenciais,
        agendamentoAtivo: Boolean(agendamento?.is_ativo)
      })

      // Filtra destinatários cujo dia_envio bate com o dia de hoje (ou todos se forcar=true)
      const wppsDoDia = resolvidos.whatsappsUnicos.filter(w => forcar || w.dia_envio === diaHoje)
      const emailsDoDia = resolvidos.emailsUnicos.filter(e => forcar || e.dia_envio === diaHoje)

      if (wppsDoDia.length === 0 && emailsDoDia.length === 0) {
        continue
      }

      const nomeEmpresa = cliente.nome_fantasia || cliente.razao_social

      // Verifica anti-duplicidade das últimas 24 horas para cada número antes de sincronizar/empacotar ZIP
      const wppsParaEnviar: typeof wppsDoDia = []
      if (wppGlobalAtivo) {
        for (const w of wppsDoDia) {
          const envioRecente = encontrarEnvio24hParaNumero(jaEnviados24h, w.whatsapp, cliente.id)
          if (envioRecente) {
            disparosRealizados.push({
              canal: 'whatsapp',
              cliente: nomeEmpresa,
              responsavel: w.nome,
              destino: w.whatsapp,
              status: 'cancelado_duplicidade_24h',
              ultimo_envio_em: envioRecente
            })
          } else {
            wppsParaEnviar.push(w)
          }
        }
      }

      if (wppsParaEnviar.length === 0 && (!resendAtivo || emailsDoDia.length === 0)) {
        continue
      }

      // Quando o toggle "Trazer notas de entrada da SEFAZ para o Hub" estiver ativo, sincroniza DF-e + Ciência antes de apurar entradas
      const trazerEntradasSefaz = Boolean(agendamento?.credenciais?.relatorios?.trazerEntradasSefazParaHub)
      if (trazerEntradasSefaz) {
        try {
          await sincronizarTodasEntradasSefazCompetencia({
            clienteId: cliente.id,
            competencia: competenciaStr
          })
        } catch (errSync: any) {
          console.warn(`[Cron Fechamento] Aviso ao sincronizar entradas SEFAZ de ${nomeEmpresa}:`, errSync?.message)
        }
      }

      // Busca métricas das notas fiscais da competência somente quando há envio para este cliente hoje
      const [resNfce, resNfeSaidas, resNfeEntradas] = await Promise.all([
        supabase.from('nfce_saidas').select('id, valor').eq('cliente_id', cliente.id).gte('data_emissao', inicioMes).lte('data_emissao', fimMes),
        supabase.from('nfe_saidas').select('id, valor').eq('cliente_id', cliente.id).gte('data_emissao', inicioMes).lte('data_emissao', fimMes),
        supabase.from('nfe_entradas').select('id, valor').eq('cliente_id', cliente.id).gte('data_emissao', inicioMes).lte('data_emissao', fimMes)
      ])

      const totalNfce = resNfce.data?.length || 0
      const valorNfce = (resNfce.data || []).reduce((acc: number, n: any) => acc + Number(n.valor || 0), 0)

      const totalNfeSaidas = resNfeSaidas.data?.length || 0
      const valorNfeSaidas = (resNfeSaidas.data || []).reduce((acc: number, n: any) => acc + Number(n.valor || 0), 0)

      const totalNfeEntradas = resNfeEntradas.data?.length || 0
      const valorNfeEntradas = (resNfeEntradas.data || []).reduce((acc: number, n: any) => acc + Number(n.valor || 0), 0)

      const totalGeralXmls = totalNfce + totalNfeSaidas + totalNfeEntradas
      const valorTotalMov = valorNfce + valorNfeSaidas + valorNfeEntradas

      const linhas: string[] = []
      if (totalNfeEntradas > 0) linhas.push(`📥 *NF-e Compras (Entradas):* ${totalNfeEntradas} notas (${formatCurrency(valorNfeEntradas)})`)
      if (totalNfeSaidas > 0) linhas.push(`📤 *NF-e Vendas (Saídas Mod 55):* ${totalNfeSaidas} notas (${formatCurrency(valorNfeSaidas)})`)
      if (totalNfce > 0) linhas.push(`📤 *NFC-e Consumidor (Mod 65):* ${totalNfce} notas (${formatCurrency(valorNfce)})`)

      const demonstrativo = linhas.length > 0 ? linhas.join('\n') : '• Nenhum documento movimentado nesta competência.'

      // Gera o pacote ZIP do fechamento no servidor e salva URL assinada reserva (7 dias)
      let zipPkg: Awaited<ReturnType<typeof gerarZipFechamentoServer>> = null
      let zipSignedUrl: string | null = null
      try {
        zipPkg = await gerarZipFechamentoServer({
          clienteId: cliente.id,
          competencia: competenciaStr,
          nomeEmpresa,
          nomeFantasia: cliente.nome_fantasia,
          razaoSocial: cliente.razao_social,
          cnpjEmpresa: cliente.cnpj || undefined,
        })
        if (zipPkg) {
          zipSignedUrl = await salvarZipFechamentoStorage({
            clienteId: cliente.id,
            competencia: competenciaStr,
            zipBuffer: zipPkg.zipBuffer,
            filename: zipPkg.filename,
          })
        }
      } catch (errZip: any) {
        console.warn(`[Cron Fechamento] Erro ao gerar ZIP de ${nomeEmpresa}:`, errZip?.message)
      }

      // 1. Disparos de WhatsApp para o dia de hoje (apenas números sem envio nas últimas 24h)
      if (wppGlobalAtivo) {
        for (const w of wppsParaEnviar) {
          if (encontrarEnvio24hParaNumero(jaEnviados24h, w.whatsapp, cliente.id)) {
            disparosRealizados.push({
              canal: 'whatsapp',
              cliente: nomeEmpresa,
              responsavel: w.nome,
              destino: w.whatsapp,
              status: 'cancelado_duplicidade_24h'
            })
            continue
          }

          const saudacao = w.nome && w.nome !== nomeEmpresa ? `👤 *A/C:* ${w.nome}\n` : ''
          const msg = [
            `🤖 *FECHAMENTO FISCAL MENSAL AUTOMÁTICO*`,
            `━━━━━━━━━━━━━━━━━━━━━━━━`,
            `🏢 *Empresa:* ${nomeEmpresa}`,
            saudacao ? saudacao.trimEnd() : null,
            cliente.cnpj ? `📄 *CNPJ:* ${cliente.cnpj}` : null,
            `📅 *Competência:* ${nomeCompetencia}`,
            `━━━━━━━━━━━━━━━━━━━━━━━━`,
            ``,
            `Olá${w.nome && w.nome !== nomeEmpresa ? `, ${w.nome}` : ''}! Segue o resumo fiscal automático da empresa:`,
            ``,
            `📊 *Apuração Consolidada da Competência:*`,
            demonstrativo,
            ``,
            `📁 *Pacote Fiscal do Mês:*`,
            `• *Total de XMLs Auditados:* ${totalGeralXmls}`,
            `• *Total Movimentado:* ${formatCurrency(valorTotalMov)}`,
            zipPkg ? `• *Tamanho do Pacote ZIP:* ${zipPkg.sizeMb} MB` : null,
            ``,
            `✅ *Automação Ativa:* Pacote fiscal consolidado automaticamente pelo HubFiscal todo dia ${w.dia_envio} às 09:00.`,
            zipPkg ? `\n📎 *O arquivo ZIP completo segue logo abaixo na próxima mensagem!*` : null,
            zipSignedUrl ? `🔗 *Clique para baixar o ZIP (7 dias):*\n${zipSignedUrl}` : null,
            ``,
            `━━━━━━━━━━━━━━━━━━━━━━━━`,
            `_HubFiscal é um produto Paratech Soluções 🤝 Tecnologia e parceria para manter sua empresa sempre protegida._`
          ].filter(Boolean).join('\n')

          try {
            // Mensagem 1: Resumo contábil com logo Paratech
            await sendWhatsAppMessage({
              to: w.whatsapp,
              message: msg,
              remetente: 'Robô Automático (Cron)',
              destinatarioTipo: w.origem === 'contabilidade' ? 'contabilidade' : 'cliente',
              destinatarioNome: w.nome || nomeEmpresa,
              motivo: `Fechamento Fiscal - ${nomeEmpresa} (${competenciaStr})`,
              modelo: 'Fechamento Fiscal Mensal',
              clienteId: cliente.id,
            })

            // Mensagem 2: Documento .ZIP real anexado
            let zipAnexado = false
            if (zipPkg) {
              const usarBase64 = zipPkg.zipBuffer.length <= 28 * 1024 * 1024
              try {
                await sendWhatsAppDocument({
                  to: w.whatsapp,
                  fileBuffer: usarBase64 ? zipPkg.zipBuffer : undefined,
                  fileUrl: !usarBase64 ? (zipSignedUrl || undefined) : undefined,
                  fileName: zipPkg.filename,
                  mimetype: 'application/zip',
                  caption: `📦 Pacote ZIP Fiscal Completo — ${nomeEmpresa} (${nomeCompetencia})`,
                  remetente: 'Robô Automático (Cron)',
                  destinatarioTipo: w.origem === 'contabilidade' ? 'contabilidade' : 'cliente',
                  destinatarioNome: w.nome || nomeEmpresa,
                  motivo: `Anexo ZIP Fechamento - ${nomeEmpresa} (${competenciaStr})`,
                  modelo: 'Fechamento Fiscal Mensal (ZIP)',
                  clienteId: cliente.id,
                })
                zipAnexado = true
              } catch (errDoc: any) {
                if (zipSignedUrl && usarBase64) {
                  try {
                    await sendWhatsAppDocument({
                      to: w.whatsapp,
                      fileUrl: zipSignedUrl,
                      fileName: zipPkg.filename,
                      mimetype: 'application/zip',
                      caption: `📦 Pacote ZIP Fiscal Completo — ${nomeEmpresa} (${nomeCompetencia})`,
                      remetente: 'Robô Automático (Cron)',
                      destinatarioTipo: w.origem === 'contabilidade' ? 'contabilidade' : 'cliente',
                      destinatarioNome: w.nome || nomeEmpresa,
                      motivo: `Anexo ZIP Fechamento - ${nomeEmpresa} (${competenciaStr})`,
                      modelo: 'Fechamento Fiscal Mensal (ZIP)',
                      clienteId: cliente.id,
                    })
                    zipAnexado = true
                  } catch {}
                }
                if (!zipAnexado) {
                  console.warn(`[Cron Fechamento] Falha ao anexar ZIP para ${w.whatsapp}:`, errDoc?.message)
                }
              }
            }

            const agoraIso = new Date().toISOString()
            for (const v of gerarVariantesWhatsapp(w.whatsapp)) {
              jaEnviados24h.set(`${cliente.id}__${v}`, agoraIso)
            }

            disparosRealizados.push({
              canal: 'whatsapp',
              origem: w.origem,
              cliente: nomeEmpresa,
              responsavel: w.nome,
              destino: w.whatsapp,
              status: 'enviado',
              zipAnexado,
              xmls: totalGeralXmls,
              valor: valorTotalMov
            })
          } catch (errDisparo: any) {
            disparosRealizados.push({
              canal: 'whatsapp',
              origem: w.origem,
              cliente: nomeEmpresa,
              responsavel: w.nome,
              destino: w.whatsapp,
              status: 'falha',
              erro: errDisparo.message
            })
          }
        }
      }

      // 2. Disparos de E-mail (Resend) para o dia de hoje (com ZIP anexado e link reserva)
      if (resendAtivo && emailsDoDia.length > 0) {
        const emailAttachments =
          zipPkg && zipPkg.zipBuffer.length <= 25 * 1024 * 1024
            ? [{ filename: zipPkg.filename, content: zipPkg.zipBuffer.toString('base64') }]
            : undefined

        const htmlEmail = `
          <div style="font-family: Arial, sans-serif; color: #1e293b; max-width: 620px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
            <div style="background: #0f172a; color: #ffffff; padding: 20px 24px;">
              <h2 style="margin: 0; font-size: 18px;">📦 Fechamento Fiscal Mensal Automático</h2>
              <p style="margin: 4px 0 0; font-size: 13px; color: #cbd5e1;">${nomeEmpresa} ${cliente.cnpj ? `• ${cliente.cnpj}` : ''}</p>
            </div>
            <div style="padding: 24px;">
              <p style="font-size: 14px; margin-top: 0;">Competência apurada: <strong>${nomeCompetencia}</strong></p>
              <ul style="font-size: 14px; line-height: 1.7; padding-left: 18px;">
                <li><strong>NF-e Compras (Entradas):</strong> ${totalNfeEntradas} notas (${formatCurrency(valorNfeEntradas)})</li>
                <li><strong>NF-e Vendas (Mod 55):</strong> ${totalNfeSaidas} notas (${formatCurrency(valorNfeSaidas)})</li>
                <li><strong>NFC-e Consumidor (Mod 65):</strong> ${totalNfce} notas (${formatCurrency(valorNfce)})</li>
                <li><strong>Total de XMLs Auditados:</strong> ${totalGeralXmls} (${formatCurrency(valorTotalMov)})</li>
              </ul>
              ${zipSignedUrl ? `
              <div style="margin: 18px 0; text-align: center;">
                <a href="${zipSignedUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 13px; padding: 11px 20px; border-radius: 8px;">
                  📥 Clique aqui para baixar o Pacote ZIP (${zipPkg?.filename || 'Fechamento.zip'})
                </a>
              </div>` : ''}
              <p style="font-size: 13px; color: #475569;">${emailAttachments ? 'O arquivo ZIP completo também segue em anexo neste e-mail.' : 'Acesse o portal Hub Paratech para baixar o pacote ZIP completo com XMLs e relatórios.'}</p>
            </div>
            <div style="background: #f8fafc; padding: 14px 24px; font-size: 11px; color: #64748b; text-align: center; border-top: 1px solid #e2e8f0;">
              HubFiscal é um produto Paratech Soluções — Tecnologia e parceria para manter sua empresa sempre protegida.
            </div>
          </div>
        `

        for (const em of emailsDoDia) {
          try {
            await sendEmail({
              to: em.email,
              subject: `📦 Fechamento Fiscal (${nomeCompetencia}) - ${nomeEmpresa}`,
              html: htmlEmail,
              attachments: emailAttachments,
            })
            disparosRealizados.push({
              canal: 'email',
              origem: em.origem,
              cliente: nomeEmpresa,
              responsavel: em.nome,
              destino: em.email,
              status: 'enviado'
            })
          } catch (errMail: any) {
            disparosRealizados.push({
              canal: 'email',
              origem: em.origem,
              cliente: nomeEmpresa,
              responsavel: em.nome,
              destino: em.email,
              status: 'falha',
              erro: errMail.message
            })
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      dia: diaHoje,
      horario_fixo_disparo: '09:00 (America/Sao_Paulo)',
      intervalo_whatsapp_segundos: 20,
      competencia: competenciaStr,
      agendamentos_processados: disparosRealizados.length,
      disparos: disparosRealizados
    })

  } catch (error: any) {
    console.error('Erro no cron de fechamento mensal:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
