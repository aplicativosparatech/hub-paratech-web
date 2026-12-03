import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { sendEmail } from '@/utils/email'
import { resolverDestinatariosFechamento } from '@/utils/fechamentoContatos'
import { gerarZipFechamentoServer, salvarZipFechamentoStorage } from '@/utils/fechamentoZipServer'
import { gerarNomeZipFechamento } from '@/utils/fechamentoNome'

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
        email: String(form.get('email') || '').trim(),
        usar_cadastrados: String(form.get('usar_cadastrados') || '') === 'true',
        usar_contabilidade: form.has('usar_contabilidade') ? String(form.get('usar_contabilidade')) === 'true' : undefined,
        usar_proprios: form.has('usar_proprios') ? String(form.get('usar_proprios')) === 'true' : undefined,
        resumo: safeJson(form.get('resumo_json')),
        empresa: safeJson(form.get('empresa_json')),
      }
    } else {
      body = await request.json()
    }

    const { cliente_id, competencia, email, usar_cadastrados, usar_contabilidade, usar_proprios, resumo, empresa } = body

    if (!cliente_id && !empresa) {
      return NextResponse.json({ error: 'Identificação da empresa é obrigatória.' }, { status: 400 })
    }

    const supabase = createAdminClient()

    let nomeEmpresa = empresa?.nome_fantasia || empresa?.razao_social
    let nomeFantasiaEmpresa = empresa?.nome_fantasia || null
    let razaoSocialEmpresa = empresa?.razao_social || null
    let cnpjEmpresa = empresa?.cnpj
    const emailInformado = (email || '').trim().toLowerCase()

    const alvosEmail: Array<{ nome: string; email: string }> = []
    const emailsVistos = new Set<string>()
    let usarContabEfetivo = typeof usar_contabilidade === 'boolean' ? usar_contabilidade : true
    let usarPropriosEfetivo = typeof usar_proprios === 'boolean' ? usar_proprios : false

    if (cliente_id) {
      const { data: cli } = await supabase
        .from('clientes')
        .select('id, razao_social, nome_fantasia, nome_contato, cnpj, email_fiscal, contabilidade_id, fechamento_usar_contabilidade, fechamento_usar_proprios, contatos_fechamento, sem_conexao_fiscal')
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

        // Resolve via cadastro da Contabilidade e/ou contatos próprios do Cliente
        let teveProprioEmailResolvido = false
        if (usar_cadastrados || !emailInformado) {
          const resolvidos = resolverDestinatariosFechamento({
            cliente: {
              ...cli,
              fechamento_usar_contabilidade: usarContabEfetivo,
              fechamento_usar_proprios: usarPropriosEfetivo,
            },
            contabilidade: contab,
          })
          for (const em of resolvidos.emailsUnicos) {
            if (em.origem === 'cliente') teveProprioEmailResolvido = true
            if (em.email && em.email.includes('@') && !emailsVistos.has(em.email)) {
              emailsVistos.add(em.email)
              alvosEmail.push({ nome: em.nome, email: em.email })
            }
          }
        }

        // Fallback para e-mail fiscal do cliente se marcou próprios sem contatos próprios ou se nada encontrado
        if (cli.email_fiscal && cli.email_fiscal.includes('@') && !emailInformado && ((usarPropriosEfetivo && !teveProprioEmailResolvido) || alvosEmail.length === 0)) {
          const fallbackEmail = cli.email_fiscal.trim().toLowerCase()
          if (!emailsVistos.has(fallbackEmail)) {
            emailsVistos.add(fallbackEmail)
            alvosEmail.push({ nome: cli.nome_contato || nomeEmpresa || 'Responsável', email: fallbackEmail })
          }
        }
      }
    }

    // Se o administrador informou manualmente um e-mail no campo, inclui sem duplicar quando Contatos Próprios está ativo
    const incluirEmailManualPainel = typeof usar_proprios !== 'boolean' || usarPropriosEfetivo || !usarContabEfetivo
    if (emailInformado && emailInformado.includes('@') && incluirEmailManualPainel && !emailsVistos.has(emailInformado)) {
      emailsVistos.add(emailInformado)
      alvosEmail.unshift({ nome: nomeEmpresa || 'Responsável', email: emailInformado })
    }

    if (alvosEmail.length === 0) {
      return NextResponse.json({
        error: 'Nenhum endereço de e-mail de destino válido foi encontrado nas configurações da Contabilidade/Cliente.'
      }, { status: 400 })
    }

    // 2. Formata a competência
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

    // Prepara pacote ZIP (recebido ou gerado no servidor) para anexar e gerar link reserva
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
        console.warn('Falha ao gerar ZIP no servidor para envio de e-mail:', errZip?.message)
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

    const emailAttachments =
      zipBuffer && zipFilename && zipBuffer.length <= 25 * 1024 * 1024
        ? [{ filename: zipFilename, content: zipBuffer.toString('base64') }]
        : undefined

    // 3. Monta métricas
    const det = resumo?.detalhes || {}
    const nfeEnt = det.nfeEntrada || { qtd: 0, valor: 0 }
    const nfseEnt = det.nfseEntrada || { qtd: 0, valor: 0 }
    const nfeSai = det.nfeSaida || { qtd: 0, valor: 0 }
    const nfceSai = det.nfceSaida || { qtd: 0, valor: 0 }
    const nfseSai = det.nfseSaida || { qtd: 0, valor: 0 }
    const monof = det.monofasicos || { qtd: 0, valor: 0 }

    const totalXmls = resumo?.totalXmls ?? (nfeEnt.qtd + nfseEnt.qtd + nfeSai.qtd + nfceSai.qtd + nfseSai.qtd)
    const valorMovimentado = resumo?.valorTotal ?? (nfeSai.valor + nfceSai.valor + nfseSai.valor + nfeEnt.valor)
    const tamanhoMb = resumo?.tamanhoMb || '0.00'

    // 4. Constrói template HTML responsivo corporativo de alto padrão
    const html = `
    <!DOCTYPE html>
    <html lang="pt-BR">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Fechamento Fiscal - ${nomeEmpresa}</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; color: #1e293b; margin: 0; padding: 24px; }
        .wrapper { max-width: 620px; margin: 0 auto; background: #ffffff; border-radius: 20px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.05); }
        .header { background: linear-gradient(135deg, #1e1b4b 0%, #312e81 40%, #4338ca 100%); color: #ffffff; padding: 36px 28px; text-align: left; }
        .tag-pill { display: inline-block; background: rgba(255, 255, 255, 0.15); border: 1px solid rgba(255, 255, 255, 0.25); color: #c7d2fe; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; padding: 4px 10px; border-radius: 9999px; margin-bottom: 12px; }
        .header h1 { margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px; }
        .header p { margin: 6px 0 0; font-size: 14px; color: #e0e7ff; }
        .body-content { padding: 32px 28px; }
        .company-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; padding: 18px 20px; margin-bottom: 24px; }
        .company-title { font-size: 16px; font-weight: 800; color: #0f172a; margin-bottom: 4px; }
        .company-cnpj { font-size: 13px; color: #64748b; font-family: monospace; font-weight: 600; }
        .section-title { font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #475569; margin: 24px 0 12px; display: flex; align-items: center; }
        .grid-cards { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 24px; }
        .stat-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; }
        .stat-card.highlight { background: #f5f3ff; border-color: #ddd6fe; }
        .stat-label { font-size: 11px; font-weight: 700; text-transform: uppercase; color: #64748b; margin-bottom: 4px; }
        .stat-val { font-size: 18px; font-weight: 800; color: #0f172a; }
        .stat-val.primary { color: #4338ca; }
        .table-docs { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 24px; }
        .table-docs th { text-align: left; padding: 10px 12px; background: #f8fafc; border-bottom: 2px solid #e2e8f0; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; color: #64748b; }
        .table-docs td { padding: 10px 12px; border-bottom: 1px solid #f1f5f9; color: #334155; }
        .table-docs td.qty { text-align: center; font-weight: 700; }
        .table-docs td.val { text-align: right; font-weight: 700; color: #0f172a; }
        .clean-assurance { background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 12px; padding: 16px; margin-bottom: 24px; display: flex; align-items: flex-start; gap: 12px; }
        .clean-text { font-size: 12px; color: #065f46; line-height: 1.5; }
        .clean-text strong { color: #047857; }
        .footer { background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 24px 28px; text-align: center; font-size: 12px; color: #94a3b8; }
      </style>
    </head>
    <body>
      <div class="wrapper">
        <div class="header">
          <div class="tag-pill">Fechamento Fiscal Mensal</div>
          <h1>${nomeEmpresa}</h1>
          <p>Competência Apurada: <strong>${compFormatada}</strong></p>
        </div>

        <div class="body-content">
          <div class="company-box">
            <div class="company-title">${nomeEmpresa}</div>
            <div class="company-cnpj">CNPJ: ${cnpjEmpresa || 'Não informado'}</div>
          </div>

          <div class="grid-cards">
            <div class="stat-card highlight">
              <div class="stat-label">Movimentação Total</div>
              <div class="stat-val primary">${formatCurrency(valorMovimentado)}</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Total de XMLs Auditados</div>
              <div class="stat-val">${totalXmls} <span style="font-size: 12px; font-weight: 500; color: #64748b;">(${tamanhoMb} MB)</span></div>
            </div>
          </div>

          <div class="section-title">Detalhamento dos Documentos da Competência</div>
          <table class="table-docs">
            <thead>
              <tr>
                <th>Operação / Modalidade</th>
                <th style="text-align: center;">Qtd</th>
                <th style="text-align: right;">Total Apurado</th>
              </tr>
            </thead>
            <tbody>
              ${nfeSai.qtd > 0 ? `
              <tr>
                <td><strong>NF-e Vendas Mercantis</strong> (Mod. 55)</td>
                <td class="qty">${nfeSai.qtd}</td>
                <td class="val">${formatCurrency(nfeSai.valor)}</td>
              </tr>` : ''}
              ${nfceSai.qtd > 0 ? `
              <tr>
                <td><strong>NFC-e Vendas Consumidor</strong> (Mod. 65)</td>
                <td class="qty">${nfceSai.qtd}</td>
                <td class="val">${formatCurrency(nfceSai.valor)}</td>
              </tr>` : ''}
              ${nfseSai.qtd > 0 ? `
              <tr>
                <td><strong>NFS-e Serviços Prestados</strong></td>
                <td class="qty">${nfseSai.qtd}</td>
                <td class="val">${formatCurrency(nfseSai.valor)}</td>
              </tr>` : ''}
              ${nfeEnt.qtd > 0 ? `
              <tr>
                <td><strong>NF-e Compras / Entradas</strong> (Mod. 55)</td>
                <td class="qty">${nfeEnt.qtd}</td>
                <td class="val">${formatCurrency(nfeEnt.valor)}</td>
              </tr>` : ''}
              ${nfseEnt.qtd > 0 ? `
              <tr>
                <td><strong>NFS-e Serviços Tomados</strong></td>
                <td class="qty">${nfseEnt.qtd}</td>
                <td class="val">${formatCurrency(nfseEnt.valor)}</td>
              </tr>` : ''}
              ${monof.qtd > 0 ? `
              <tr style="background: #faf5ff;">
                <td><strong style="color: #6b21a8;">Produtos Monofásicos PIS/COFINS</strong> (Segregação)</td>
                <td class="qty" style="color: #6b21a8;">${monof.qtd}</td>
                <td class="val" style="color: #6b21a8;">${formatCurrency(monof.valor)}</td>
              </tr>` : ''}
            </tbody>
          </table>

          <div class="clean-assurance">
            <div class="clean-text">
              <strong>✓ Garantia de Conformidade Contábil:</strong> Todos os arquivos XML foram auditados, validados contra a SEFAZ e organizados rigorosamente por pasta de modalidade, sem pastas vazias, garantindo integridade imediata para importação no sistema contábil (Domínio, Alterdata, Fortes, Questor, etc.).
            </div>
          </div>
          ${zipSignedUrl ? `
          <div style="margin-top: 20px; text-align: center;">
            <a href="${zipSignedUrl}" style="display: inline-block; background: #4338ca; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 13px; padding: 12px 22px; border-radius: 10px;">
              📥 Clique aqui para baixar o Pacote ZIP (${zipFilename || 'Fechamento.zip'})
            </a>
          </div>` : ''}
        </div>

        <div class="footer">
          Este fechamento foi gerado e transmitido automaticamente através da plataforma <strong>Hub Paratech</strong>.<br>
          Em caso de dúvidas fiscais ou solicitação de novos relatórios, consulte o painel do cliente.
        </div>
      </div>
    </body>
    </html>
    `

    const subject = `📦 Fechamento Fiscal (${compFormatada}) - ${nomeEmpresa}`

    const enviados: string[] = []
    const falhas: string[] = []
    const resultadosApi: any[] = []

    for (const alvo of alvosEmail) {
      try {
        const res = await sendEmail({
          to: alvo.email,
          subject,
          html,
          attachments: emailAttachments,
        })
        enviados.push(`${alvo.nome} (${alvo.email})`)
        resultadosApi.push(res)
      } catch (errMail: any) {
        falhas.push(`${alvo.email}: ${errMail?.message || 'Erro'}`)
      }
    }

    if (enviados.length === 0) {
      throw new Error(`Falha no disparo de e-mail: ${falhas.join(' | ')}`)
    }

    return NextResponse.json({
      success: true,
      message: enviados.length === 1
        ? `Fechamento Fiscal enviado com sucesso para ${enviados[0]}!`
        : `Fechamento Fiscal enviado com sucesso para ${enviados.length} destinatário(s): ${enviados.join(', ')}!`,
      destinatarios: enviados,
      falhas,
      detalhes: resultadosApi
    })

  } catch (err: any) {
    console.error('Erro ao enviar fechamento via E-mail (Resend):', err)
    return NextResponse.json({
      success: false,
      error: err.message || 'Falha ao comunicar com a API do Resend.'
    }, { status: 500 })
  }
}
