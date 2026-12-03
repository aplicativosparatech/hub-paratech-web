import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'

function renderPaginaExpirada(titulo: string, mensagem: string, status: number) {
  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${titulo} - Hub Paratech</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f1f5f9; color: #0f172a; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px;">
  <div style="max-width: 460px; width: 100%; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px; box-shadow: 0 10px 25px rgba(15,23,42,0.06); text-align: center;">
    <h1 style="margin: 0 0 10px; font-size: 20px; font-weight: 800;">${titulo}</h1>
    <p style="margin: 0 0 20px; font-size: 14px; color: #475569; line-height: 1.5;">${mensagem}</p>
    <a href="https://hub.paratechsolucoes.com.br" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 13px; padding: 10px 18px; border-radius: 10px;">
      Acessar Hub Paratech
    </a>
  </div>
</body>
</html>`
  return new NextResponse(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  })
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ codigo: string }> }
) {
  try {
    const { codigo } = await context.params
    const codigoLimpo = String(codigo || '').trim()

    if (!codigoLimpo || !/^[a-zA-Z0-9_-]{4,32}$/.test(codigoLimpo)) {
      return renderPaginaExpirada(
        'Link inválido',
        'O link de download informado não é válido.',
        404
      )
    }

    const supabase = createAdminClient()
    const { data: registro, error } = await supabase
      .from('integracoes')
      .select('id, is_ativo, credenciais')
      .eq('tipo', 'zip_link_curto')
      .eq('provedor', codigoLimpo)
      .maybeSingle()

    if (error || !registro || registro.is_ativo === false) {
      return renderPaginaExpirada(
        'Link não encontrado',
        'Este pacote de fechamento não está mais disponível. Solicite um novo envio no Hub Paratech.',
        404
      )
    }

    const cred = registro.credenciais || {}
    const storagePath = cred.storage_path as string | undefined
    const filename = (cred.filename as string | undefined) || 'Fechamento_Contabil.zip'
    const expiresAt = cred.expires_at ? new Date(cred.expires_at).getTime() : 0

    if (!storagePath || (expiresAt && Date.now() > expiresAt)) {
      return renderPaginaExpirada(
        'Link expirado',
        'Este link de download tinha validade de 7 dias e já expirou. Gere ou solicite um novo envio pelo Hub Paratech.',
        410
      )
    }

    // Gera URL assinada temporária (5 min) com Content-Disposition forçando download com o nome correto
    const { data: signed } = await supabase.storage
      .from('xmls')
      .createSignedUrl(storagePath, 300, { download: filename })

    if (signed?.signedUrl) {
      return NextResponse.redirect(signed.signedUrl, 307)
    }

    // Fallback por streaming direto caso createSignedUrl falhe
    const { data: fileBlob, error: downErr } = await supabase.storage
      .from('xmls')
      .download(storagePath)

    if (downErr || !fileBlob) {
      return renderPaginaExpirada(
        'Arquivo indisponível',
        'Não foi possível localizar o arquivo ZIP no armazenamento. Solicite um novo envio pelo Hub Paratech.',
        404
      )
    }

    const buffer = Buffer.from(await fileBlob.arrayBuffer())
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename.replace(/"/g, '')}"`,
        'Content-Length': String(buffer.length),
        'Cache-Control': 'private, max-age=300'
      }
    })
  } catch (err: any) {
    console.error('Erro ao resolver link curto do ZIP:', err)
    return renderPaginaExpirada(
      'Erro ao baixar arquivo',
      'Ocorreu uma falha temporária ao preparar seu download. Tente novamente em instantes.',
      500
    )
  }
}
