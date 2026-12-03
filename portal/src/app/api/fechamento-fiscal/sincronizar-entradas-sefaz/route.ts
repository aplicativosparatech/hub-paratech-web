import { NextResponse } from 'next/server'
import { sincronizarTodasEntradasSefazCompetencia } from '@/utils/sefazDfeSyncHub'

export const maxDuration = 300

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { cliente_id, competencia } = body

    if (!cliente_id || !competencia) {
      return NextResponse.json(
        { error: 'Parâmetros cliente_id e competencia (YYYY-MM) são obrigatórios.' },
        { status: 400 }
      )
    }

    const resultado = await sincronizarTodasEntradasSefazCompetencia({
      clienteId: cliente_id,
      competencia
    })

    return NextResponse.json(resultado)
  } catch (err: any) {
    console.error('Erro ao sincronizar entradas da SEFAZ para o Hub:', err)
    return NextResponse.json(
      {
        success: false,
        error: err?.message || 'Erro interno ao sincronizar notas de entrada da SEFAZ.'
      },
      { status: 500 }
    )
  }
}
