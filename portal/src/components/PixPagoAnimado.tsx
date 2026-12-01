'use client'

import { CheckCircle2, Sparkles, ShieldCheck } from 'lucide-react'

interface PixPagoAnimadoProps {
  valorPago: number
  valorOriginal?: number
  valorMulta?: number
  valorJuros?: number
  dataPagamento?: string | null
  dataVencimento?: string | null
  competencia?: string | null
  provedor?: string | null
  isTeste?: boolean
}

const CONFETTI_PARTICLES = [
  { left: '8%', delay: '0s', color: '#10b981', size: 8, rot: '12deg' },
  { left: '16%', delay: '0.15s', color: '#3b82f6', size: 7, rot: '-25deg' },
  { left: '24%', delay: '0.08s', color: '#f59e0b', size: 9, rot: '40deg' },
  { left: '33%', delay: '0.22s', color: '#06b6d4', size: 6, rot: '-15deg' },
  { left: '42%', delay: '0.05s', color: '#10b981', size: 8, rot: '28deg' },
  { left: '53%', delay: '0.18s', color: '#2563eb', size: 7, rot: '-35deg' },
  { left: '64%', delay: '0.1s', color: '#34d399', size: 9, rot: '18deg' },
  { left: '74%', delay: '0.25s', color: '#f59e0b', size: 7, rot: '-20deg' },
  { left: '84%', delay: '0.12s', color: '#3b82f6', size: 8, rot: '32deg' },
  { left: '92%', delay: '0.2s', color: '#10b981', size: 6, rot: '-40deg' },
]

function fmtBrl(v: number) {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export default function PixPagoAnimado({
  valorPago,
  valorOriginal,
  valorMulta = 0,
  valorJuros = 0,
  dataPagamento,
  dataVencimento,
  competencia,
  provedor,
  isTeste = false,
}: PixPagoAnimadoProps) {
  const orig = Number(valorOriginal ?? valorPago ?? 0)
  const encargos = Math.max(
    Math.round((Number(valorMulta) + Number(valorJuros)) * 100) / 100,
    Math.max(0, Math.round((Number(valorPago) - orig) * 100) / 100)
  )

  const pagoEmFormatado = dataPagamento
    ? new Date(dataPagamento).toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null

  return (
    <div className="relative overflow-hidden bg-gradient-to-br from-emerald-50 via-white to-teal-50 rounded-2xl p-6 sm:p-7 border-2 border-emerald-400 text-center shadow-xl shadow-emerald-500/15 animate-in zoom-in-95 fade-in duration-500">
      <style jsx>{`
        @keyframes pixBurst {
          0% {
            transform: translateY(20px) scale(0.4) rotate(0deg);
            opacity: 0;
          }
          20% {
            opacity: 1;
          }
          100% {
            transform: translateY(-90px) scale(1.1) rotate(220deg);
            opacity: 0;
          }
        }
        @keyframes pixPopIn {
          0% {
            transform: scale(0.35);
            opacity: 0;
          }
          60% {
            transform: scale(1.12);
            opacity: 1;
          }
          100% {
            transform: scale(1);
            opacity: 1;
          }
        }
        .pix-confetti {
          animation: pixBurst 2.4s cubic-bezier(0.16, 1, 0.3, 1) infinite;
        }
        .pix-pop-in {
          animation: pixPopIn 0.65s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
        }
      `}</style>

      {/* Partículas celebratórias */}
      <div className="pointer-events-none absolute inset-x-0 bottom-4 h-28 overflow-hidden" aria-hidden="true">
        {CONFETTI_PARTICLES.map((p, idx) => (
          <span
            key={idx}
            className="pix-confetti absolute rounded-sm"
            style={{
              left: p.left,
              bottom: '0px',
              width: `${p.size}px`,
              height: `${p.size}px`,
              backgroundColor: p.color,
              animationDelay: p.delay,
              transform: `rotate(${p.rot})`,
            }}
          />
        ))}
      </div>

      {/* Ícone central com ondas pulsantes */}
      <div className="relative flex items-center justify-center w-24 h-24 mx-auto mb-4">
        <span className="absolute inset-0 rounded-full bg-emerald-400/30 animate-ping" />
        <span className="absolute inset-2 rounded-full bg-emerald-300/40 animate-pulse" />
        <div className="pix-pop-in relative w-16 h-16 bg-emerald-600 text-white rounded-full flex items-center justify-center shadow-lg shadow-emerald-600/35">
          <CheckCircle2 size={38} strokeWidth={2.4} />
        </div>
      </div>

      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold mb-2">
        <Sparkles size={13} />
        <span>{isTeste ? 'WEBHOOK & PIX VALIDADOS COM SUCESSO' : 'PAGAMENTO RECEBIDO E CONFIRMADO'}</span>
      </div>

      <h3 className="text-2xl font-extrabold text-emerald-950 tracking-tight">
        {isTeste ? 'Teste Pix R$ 0,10 Confirmado!' : 'Pix Confirmado com Sucesso!'}
      </h3>
      <p className="text-sm text-emerald-800 mt-1 max-w-md mx-auto">
        {isTeste
          ? 'O webhook processou a baixa, atualizou o painel em tempo real e disparou os avisos no WhatsApp.'
          : 'Seu pagamento já foi reconhecido em nosso sistema. O seu acesso e licença estão 100% liberados!'}
      </p>

      {/* Resumo Financeiro da Quitação */}
      <div className="relative z-10 mt-5 bg-white/90 backdrop-blur-xs rounded-xl border border-emerald-200 p-4 text-left grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
        <div>
          <span className="text-slate-400 block">Valor Pago</span>
          <strong className="text-emerald-700 text-sm font-extrabold">{fmtBrl(valorPago)}</strong>
        </div>
        <div>
          <span className="text-slate-400 block">Valor Original</span>
          <strong className="text-slate-800 font-bold">{fmtBrl(orig)}</strong>
        </div>
        <div>
          <span className="text-slate-400 block">Juros / Multa</span>
          <strong className={encargos > 0 ? 'text-amber-600 font-bold' : 'text-slate-600 font-semibold'}>
            {encargos > 0 ? `+ ${fmtBrl(encargos)}` : 'Sem acréscimos'}
          </strong>
        </div>
        {competencia && (
          <div>
            <span className="text-slate-400 block">Referência</span>
            <strong className="text-slate-800 font-semibold">{competencia}</strong>
          </div>
        )}
        {dataVencimento && (
          <div>
            <span className="text-slate-400 block">Vencimento</span>
            <strong className="text-slate-800 font-semibold">{dataVencimento}</strong>
          </div>
        )}
        {pagoEmFormatado && (
          <div>
            <span className="text-slate-400 block">Pago em (Brasília)</span>
            <strong className="text-emerald-800 font-semibold">{pagoEmFormatado}</strong>
          </div>
        )}
      </div>

      {provedor && (
        <div className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
          <ShieldCheck size={13} />
          <span>Processado automaticamente via {provedor}</span>
        </div>
      )}
    </div>
  )
}
