import { useEffect, useMemo, useRef, useState } from 'react';
import {
  extractWikiLinks,
  normalizeTitleKey,
  resolveNoteByTarget,
} from '../../features/links/wikiLinkParser';
import type { NoteDocument } from '../../types';

interface GraphViewProps {
  notes: NoteDocument[];
  activeNoteId: string | null;
  onSelectNote: (noteId: string) => void;
  onCreateNoteFromGhost: (title: string) => void;
}

interface GraphNode {
  id: string;
  label: string;
  isGhost: boolean;
  degree: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface GraphEdge {
  source: string;
  target: string;
}

export function GraphView({
  notes,
  activeNoteId,
  onSelectNote,
  onCreateNoteFromGhost,
}: GraphViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const dragRef = useRef<{
    nodeId: string | null;
    panning: boolean;
    lastX: number;
    lastY: number;
    moved: boolean;
  }>({ nodeId: null, panning: false, lastX: 0, lastY: 0, moved: false });

  const cameraRef = useRef({ x: 0, y: 0, zoom: 1 });

  const { initialNodes, edges } = useMemo(() => {
    const nodeMap = new Map<string, GraphNode>();
    const edgeList: GraphEdge[] = [];

    notes.forEach((n, idx) => {
      const angle = (idx / Math.max(1, notes.length)) * Math.PI * 2;
      const radius = 120 + (idx % 3) * 40;
      nodeMap.set(n.id, {
        id: n.id,
        label: n.title,
        isGhost: false,
        degree: 0,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
      });
    });

    for (const note of notes) {
      const links = extractWikiLinks(note.content);
      const seenTargets = new Set<string>();
      for (const link of links) {
        const resolved = resolveNoteByTarget(notes, link.targetText);
        const targetId = resolved
          ? resolved.id
          : `ghost:${normalizeTitleKey(link.targetText)}`;

        if (seenTargets.has(targetId) || targetId === note.id) continue;
        seenTargets.add(targetId);

        if (!nodeMap.has(targetId)) {
          nodeMap.set(targetId, {
            id: targetId,
            label: link.targetText,
            isGhost: true,
            degree: 0,
            x: (Math.random() - 0.5) * 240,
            y: (Math.random() - 0.5) * 240,
            vx: 0,
            vy: 0,
          });
        }

        edgeList.push({ source: note.id, target: targetId });
        const srcNode = nodeMap.get(note.id);
        const tgtNode = nodeMap.get(targetId);
        if (srcNode) srcNode.degree += 1;
        if (tgtNode) tgtNode.degree += 1;
      }
    }

    return {
      initialNodes: Array.from(nodeMap.values()),
      edges: edgeList,
    };
  }, [notes]);

  const nodesRef = useRef<GraphNode[]>([]);
  useEffect(() => {
    nodesRef.current = initialNodes.map((n) => ({ ...n }));
  }, [initialNodes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    };
    resize();
    window.addEventListener('resize', resize);

    const stepSimulation = () => {
      const nodes = nodesRef.current;
      const nodeById = new Map(nodes.map((n) => [n.id, n]));

      // Repulsion + gentle center gravity
      for (let i = 0; i < nodes.length; i += 1) {
        const a = nodes[i];
        a.vx += -a.x * 0.0025;
        a.vy += -a.y * 0.0025;

        for (let j = i + 1; j < nodes.length; j += 1) {
          const b = nodes[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distSq = Math.max(120, dx * dx + dy * dy);
          const force = 950 / distSq;
          const fx = (dx / Math.sqrt(distSq)) * force;
          const fy = (dy / Math.sqrt(distSq)) * force;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      // Spring attraction along edges
      for (const edge of edges) {
        const s = nodeById.get(edge.source);
        const t = nodeById.get(edge.target);
        if (!s || !t) continue;
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const targetDist = 115;
        const pull = (dist - targetDist) * 0.015;
        const fx = (dx / dist) * pull;
        const fy = (dy / dist) * pull;
        s.vx += fx;
        s.vy += fy;
        t.vx -= fx;
        t.vy -= fy;
      }

      for (const n of nodes) {
        if (dragRef.current.nodeId === n.id) {
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        n.vx *= 0.86;
        n.vy *= 0.86;
        n.x += n.vx;
        n.y += n.vy;
      }
    };

    const draw = () => {
      stepSimulation();
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const cam = cameraRef.current;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      ctx.translate(w / 2 + cam.x, h / 2 + cam.y);
      ctx.scale(cam.zoom, cam.zoom);

      const nodes = nodesRef.current;
      const nodeById = new Map(nodes.map((n) => [n.id, n]));
      const focusId = hoveredId ?? activeNoteId;

      const connectedToFocus = new Set<string>();
      if (focusId) {
        connectedToFocus.add(focusId);
        for (const e of edges) {
          if (e.source === focusId) connectedToFocus.add(e.target);
          if (e.target === focusId) connectedToFocus.add(e.source);
        }
      }

      // Draw edges
      for (const edge of edges) {
        const s = nodeById.get(edge.source);
        const t = nodeById.get(edge.target);
        if (!s || !t) continue;
        const highlighted =
          focusId && (edge.source === focusId || edge.target === focusId);
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(t.x, t.y);
        ctx.strokeStyle = highlighted
          ? 'rgba(129, 140, 248, 0.85)'
          : 'rgba(113, 113, 122, 0.3)';
        ctx.lineWidth = highlighted ? 1.8 : 1;
        ctx.stroke();
      }

      // Draw nodes
      for (const node of nodes) {
        const radius = Math.min(14, 6 + node.degree * 1.4);
        const isActive = node.id === activeNoteId;
        const isHovered = node.id === hoveredId;
        const dimmed = focusId ? !connectedToFocus.has(node.id) : false;

        ctx.beginPath();
        ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
        if (node.isGhost) {
          ctx.fillStyle = dimmed ? 'rgba(63, 63, 70, 0.4)' : 'rgba(82, 82, 91, 0.7)';
          ctx.fill();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = '#71717a';
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle = isActive
            ? '#818cf8'
            : isHovered
            ? '#a5b4fc'
            : dimmed
            ? 'rgba(113, 113, 122, 0.35)'
            : '#e4e4e7';
          ctx.fill();
        }

        // Label
        ctx.font = `${isActive || isHovered ? '600 ' : ''}12px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = dimmed
          ? 'rgba(161, 161, 170, 0.35)'
          : isActive || isHovered
          ? '#e0e7ff'
          : '#d4d4d8';
        ctx.fillText(node.label, node.x, node.y + radius + 14);
      }

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [edges, activeNoteId, hoveredId]);

  const toWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const cam = cameraRef.current;
    return {
      x: (clientX - rect.left - rect.width / 2 - cam.x) / cam.zoom,
      y: (clientY - rect.top - rect.height / 2 - cam.y) / cam.zoom,
    };
  };

  const findNodeAt = (wx: number, wy: number): GraphNode | null => {
    for (let i = nodesRef.current.length - 1; i >= 0; i -= 1) {
      const n = nodesRef.current[i];
      const r = Math.min(14, 6 + n.degree * 1.4) + 6;
      const dx = wx - n.x;
      const dy = wy - n.y;
      if (dx * dx + dy * dy <= r * r) return n;
    }
    return null;
  };

  return (
    <div className="relative flex-1 overflow-hidden bg-zinc-950">
      <div className="pointer-events-none absolute left-6 top-5 z-10 rounded-lg border border-zinc-800/80 bg-zinc-900/80 px-3 py-2 text-xs text-zinc-300 backdrop-blur">
        <div className="font-medium text-zinc-100">그래프 뷰 (Obsidian 스타일)</div>
        <div className="mt-0.5 text-[11px] text-zinc-400">
          노드 클릭: 노트 열기 · 드래그: 이동 · 휠: 확대/축소 · 점선: 미생성 링크
        </div>
      </div>

      <canvas
        ref={canvasRef}
        className="h-full w-full cursor-grab active:cursor-grabbing"
        onMouseDown={(e) => {
          const w = toWorld(e.clientX, e.clientY);
          const hit = findNodeAt(w.x, w.y);
          dragRef.current = {
            nodeId: hit?.id ?? null,
            panning: !hit,
            lastX: e.clientX,
            lastY: e.clientY,
            moved: false,
          };
        }}
        onMouseMove={(e) => {
          const d = dragRef.current;
          const dx = e.clientX - d.lastX;
          const dy = e.clientY - d.lastY;
          if (Math.abs(dx) > 2 || Math.abs(dy) > 2) d.moved = true;
          d.lastX = e.clientX;
          d.lastY = e.clientY;

          if (d.nodeId) {
            const w = toWorld(e.clientX, e.clientY);
            const node = nodesRef.current.find((n) => n.id === d.nodeId);
            if (node) {
              node.x = w.x;
              node.y = w.y;
            }
            return;
          }
          if (d.panning) {
            cameraRef.current.x += dx;
            cameraRef.current.y += dy;
            return;
          }

          const w = toWorld(e.clientX, e.clientY);
          const hit = findNodeAt(w.x, w.y);
          setHoveredId(hit?.id ?? null);
        }}
        onMouseUp={() => {
          const d = dragRef.current;
          if (d.nodeId && !d.moved) {
            const node = nodesRef.current.find((n) => n.id === d.nodeId);
            if (node) {
              if (node.isGhost) onCreateNoteFromGhost(node.label);
              else onSelectNote(node.id);
            }
          }
          dragRef.current.nodeId = null;
          dragRef.current.panning = false;
        }}
        onWheel={(e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.08 : 0.92;
          cameraRef.current.zoom = Math.min(2.5, Math.max(0.4, cameraRef.current.zoom * factor));
        }}
      />
    </div>
  );
}
