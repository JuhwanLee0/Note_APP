import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createNoteLookupIndex,
  extractWikiLinks,
  normalizeTitleKey,
  resolveNoteFromIndex,
} from '../../features/links/wikiLinkParser';
import type { NoteDocument } from '../../types';

interface GraphViewProps {
  notes: NoteDocument[];
  activeNoteId: string | null;
  onSelectNote: (noteId: string) => void;
  onCreateNoteFromGhost: (title: string) => void;
}

export interface GraphNode {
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

interface QuadCell {
  cx: number;
  cy: number;
  halfSize: number;
  mass: number;
  comX: number;
  comY: number;
  body: GraphNode | null;
  children: [QuadCell | null, QuadCell | null, QuadCell | null, QuadCell | null] | null;
}

const BARNES_HUT_THETA = 0.75;
const ALPHA_DECAY = 0.985;
const ALPHA_MIN = 0.01;
const MAX_QUAD_DEPTH = 16;

function createQuadCell(cx: number, cy: number, halfSize: number): QuadCell {
  return {
    cx,
    cy,
    halfSize,
    mass: 0,
    comX: 0,
    comY: 0,
    body: null,
    children: null,
  };
}

function quadrantIndex(cell: QuadCell, x: number, y: number): 0 | 1 | 2 | 3 {
  const east = x >= cell.cx ? 1 : 0;
  const south = y >= cell.cy ? 2 : 0;
  return (east + south) as 0 | 1 | 2 | 3;
}

function insertQuadBody(cell: QuadCell, node: GraphNode, depth: number): void {
  const prevMass = cell.mass;
  const nextMass = prevMass + 1;
  cell.comX = (cell.comX * prevMass + node.x) / nextMass;
  cell.comY = (cell.comY * prevMass + node.y) / nextMass;
  cell.mass = nextMass;

  if (prevMass === 0) {
    cell.body = node;
    return;
  }

  if (depth >= MAX_QUAD_DEPTH) {
    // Coincident nodes capped at max depth share center of mass
    cell.body = null;
    return;
  }

  if (!cell.children) {
    cell.children = [null, null, null, null];
    const existing = cell.body;
    cell.body = null;
    if (existing) {
      insertIntoChild(cell, existing, depth + 1);
    }
  }
  insertIntoChild(cell, node, depth + 1);
}

function insertIntoChild(cell: QuadCell, node: GraphNode, nextDepth: number): void {
  const idx = quadrantIndex(cell, node.x, node.y);
  const childHalf = cell.halfSize * 0.5;
  const offsetX = idx === 1 || idx === 3 ? childHalf : -childHalf;
  const offsetY = idx === 2 || idx === 3 ? childHalf : -childHalf;

  let child = cell.children![idx];
  if (!child) {
    child = createQuadCell(cell.cx + offsetX, cell.cy + offsetY, childHalf);
    cell.children![idx] = child;
  }
  insertQuadBody(child, node, nextDepth);
}

export function buildBarnesHutTree(nodes: GraphNode[]): QuadCell | null {
  if (nodes.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.y > maxY) maxY = n.y;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const halfSize = Math.max(10, Math.max(maxX - minX, maxY - minY) * 0.5 + 1);
  const root = createQuadCell(cx, cy, halfSize);
  for (const n of nodes) {
    insertQuadBody(root, n, 0);
  }
  return root;
}

function applyBarnesHutForce(
  cell: QuadCell,
  node: GraphNode,
  alpha: number
): void {
  if (cell.mass === 0 || cell.body === node) return;

  const dx = cell.comX - node.x;
  const dy = cell.comY - node.y;
  const distSq = Math.max(120, dx * dx + dy * dy);
  const dist = Math.sqrt(distSq);
  const width = cell.halfSize * 2;

  if (!cell.children || width / dist < BARNES_HUT_THETA) {
    const force = ((950 * cell.mass) / distSq) * alpha;
    node.vx -= (dx / dist) * force;
    node.vy -= (dy / dist) * force;
    return;
  }

  for (const child of cell.children) {
    if (child) applyBarnesHutForce(child, node, alpha);
  }
}

export function GraphView({
  notes,
  activeNoteId,
  onSelectNote,
  onCreateNoteFromGhost,
}: GraphViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const hoveredIdRef = useRef<string | null>(null);
  hoveredIdRef.current = hoveredId;

  const activeNoteIdRef = useRef<string | null>(activeNoteId);
  activeNoteIdRef.current = activeNoteId;

  const dragRef = useRef<{
    nodeId: string | null;
    panning: boolean;
    lastX: number;
    lastY: number;
    moved: boolean;
  }>({ nodeId: null, panning: false, lastX: 0, lastY: 0, moved: false });

  const cameraRef = useRef({ x: 0, y: 0, zoom: 1 });
  const alphaRef = useRef(1.0);
  const rafIdRef = useRef(0);
  const scheduleRenderRef = useRef<(reheatAlpha?: number) => void>(() => {});

  const { initialNodes, edges } = useMemo(() => {
    const nodeMap = new Map<string, GraphNode>();
    const edgeList: GraphEdge[] = [];
    // Issue 16 Fix: O(1) Map lookup instead of O(N) linear scan per link
    const lookupIndex = createNoteLookupIndex(notes);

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
        const resolved = resolveNoteFromIndex(lookupIndex, link.targetText);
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
  const nodeByIdRef = useRef<Map<string, GraphNode>>(new Map());
  const edgesRef = useRef<GraphEdge[]>(edges);
  edgesRef.current = edges;

  useEffect(() => {
    const cloned = initialNodes.map((n) => ({ ...n }));
    nodesRef.current = cloned;
    nodeByIdRef.current = new Map(cloned.map((n) => [n.id, n]));
    scheduleRenderRef.current(1.0);
  }, [initialNodes]);

  const requestWake = useCallback((reheatAlpha?: number) => {
    scheduleRenderRef.current(reheatAlpha);
  }, []);

  useEffect(() => {
    requestWake();
  }, [activeNoteId, hoveredId, requestWake]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const stepSimulation = () => {
      const nodes = nodesRef.current;
      const nodeById = nodeByIdRef.current;
      const alpha = alphaRef.current;
      if (alpha < ALPHA_MIN && !dragRef.current.nodeId) return;

      const tree = buildBarnesHutTree(nodes);
      for (const node of nodes) {
        node.vx += -node.x * 0.0025 * alpha;
        node.vy += -node.y * 0.0025 * alpha;
        if (tree) {
          applyBarnesHutForce(tree, node, alpha);
        }
      }

      // Spring attraction along edges
      for (const edge of edgesRef.current) {
        const s = nodeById.get(edge.source);
        const t = nodeById.get(edge.target);
        if (!s || !t) continue;
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const targetDist = 115;
        const pull = (dist - targetDist) * 0.015 * alpha;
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
        n.vx *= 0.84;
        n.vy *= 0.84;
        n.x += n.vx;
        n.y += n.vy;
      }

      if (dragRef.current.nodeId) {
        alphaRef.current = Math.max(alphaRef.current, 0.35);
      } else {
        alphaRef.current *= ALPHA_DECAY;
      }
    };

    const drawFrame = () => {
      rafIdRef.current = 0;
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
      const nodeById = nodeByIdRef.current;
      const focusId = hoveredIdRef.current ?? activeNoteIdRef.current;

      const connectedToFocus = new Set<string>();
      if (focusId) {
        connectedToFocus.add(focusId);
        for (const e of edgesRef.current) {
          if (e.source === focusId) connectedToFocus.add(e.target);
          if (e.target === focusId) connectedToFocus.add(e.source);
        }
      }

      // Draw edges
      for (const edge of edgesRef.current) {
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
        const isActive = node.id === activeNoteIdRef.current;
        const isHovered = node.id === hoveredIdRef.current;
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

      // Issue 16 Fix: Stop requestAnimationFrame once alpha settles below threshold
      if (alphaRef.current >= ALPHA_MIN || dragRef.current.nodeId !== null) {
        rafIdRef.current = requestAnimationFrame(drawFrame);
      }
    };

    const scheduleRender = (reheatAlpha?: number) => {
      if (reheatAlpha !== undefined) {
        alphaRef.current = Math.max(alphaRef.current, reheatAlpha);
      }
      if (rafIdRef.current === 0) {
        rafIdRef.current = requestAnimationFrame(drawFrame);
      }
    };
    scheduleRenderRef.current = scheduleRender;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      scheduleRender();
    };
    resize();
    window.addEventListener('resize', resize);
    scheduleRender(1.0);

    return () => {
      if (rafIdRef.current !== 0) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
      window.removeEventListener('resize', resize);
    };
  }, []);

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
        <div className="font-medium text-zinc-100">그래프 뷰 (Barnes–Hut 최적화)</div>
        <div className="mt-0.5 text-[11px] text-zinc-400">
          노드 클릭: 노트 열기 · 드래그: 이동 · 휠: 확대/축소 · 안정화 시 CPU 0% 자동 정지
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
          if (hit) requestWake(0.4);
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
            const node = nodeByIdRef.current.get(d.nodeId);
            if (node) {
              node.x = w.x;
              node.y = w.y;
            }
            requestWake(0.35);
            return;
          }
          if (d.panning) {
            cameraRef.current.x += dx;
            cameraRef.current.y += dy;
            requestWake();
            return;
          }

          const w = toWorld(e.clientX, e.clientY);
          const hit = findNodeAt(w.x, w.y);
          const nextHover = hit?.id ?? null;
          if (nextHover !== hoveredIdRef.current) {
            setHoveredId(nextHover);
          }
        }}
        onMouseUp={() => {
          const d = dragRef.current;
          if (d.nodeId && !d.moved) {
            const node = nodeByIdRef.current.get(d.nodeId);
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
          requestWake();
        }}
      />
    </div>
  );
}
