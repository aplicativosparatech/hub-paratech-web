import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import {
  normalizarWhatsappFechamento,
  parseContatosFechamento,
  resolverContatosContabilidade,
  resolverDestinatariosFechamento,
  ContatoFechamentoContabil
} from '@/utils/fechamentoContatos'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const clienteId = searchParams.get('cliente_id')

    if (!clienteId) {
      return NextResponse.json({ error: 'cliente_id é obrigatório.' }, { status: 400 })
    }

    const supabase = createAdminClient()

    const [agendamentoRes, clienteRes] = await Promise.all([
      supabase
        .from('integracoes')
        .select('*')
        .eq('tipo', 'fechamento_agendamento')
        .eq('provedor', clienteId)
        .maybeSingle(),
      supabase
        .from('clientes')
        .select('id, razao_social, nome_fantasia, nome_contato, whatsapp, email_fiscal, contabilidade_id, fechamento_usar_contabilidade, fechamento_usar_proprios, contatos_fechamento, sem_conexao_fiscal')
        .eq('id', clienteId)
        .maybeSingle()
    ])

    if (agendamentoRes.error) {
      console.error('Erro ao buscar configuração de fechamento:', agendamentoRes.error)
      return NextResponse.json({ error: agendamentoRes.error.message }, { status: 500 })
    }

    const cliente = clienteRes.data
    let contabilidade: any = null
    if (cliente?.contabilidade_id) {
      const { data: contabData } = await supabase
        .from('contabilidades')
        .select('id, razao_social, nome_fantasia, nome_responsavel, whatsapp, email_contato, whatsapp_arquivos_fiscais, email_arquivos_fiscais, receber_arquivos_whatsapp, receber_arquivos_email, admin_permite_envio_whatsapp, admin_permite_envio_email, contatos_fechamento')
        .eq('id', cliente.contabilidade_id)
        .maybeSingle()
      contabilidade = contabData
    }

    const data = agendamentoRes.data
    const contatosContabilidade = contabilidade ? resolverContatosContabilidade(contabilidade) : []
    const contatosProprios = cliente ? parseContatosFechamento(cliente.contatos_fechamento) : []

    const resolvidos = resolverDestinatariosFechamento({
      cliente,
      contabilidade,
      agendamentoCred: data?.credenciais,
      agendamentoAtivo: Boolean(data?.is_ativo)
    })

    const destinatarios_cadastrados = {
      sem_conexao_fiscal: Boolean(cliente?.sem_conexao_fiscal),
      usar_contabilidade: cliente?.fechamento_usar_contabilidade ?? true,
      usar_proprios: cliente?.fechamento_usar_proprios ?? false,
      contabilidade_nome: contabilidade ? (contabilidade.nome_fantasia || contabilidade.razao_social) : null,
      contatos_contabilidade: contatosContabilidade,
      contatos_proprios: contatosProprios,
      whatsapps: resolvidos.whatsappsUnicos,
      emails: resolvidos.emailsUnicos
    }

    if (!data) {
      return NextResponse.json({ config: null, destinatarios_cadastrados })
    }

    return NextResponse.json({
      config: {
        is_ativo: Boolean(data.is_ativo),
        dia_mes: data.credenciais?.dia_mes || '5',
        whatsapp: data.credenciais?.whatsapp || '',
        email: data.credenciais?.email || '',
        disparar_whatsapp_ao_gerar: Boolean(data.credenciais?.disparar_whatsapp_ao_gerar),
        disparar_email_ao_gerar: Boolean(data.credenciais?.disparar_email_ao_gerar),
        relatorios: data.credenciais?.relatorios || {}
      },
      destinatarios_cadastrados
    })

  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const {
      cliente_id,
      is_ativo,
      dia_mes,
      whatsapp,
      email,
      disparar_whatsapp_ao_gerar,
      disparar_email_ao_gerar,
      relatorios,
      fechamento_usar_contabilidade,
      fechamento_usar_proprios,
      contatos_fechamento
    } = body

    if (!cliente_id) {
      return NextResponse.json({ error: 'cliente_id é obrigatório.' }, { status: 400 })
    }

    const supabase = createAdminClient()

    const wppClean = normalizarWhatsappFechamento(whatsapp)
    const emailClean = String(email || '').trim().toLowerCase()
    const diaNum = Math.min(Math.max(parseInt(String(dia_mes || '5'), 10) || 5, 1), 31)

    // 1. Busca o agendamento e os dados atuais do cliente/contabilidade para propagação bidirecional
    const [existenteRes, clienteRes] = await Promise.all([
      supabase
        .from('integracoes')
        .select('id')
        .eq('tipo', 'fechamento_agendamento')
        .eq('provedor', cliente_id)
        .maybeSingle(),
      supabase
        .from('clientes')
        .select('id, nome_contato, nome_fantasia, razao_social, contabilidade_id, fechamento_usar_contabilidade, fechamento_usar_proprios, contatos_fechamento')
        .eq('id', cliente_id)
        .maybeSingle()
    ])

    const payloadIntegracao = {
      tipo: 'fechamento_agendamento',
      provedor: cliente_id,
      is_ativo: Boolean(is_ativo),
      credenciais: {
        cliente_id,
        dia_mes: String(diaNum),
        whatsapp: String(whatsapp || '').replace(/\D/g, ''),
        email: emailClean,
        disparar_whatsapp_ao_gerar: Boolean(disparar_whatsapp_ao_gerar),
        disparar_email_ao_gerar: Boolean(disparar_email_ao_gerar),
        relatorios: relatorios || {},
        updated_at: new Date().toISOString()
      },
      updated_at: new Date().toISOString()
    }

    if (existenteRes.data?.id) {
      const { error: errUpdate } = await supabase
        .from('integracoes')
        .update(payloadIntegracao)
        .eq('id', existenteRes.data.id)
      if (errUpdate) throw errUpdate
    } else {
      const { error: errInsert } = await supabase
        .from('integracoes')
        .insert(payloadIntegracao)
      if (errInsert) throw errInsert
    }

    // 2. Propagação Bidirecional: Dashboard -> Cadastro do Cliente (`clientes`)
    const clienteAtual = clienteRes.data
    if (clienteAtual) {
      let listaContatosProp: ContatoFechamentoContabil[] = Array.isArray(contatos_fechamento)
        ? parseContatosFechamento(contatos_fechamento)
        : parseContatosFechamento(clienteAtual.contatos_fechamento)

      let usarContab = typeof fechamento_usar_contabilidade === 'boolean'
        ? fechamento_usar_contabilidade
        : (clienteAtual.fechamento_usar_contabilidade ?? true)

      let usarProp = typeof fechamento_usar_proprios === 'boolean'
        ? fechamento_usar_proprios
        : (clienteAtual.fechamento_usar_proprios ?? false)

      // Se foi informado WhatsApp ou E-mail rápido no painel do Dashboard, garante propagação para o cadastro do cliente
      if ((wppClean || (emailClean && emailClean.includes('@'))) && !Array.isArray(contatos_fechamento)) {
        // Verifica se este contato já não é idêntico a algum contato da contabilidade vinculada
        let pertenceAContabilidade = false
        if (clienteAtual.contabilidade_id && usarContab) {
          const { data: contabData } = await supabase
            .from('contabilidades')
            .select('*')
            .eq('id', clienteAtual.contabilidade_id)
            .maybeSingle()
          if (contabData) {
            const contatosContab = resolverContatosContabilidade(contabData)
            pertenceAContabilidade = contatosContab.some(
              cc =>
                (!wppClean || cc.whatsapp === wppClean) &&
                (!emailClean || cc.email === emailClean)
            )
          }
        }

        if (!pertenceAContabilidade) {
          usarProp = true
          // Atualiza o primeiro contato próprio criado via painel (ou cria um novo se não houver)
          const idxPainel = listaContatosProp.findIndex(c => c.id.startsWith('cf_ag_') || c.id.startsWith('cf_dash_'))
          const nomePadrao = clienteAtual.nome_contato || clienteAtual.nome_fantasia || clienteAtual.razao_social || 'Responsável Fechamento'

          if (idxPainel >= 0) {
            listaContatosProp[idxPainel] = {
              ...listaContatosProp[idxPainel],
              whatsapp: wppClean || listaContatosProp[idxPainel].whatsapp,
              email: emailClean || listaContatosProp[idxPainel].email,
              dia_envio: diaNum
            }
          } else {
            const jaExisteMesmo = listaContatosProp.some(
              c =>
                (wppClean && c.whatsapp === wppClean) ||
                (emailClean && emailClean.includes('@') && c.email === emailClean)
            )
            if (!jaExisteMesmo) {
              listaContatosProp.push({
                id: `cf_dash_${cliente_id.slice(0, 8)}`,
                nome: nomePadrao,
                whatsapp: wppClean,
                email: emailClean,
                dia_envio: diaNum
              })
            }
          }
        }
      }

      const { error: errCliUpdate } = await supabase
        .from('clientes')
        .update({
          fechamento_usar_contabilidade: usarContab,
          fechamento_usar_proprios: usarProp,
          contatos_fechamento: listaContatosProp
        })
        .eq('id', cliente_id)

      if (errCliUpdate) {
        console.warn('Aviso ao propagar fechamento para cadastro do cliente:', errCliUpdate.message)
      }
    }

    return NextResponse.json({
      success: true,
      message: is_ativo
        ? `Padrão salvo e sincronizado! Fechamento automático todo dia ${diaNum} às 09:00.`
        : 'Padrão salvo e sincronizado com o cadastro do cliente.'
    })

  } catch (err: any) {
    console.error('Erro ao salvar agendamento de fechamento:', err)
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
