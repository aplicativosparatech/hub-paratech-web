'use client'

import { useEffect, useRef } from 'react'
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    // 1. Som sutil de confirmação (Web Audio API, sem depender de arquivos externos)
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext
      if (AudioCtx) {
        const ctx = new AudioCtx()
        const notes = [523.25, 659.25, 783.99, 1046.5] // Dó5 - Mi5 - Sol5 - Dó6
        notes.forEach((freq, idx) => {
          const osc = ctx.createOscillator()
          const gain = ctx.createGain()
          osc.type = 'triangle'
          osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.08)
          gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.08)
          gain.gain.exponentialRampToValueAtTime(0.11, ctx.currentTime + idx * 0.08 + 0.02)
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.08 + 0.35)
          osc.connect(gain)
          gain.connect(ctx.destination)
          osc.start(ctx.currentTime + idx * 0.08)
          osc.stop(ctx.currentTime + idx * 0.08 + 0.38)
        })
      }
    } catch {
      // Ignora caso navegador bloqueie áudio automático
    }

    // 2. Explosão celebratória de confetes em Canvas HTML5
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let animId = 0
    const dpr = window.devicePixelRatio || 1
    const rect = canvas.getBoundingClientRect()
    canvas.width = Math.max(rect.width * dpr, 300)
    canvas.height = Math.max(rect.height * dpr, 320)
    ctx.scale(dpr, dpr)

    const width = rect.width || 300
    const height = rect.height || 320
    const colors = ['#10b981', '#34d399', '#3b82f6', '#06b6d4', '#f59e0b', '#fbbf24', '#ec4899']

    interface Particle {
      x: number
      y: number
      vx: number
      vy: number
      w: number
      h: number
      color: string
      rot: number
      vRot: number
      life: number
    }

    const particles: Particle[] = []
    const spawnBurst = (cx: number, cy: number, count: number) => {
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2
        const speed = 2.5 + Math.random() * 6.5
        particles.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 3.2,
          w: 5 + Math.random() * 6,
          h: 4 + Math.random() * 5,
          color: colors[Math.floor(Math.random() * colors.length)],
          rot: Math.random() * 360,
          vRot: (Math.random() - 0.5) * 14,
          life: 1,
        })
      }
    }

    spawnBurst(width * 0.5, height * 0.28, 65)
    const wave2 = setTimeout(() => spawnBurst(width * 0.28, height * 0.35, 35), 350)
    const wave3 = setTimeout(() => spawnBurst(width * 0.72, height * 0.35, 35), 620)

    const tick = () => {
      ctx.clearRect(0, 0, width, height)
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i]
        p.x += p.vx
        p.y += p.vy
        p.vy += 0.16
        p.vx *= 0.99
        p.rot += p.vRot
        p.life -= 0.009
        if (p.life <= 0 || p.y > height + 30) {
          particles.splice(i, 1)
          continue
        }
        ctx.save()
        ctx.globalAlpha = Math.min(1, p.life * 1.4)
        ctx.translate(p.x, p.y)
        ctx.rotate((p.rot * Math.PI) / 180)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h)
        ctx.restore()
      }
      if (particles.length > 0) {
        animId = requestAnimationFrame(tick)
      }
    }
    animId = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(animId)
      clearTimeout(wave2)
      clearTimeout(wave3)
    }
  }, [])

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
    <div className="relative overflow-hidden bg-gradient-to-br from-emerald-50 via-white to-teal-50 rounded-2xl p-6 sm:p-8 border-2 border-emerald-400 text-center shadow-2xl shadow-emerald-500/20 animate-in zoom-in-95 fade-in duration-500">
      <style jsx>{`
        @keyframes pixPopIn {
          0% {
            transform: scale(0.25) rotate(-18deg);
            opacity: 0;
          }
          55% {
            transform: scale(1.18) rotate(4deg);
            opacity: 1;
          }
          100% {
            transform: scale(1) rotate(0deg);
            opacity: 1;
          }
        }
        @keyframes pixGlowRing {
          0%, 100% {
            box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.55);
          }
          50% {
            box-shadow: 0 0 0 18px rgba(16, 185, 129, 0);
          }
        }
        .pix-pop-in {
          animation: pixPopIn 0.7s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
        }
        .pix-glow-ring {
          animation: pixGlowRing 1.8s ease-out infinite;
        }
      `}</style>

      {/* Canvas para explosão de confetes */}
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute inset-0 w-full h-full z-20"
        aria-hidden="true"
      />

      {/* Ícone central com ondas pulsantes */}
      <div className="relative z-10 flex items-center justify-center w-24 h-24 mx-auto mb-4">
        <span className="absolute inset-0 rounded-full bg-emerald-400/35 animate-ping" />
        <span className="absolute inset-2 rounded-full bg-emerald-300/45 animate-pulse" />
        <div className="pix-pop-in pix-glow-ring relative w-18 h-18 bg-gradient-to-br from-emerald-500 to-teal-600 text-white rounded-full flex items-center justify-center shadow-xl shadow-emerald-600/40">
          <CheckCircle2 size={42} strokeWidth={2.5} />
        </div>
      </div>

      <div className="relative z-10 inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-extrabold tracking-wide mb-2">
        <Sparkles size={14} className="animate-spin" style={{ animationDuration: '4s' }} />
        <span>{isTeste ? 'WEBHOOK & PIX CONFIRMADOS COM SUCESSO' : 'PAGAMENTO RECEBIDO E CONFIRMADO'}</span>
      </div>

      <h3 className="relative z-10 text-2xl sm:text-3xl font-black text-emerald-950 tracking-tight">
        {isTeste ? 'Pagamento Confirmado!' : 'Pix Confirmado com Sucesso!'}
      </h3>
      <p className="relative z-10 text-sm text-emerald-800 mt-1.5 max-w-md mx-auto">
        {isTeste
          ? 'A compensação foi processada, o status foi atualizado na hora e as notificações no WhatsApp foram disparadas.'
          : 'Seu pagamento já foi reconhecido em nosso sistema. O seu acesso e licença estão 100% liberados!'}
      </p>

      {/* Resumo Financeiro da Quitação */}
      <div className="relative z-10 mt-5 bg-white/95 backdrop-blur-xs rounded-xl border border-emerald-200 p-4 text-left grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs shadow-xs">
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
        <div className="relative z-10 mt-3 inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
          <ShieldCheck size={13} />
          <span>Processado automaticamente via {provedor}</span>
        </div>
      )}
    </div>
  )
}
