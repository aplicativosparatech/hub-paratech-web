import { NextResponse } from 'next/server'
import { importarChavesDfeParaHub } from '@/utils/sefazDfeSyncHub'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { cliente_id, chave, chaves } = body

    if (!cliente_id) {
      return NextResponse.json({ error: 'Parâmetro cliente_id é obrigatório.' }, { status: 400 })
    }

    const listaChaves: string[] = []
    if (Array.isArray(chaves)) {
      listaChaves.push(...chaves)
    } else if (chave) {
      listaChaves.push(chave)
    }

    if (listaChaves.length === 0) {
      return NextResponse.json({ error: 'Nenhuma chave fornecida para importação ao Hub.' }, { status: 400 })
    }

    const resultado = await importarChavesDfeParaHub({
      clienteId: cliente_id,
      chaves: listaChaves
    })

    return NextResponse.json(resultado)
  } catch (err: any) {
    if (err?.message === 'Empresa cliente não encontrada.') {
      return NextResponse.json({ error: err.message }, { status: 404 })
    }
    console.error('Erro na rota trazer-para-hub:', err)
    return NextResponse.json({
      success: false,
      error: 'Falha ao trazer XMLs para o Hub: ' + (err.message || '')
    }, { status: 500 })
  }
}
