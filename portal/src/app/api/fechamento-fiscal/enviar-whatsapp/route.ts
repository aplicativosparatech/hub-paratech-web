import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { sendWhatsAppMessage, sendWhatsAppDocument } from '@/utils/whatsapp'
import {
  normalizarWhatsappFechamento,
  resolverDestinatariosFechamento,
  carregarFechamentosEnviados24h,
  encontrarEnvio24hParaNumero,
  gerarVariantesWhatsapp
} from '@/utils/fechamentoContatos'
import { gerarZipFechamentoServer, salvarZipFechamentoStorage } from '@/utils/fechamentoZipServer'
import { gerarNomeZipFechamento } from '@/utils/fechamentoNome'

export const maxDuration = 300

function formatCurrency(val: number) {
  return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get('content-type') || ''
    let body: any = {}
    let zipBuffer: Buffer | null = null
    let zipFilename = ''

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData()
      const zipFile = form.get('zip_file') as File | null
      zipFilename = String(form.get('zip_filename') || '').trim()
      if (zipFile && typeof zipFile.arrayBuffer === 'function' && zipFile.size > 0) {
        zipBuffer = Buffer.from(await zipFile.arrayBuffer())
        if (!zipFilename) zipFilename = zipFile.name || 'Fechamento.zip'
      }
      const safeJson = (val: FormDataEntryValue | null) => {
        if (!val || typeof val !== 'string') return undefined
        try { return JSON.parse(val) } catch { return undefined }
      }
      body = {
        cliente_id: String(form.get('cliente_id') || '').trim() || undefined,
        competencia: String(form.get('competencia') || '').trim() || undefined,
        whatsapp: String(form.get('whatsapp') || '').trim(),
        usar_cadastrados: String(form.get('usar_cadastrados') || '') === 'true',
        usar_contabilidade: form.has('usar_contabilidade') ? String(form.get('usar_contabilidade')) === 'true' : undefined,
        usar_proprios: form.has('usar_proprios') ? String(form.get('usar_proprios')) === 'true' : undefined,
        resumo: safeJson(form.get('resumo_json')),
        empresa: safeJson(form.get('empresa_json')),
      }
    } else {
      body = await request.json()
    }

    const { cliente_id, competencia, whatsapp, usar_cadastrados, usar_contabilidade, usar_proprios, resumo, empresa } = body

    if (!cliente_id && !empresa) {
      return NextResponse.json({ error: 'Identificação da empresa é obrigatória.' }, { status: 400 })
    }

    const supabase = createAdminClient()

    let nomeEmpresa = empresa?.nome_fantasia || empresa?.razao_social
    let nomeFantasiaEmpresa = empresa?.nome_fantasia || null
    let razaoSocialEmpresa = empresa?.razao_social || null
    let cnpjEmpresa = empresa?.cnpj
    const numeroInformado = normalizarWhatsappFechamento(whatsapp)

    const alvosEnvio: Array<{ nome: string; whatsapp: string; tipo: 'cliente' | 'contabilidade' }> = []
    const numerosVistos = new Set<string>()
    const adicionarAlvoSeUnico = (
      alvo: { nome: string; whatsapp: string; tipo: 'cliente' | 'contabilidade' },
      noInicio = false
    ) => {
      const variantes = gerarVariantesWhatsapp(alvo.whatsapp)
      if (variantes.length === 0 || variantes.some(v => numerosVistos.has(v))) return
      variantes.forEach(v => numerosVistos.add(v))
      if (noInicio) alvosEnvio.unshift(alvo)
      else alvosEnvio.push(alvo)
    }
    let usarContabEfetivo = typeof usar_contabilidade === 'boolean' ? usar_contabilidade : true
    let usarPropriosEfetivo = typeof usar_proprios === 'boolean' ? usar_proprios : false

    if (cliente_id) {
      const { data: cli } = await supabase
        .from('clientes')
        .select('id, razao_social, nome_fantasia, nome_contato, cnpj, whatsapp, contabilidade_id, fechamento_usar_contabilidade, fechamento_usar_proprios, contatos_fechamento, sem_conexao_fiscal')
        .eq('id', cliente_id)
        .maybeSingle()

      if (cli?.sem_conexao_fiscal) {
        return NextResponse.json({
          success: false,
          bloqueado_sem_conexao_fiscal: true,
          error: 'Envio bloqueado: este cliente está marcado como "Sem Conexão Fiscal" no cadastro.'
        }, { status: 403 })
      }

      if (cli) {
        if (!nomeEmpresa) nomeEmpresa = cli.nome_fantasia || cli.razao_social
        if (!nomeFantasiaEmpresa) nomeFantasiaEmpresa = cli.nome_fantasia
        if (!razaoSocialEmpresa) razaoSocialEmpresa = cli.razao_social
        if (!cnpjEmpresa) cnpjEmpresa = cli.cnpj

        usarContabEfetivo = typeof usar_contabilidade === 'boolean' ? usar_contabilidade : (cli.fechamento_usar_contabilidade ?? true)
        usarPropriosEfetivo = typeof usar_proprios === 'boolean' ? usar_proprios : (cli.fechamento_usar_proprios ?? false)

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
        let teveProprioResolvido = false
        if (usar_cadastrados || !numeroInformado) {
          const resolvidos = resolverDestinatariosFechamento({
            cliente: {
              ...cli,
              fechamento_usar_contabilidade: usarContabEfetivo,
              fechamento_usar_proprios: usarPropriosEfetivo,
            },
            contabilidade: contab,
          })
          for (const w of resolvidos.whatsappsUnicos) {
            if (w.origem === 'cliente') teveProprioResolvido = true
            adicionarAlvoSeUnico({
              nome: w.nome,
              whatsapp: w.whatsapp,
              tipo: w.origem === 'contabilidade' ? 'contabilidade' : 'cliente'
            })
          }
        }

        // Se marcou Contatos Próprios / Diferentes sem lista estruturada e sem número digitado, ou não encontrou nenhum outro alvo, usa WhatsApp do cliente
        if (cli.whatsapp && !numeroInformado && ((usarPropriosEfetivo && !teveProprioResolvido) || alvosEnvio.length === 0)) {
          const fallbackNum = normalizarWhatsappFechamento(cli.whatsapp)
          if (fallbackNum) {
            adicionarAlvoSeUnico({
              nome: cli.nome_contato || nomeEmpresa || 'Responsável',
              whatsapp: fallbackNum,
              tipo: 'cliente'
            })
          }
        }
      }
    }

    // Se há número informado no painel e (Contatos Próprios está ativo OU Contabilidade não está ativa OU não veio flag), inclui sem duplicar
    const incluirManualPainel = typeof usar_proprios !== 'boolean' || usarPropriosEfetivo || !usarContabEfetivo
    if (numeroInformado && incluirManualPainel) {
      adicionarAlvoSeUnico({
        nome: nomeEmpresa || 'Responsável',
        whatsapp: numeroInformado,
        tipo: usarPropriosEfetivo ? 'cliente' : 'contabilidade'
      }, true)
    }

    if (alvosEnvio.length === 0) {
      return NextResponse.json({
        error: 'Nenhum número de WhatsApp válido foi informado nem encontrado nas configurações da Contabilidade/Cliente.'
      }, { status: 400 })
    }

    // Bloqueio anti-duplicidade (últimas 24 horas): cancela envio para números que já receberam este fechamento recentemente
    const enviadosUltimas24h = await carregarFechamentosEnviados24h({
      supabase,
      clienteId: cliente_id || null,
      porCliente: false
    })

    const alvosPermitidos: typeof alvosEnvio = []
    const canceladosDuplicidade: Array<{ nome: string; whatsapp: string; ultimo_envio_em: string }> = []

    for (const alvo of alvosEnvio) {
      const ultimoEnvio = encontrarEnvio24hParaNumero(enviadosUltimas24h, alvo.whatsapp)
      if (ultimoEnvio) {
        canceladosDuplicidade.push({
          nome: alvo.nome,
          whatsapp: alvo.whatsapp,
          ultimo_envio_em: ultimoEnvio
        })
      } else {
        alvosPermitidos.push(alvo)
      }
    }

    if (alvosPermitidos.length === 0) {
      const resumoCancelados = canceladosDuplicidade
        .map(c => {
          const dtFmt = new Date(c.ultimo_envio_em).toLocaleString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
          })
          return `${c.nome} (${c.whatsapp}, enviado em ${dtFmt})`
        })
        .join(', ')

      return NextResponse.json({
        success: false,
        cancelado_duplicidade: true,
        error: `Envio cancelado para evitar duplicidade: já houve envio de fechamento nas últimas 24 horas para ${resumoCancelados}.`,
        cancelados_duplicidade: canceladosDuplicidade
      }, { status: 409 })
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

    // Garante o arquivo .ZIP (recebido do navegador com todos os PDFs/CSVs + XMLs, ou gerado no servidor como fallback)
    const compChave = competencia || new Date().toISOString().slice(0, 7)
    if (!zipBuffer && cliente_id) {
      try {
        const zipServer = await gerarZipFechamentoServer({
          clienteId: cliente_id,
          competencia: compChave,
          nomeEmpresa: nomeEmpresa || 'Empresa',
          nomeFantasia: nomeFantasiaEmpresa,
          razaoSocial: razaoSocialEmpresa,
          cnpjEmpresa,
        })
        if (zipServer) {
          zipBuffer = zipServer.zipBuffer
          zipFilename = zipServer.filename
        }
      } catch (errZip: any) {
        console.warn('Falha ao gerar ZIP no servidor para envio manual WhatsApp:', errZip?.message)
      }
    }

    let zipSignedUrl: string | null = null
    if (zipBuffer && cliente_id) {
      if (!zipFilename) {
        zipFilename = gerarNomeZipFechamento({
          nomeFantasia: nomeFantasiaEmpresa,
          razaoSocial: razaoSocialEmpresa || nomeEmpresa,
          cnpj: cnpjEmpresa,
          competencia: compChave,
        })
      }
      zipSignedUrl = await salvarZipFechamentoStorage({
        clienteId: cliente_id,
        competencia: compChave,
        zipBuffer,
        filename: zipFilename,
      })
    }

    const zipSizeMb = zipBuffer ? (zipBuffer.length / (1024 * 1024)).toFixed(2) : null

    for (const alvo of alvosPermitidos) {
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
        zipSizeMb ? `• *Tamanho do Pacote ZIP:* ${zipSizeMb} MB` : null,
        ``,
        `✅ *Status:* Todos os documentos foram auditados, organizados por modalidade sem pastas vazias e empacotados em conformidade contábil.`,
        zipBuffer ? `\n📎 *Arquivo ZIP completo enviado logo em seguida na próxima mensagem!*` : null,
        zipSignedUrl ? `🔗 *Link direto para download (7 dias):*\n${zipSignedUrl}` : null,
        ``,
        `━━━━━━━━━━━━━━━━━━━━━━━━`,
        `_HubFiscal é um produto Paratech Soluções 🤝 Tecnologia e parceria para manter sua empresa sempre protegida._`
      ].filter(Boolean).join('\n')

      try {
        // Mensagem 1: Resumo contábil + Logo oficial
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

        // Mensagem 2: Envio do arquivo .ZIP real do fechamento como documento no WhatsApp
        let zipAnexadoMsg = ''
        if (zipBuffer && zipFilename) {
          const usarBase64 = zipBuffer.length <= 28 * 1024 * 1024
          try {
            await sendWhatsAppDocument({
              to: alvo.whatsapp,
              fileBuffer: usarBase64 ? zipBuffer : undefined,
              fileUrl: !usarBase64 ? (zipSignedUrl || undefined) : undefined,
              fileName: zipFilename,
              mimetype: 'application/zip',
              caption: `📦 Pacote ZIP Fiscal Completo — ${nomeEmpresa || 'Empresa'} (${compFormatada})`,
              remetente: 'Administrador (Manual)',
              destinatarioTipo: alvo.tipo,
              destinatarioNome: alvo.nome || nomeEmpresa || 'Destinatário',
              motivo: `Anexo ZIP Fechamento (${compFormatada})`,
              modelo: 'Fechamento Fiscal Completo (ZIP)',
              clienteId: cliente_id || undefined,
            })
            zipAnexadoMsg = ' + ZIP anexado'
          } catch (errDoc: any) {
            // Fallback por URL caso base64 falhe por tamanho
            if (zipSignedUrl && usarBase64) {
              try {
                await sendWhatsAppDocument({
                  to: alvo.whatsapp,
                  fileUrl: zipSignedUrl,
                  fileName: zipFilename,
                  mimetype: 'application/zip',
                  caption: `📦 Pacote ZIP Fiscal Completo — ${nomeEmpresa || 'Empresa'} (${compFormatada})`,
                  remetente: 'Administrador (Manual)',
                  destinatarioTipo: alvo.tipo,
                  destinatarioNome: alvo.nome || nomeEmpresa || 'Destinatário',
                  motivo: `Anexo ZIP Fechamento (${compFormatada})`,
                  modelo: 'Fechamento Fiscal Completo (ZIP)',
                  clienteId: cliente_id || undefined,
                })
                zipAnexadoMsg = ' + ZIP anexado'
              } catch (errUrlDoc: any) {
                console.warn('Falha ao enviar ZIP em documento WhatsApp (link já foi na msg 1):', errUrlDoc?.message)
                zipAnexadoMsg = ' (link ZIP enviado; anexo falhou: ' + (errUrlDoc?.message || '') + ')'
              }
            } else {
              console.warn('Falha ao enviar documento ZIP WhatsApp:', errDoc?.message)
              zipAnexadoMsg = ' (link ZIP enviado; anexo falhou)'
            }
          }
        }

        enviados.push(`${alvo.nome} (${alvo.whatsapp}${zipAnexadoMsg})`)
      } catch (errEnv: any) {
        falhas.push(`${alvo.whatsapp}: ${errEnv?.message || 'Erro'}`)
      }
    }

    if (enviados.length === 0) {
      throw new Error(`Falha ao disparar para o(s) destinatário(s): ${falhas.join(' | ')}`)
    }

    const sufixoCancelados = canceladosDuplicidade.length > 0
      ? ` (${canceladosDuplicidade.length} envio(s) cancelado(s) por anti-duplicidade 24h: ${canceladosDuplicidade.map(c => c.whatsapp).join(', ')})`
      : ''

    return NextResponse.json({
      success: true,
      message: (enviados.length === 1
        ? `Fechamento Fiscal enviado com sucesso para ${enviados[0]}!`
        : `Fechamento Fiscal enviado com sucesso para ${enviados.length} destinatário(s): ${enviados.join(', ')}!`) + sufixoCancelados,
      destinatarios: enviados,
      cancelados_duplicidade: canceladosDuplicidade,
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
