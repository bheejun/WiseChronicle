import { useId } from 'react'
import { Boxes, Database, FileCode2, GitBranch, ListFilter, Unlink2 } from 'lucide-react'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'
import type { Flow, FlowNode } from './resource-flow'

const headings = ['원천', '기록 유형', '연결 대상']
const inks = ['text-primary', 'text-success', 'text-info']

export function FlowChart({ flow, active, select }: { flow: Flow; active?: FlowNode; select: (id: string) => void }) {
  const mobile = useIsMobile()
  const uid = useId().replaceAll(':', '')
  const width = mobile ? 328 : 1000, box = mobile ? 240 : 238, step = mobile ? 62 : 80
  const height = mobile ? flow.columns.reduce((n, c) => n + c.length * step + 68, 0) + 10 : Math.max(312, 82 + Math.max(...flow.columns.map(c => c.length)) * step)
  const headerY = (i: number) => mobile ? 35 + flow.columns.slice(0, i).reduce((n, c) => n + c.length * step + 68, 0) : 38
  const position = new Map(flow.columns.flatMap((nodes, col) => nodes.map((node, i) => [node.id, {
    x: mobile ? 44 : 25 + col * (width - box - 50) / 2,
    y: mobile ? headerY(col) + 45 + step * i : (height + 28) / 2 + (i - (nodes.length - 1) / 2) * step,
    col,
  }] as const)))
  const related = (rows: Set<string>) => !active || [...rows].some(id => active.rows.has(id))
  return <div className="max-h-300 overflow-auto rounded-xl border bg-muted/25 md:max-h-160">
    <svg role="group" aria-label="수집 원천과 기록 유형, 연결 대상 흐름" viewBox={`0 0 ${width} ${height}`} className="mx-auto block w-full max-w-110 md:min-w-196 md:max-w-320">
      <defs>
        <pattern id={uid + 'dots'} width="18" height="18" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="1" className="fill-muted-foreground/15" />
        </pattern>
        {inks.slice(0, 2).map((_, i) => <linearGradient key={i} id={uid + i}>
          <stop stopColor={i ? 'var(--success)' : 'var(--primary)'} />
          <stop offset="1" stopColor={i ? 'var(--info)' : 'var(--success)'} />
        </linearGradient>)}
      </defs>
      <rect width={width} height={height} fill={`url(#${uid}dots)`} />
      {flow.links.map(({ from, to, rows }) => {
        const a = position.get(from)!, b = position.get(to)!
        const x = a.x + box, mid = (x + b.x) / 2
        const path = mobile
          ? a.col === 0
            ? `M${a.x} ${a.y} C8 ${a.y} 8 ${b.y} ${b.x} ${b.y}`
            : `M${x} ${a.y} C320 ${a.y} 320 ${b.y} ${b.x + box} ${b.y}`
          : `M${x} ${a.y} C${mid} ${a.y} ${mid} ${b.y} ${b.x} ${b.y}`
        return <g key={from + '/' + to} fill="none" stroke={`url(#${uid}${a.col})`} opacity={related(rows) ? 1 : 0.12}>
          <path d={path} opacity="0.15" strokeWidth={Math.min(mobile ? 9 : 32, 5 + 4 * Math.sqrt(rows.size))} />
          <path d={path} opacity="0.72" strokeWidth={mobile ? 1.4 : 2} strokeDasharray={to === 'unknown' ? '5 5' : undefined} />
        </g>
      })}
      {flow.columns.map((nodes, col) => <g key={col}>
        <text x={position.get(nodes[0].id)!.x} y={headerY(col)} className="fill-muted-foreground text-sm font-medium">
          <tspan className="font-mono">0{col + 1}　</tspan>{headings[col]} · {nodes.filter(n => !n.pending).length}
        </text>
        {nodes.map(node => {
          const { x, y } = position.get(node.id)!
          const selected = active?.id === node.id
          const Icon = node.pending ? Unlink2 : col === 2 ? Boxes : col === 1 ? ListFilter :
            node.label === 'POSTGRESQL' ? Database : node.label === 'GIT' ? GitBranch : FileCode2
          const choose = () => select(selected ? '' : node.id)
          const name = [...node.name]
          return <g key={node.id} tabIndex={0} role="button" aria-label={`${headings[col]} ${node.name} ${node.rows.size}건`}
            aria-pressed={selected} transform={`translate(${x} ${y})`} onClick={choose}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose() } }}
            className={cn('group cursor-pointer outline-none transition-opacity', node.pending ? 'text-muted-foreground' : inks[col], !related(node.rows) && 'opacity-45 hover:opacity-100 focus-visible:opacity-100')}>
            <title>{node.name} · {node.label}</title>
            <rect y="-26" width={box} height="52" rx="12" strokeWidth={selected ? 2 : 1}
              className={cn('fill-card group-hover:stroke-current group-focus-visible:stroke-current group-focus-visible:stroke-3', selected ? 'stroke-current' : 'stroke-border')} />
            <rect x="10" y="-16" width="32" height="32" rx="9" className="fill-current opacity-10" />
            <Icon x={17} y={-9} size={18} />
            <text x="52" y="-2" className="fill-foreground text-sm font-semibold">{name.length > 10 ? name.slice(0, 9).join('') + '…' : node.name}</text>
            <text x="52" y="15" className="fill-muted-foreground text-xs">{node.label}</text>
            <text x={box - 14} y="5" textAnchor="end" className="fill-current text-base font-semibold tabular-nums">{node.rows.size}</text>
          </g>
        })}
      </g>)}
    </svg>
  </div>
}
