"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from "react";
import { GripVertical } from "lucide-react";
import type { Task } from "@/lib/planner";

type Props = { items: Task[]; render: (task: Task) => ReactNode; onReorder: (ids: string[]) => void; disabled?: boolean; label: string; canDrag?: (task: Task) => boolean };
type Drag = { id: string; pointer: number; startY: number; y: number; x: number; scroll: number; top: number; left: number; right: number; ids: string[]; heights: number[]; offsets: number[]; next: string[]; active: boolean; settling: boolean; frame: number; timer?: ReturnType<typeof setTimeout>; handle: HTMLButtonElement };

// Keep DOM order stable while dragging: neighbours make room with transforms.
// Persist a single reorder only after a valid drop; cancellation never writes.
export default function SortableTasks({ items, render, onReorder, disabled = false, label, canDrag = () => true }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const latest = useRef({ items, onReorder, disabled });
  useLayoutEffect(() => { latest.current = { items, onReorder, disabled }; });
  const [message, setMessage] = useState("");
  const nodes = () => Array.from(root.current?.children ?? []).filter((node): node is HTMLElement => node instanceof HTMLElement && !!node.dataset.sortId);
  function clear() {
    const d = drag.current;
    if (!d) return;
    cancelAnimationFrame(d.frame); clearTimeout(d.timer);
    drag.current = null;
    for (const node of nodes()) { node.style.transform = ""; node.classList.remove("sort-lifted", "sort-settling"); }
    root.current?.classList.remove("sort-active");
    if (d.handle.hasPointerCapture(d.pointer)) d.handle.releasePointerCapture(d.pointer);
  }
  function finish(commit: boolean) {
    const d = drag.current;
    if (!d || d.settling) return;
    cancelAnimationFrame(d.frame);
    if (!d.active) { clear(); return; }
    d.settling = true;
    const ordered = commit ? d.next : d.ids;
    let top = 0;
    for (const id of ordered) {
      const original = d.ids.indexOf(id);
      const node = nodes().find(n => n.dataset.sortId === id);
      if (node) { node.classList.add("sort-settling"); node.style.transform = `translateY(${top - d.offsets[original]}px)`; }
      top += d.heights[original];
    }
    d.timer = setTimeout(() => {
      const current = latest.current;
      const valid = !current.disabled && current.items.map(t => t.id).join() === d.ids.join();
      const changed = ordered.join() !== d.ids.join();
      clear();
      if (commit && valid && changed) {
        current.onReorder(ordered);
        setMessage(`已移动到第 ${ordered.indexOf(d.id) + 1} 项`);
      } else setMessage("已取消移动");
    }, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 180);
  }
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => { if (event.key === "Escape" && drag.current) { event.preventDefault(); finish(false); } };
    const blur = () => finish(false);
    document.addEventListener("keydown", cancel); window.addEventListener("blur", blur);
    return () => { document.removeEventListener("keydown", cancel); window.removeEventListener("blur", blur); clear(); };
    // The drag session uses refs so handlers stay valid across optimistic updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const d = drag.current;
    if (d && (disabled || items.map(t => t.id).join() !== d.ids.join())) clear();
  });
  function paint() {
    const d = drag.current;
    if (!d || d.settling) return;
    if (d.active) {
      const bounds = root.current!.getBoundingClientRect();
      if (d.x >= bounds.left && d.x <= bounds.right) {
        const edge = 64;
        const speed = d.y < edge ? -Math.ceil((edge - d.y) / 6) : d.y > innerHeight - edge ? Math.ceil((d.y - innerHeight + edge) / 6) : 0;
        if (speed) window.scrollBy(0, Math.max(-14, Math.min(14, speed)));
      }
      const from = d.ids.indexOf(d.id);
      const delta = d.y - d.startY + window.scrollY - d.scroll;
      const center = d.top + d.offsets[from] + d.heights[from] / 2 + delta;
      const rest = d.ids.filter(id => id !== d.id);
      const at = rest.filter(id => { const i = d.ids.indexOf(id); return center > d.top + d.offsets[i] + d.heights[i] / 2; }).length;
      d.next = [...rest.slice(0, at), d.id, ...rest.slice(at)];
      let top = 0;
      for (const id of d.next) {
        const i = d.ids.indexOf(id), node = nodes().find(n => n.dataset.sortId === id);
        if (node) node.style.transform = `translateY(${id === d.id ? delta : top - d.offsets[i]}px)`;
        top += d.heights[i];
      }
    }
    d.frame = requestAnimationFrame(paint);
  }
  function begin(event: ReactPointerEvent<HTMLButtonElement>, task: Task) {
    if (disabled || drag.current || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault(); event.stopPropagation();
    const elements = nodes(), rects = elements.map(n => n.getBoundingClientRect());
    const bounds = root.current!.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: task.id, pointer: event.pointerId, startY: event.clientY, y: event.clientY, x: event.clientX, scroll: window.scrollY, top: rects[0].top, left: bounds.left, right: bounds.right, ids: items.map(t => t.id), next: items.map(t => t.id), heights: rects.map(r => r.height), offsets: rects.map(r => r.top - rects[0].top), active: false, settling: false, frame: 0, handle: event.currentTarget };
    paint();
  }
  return <div className="sortable-tasks" ref={root} aria-label={label}>
    {items.map((task, index) => <div className={`sortable-task ${canDrag(task) && items.length > 1 ? "has-sort-handle" : ""}`} data-sort-id={task.id} key={task.id}>
      {canDrag(task) && items.length > 1 && <button type="button" className="task-sort-handle" aria-label={`拖动排序：${task.title}`} title="拖动排序；也可用上下方向键移动" disabled={disabled} onPointerDown={e => begin(e, task)} onPointerMove={e => {
        const d = drag.current; if (!d || d.pointer !== e.pointerId || d.settling) return;
        d.y = e.clientY; d.x = e.clientX;
        if (!d.active && Math.abs(d.y - d.startY) >= 4) {
          d.active = true; root.current?.classList.add("sort-active");
          e.currentTarget.parentElement?.classList.add("sort-lifted");
          setMessage(`正在移动${task.title}，按 Escape 取消`);
        }
      }} onPointerUp={e => { const d = drag.current; if (d?.pointer === e.pointerId) finish(e.clientX >= d.left && e.clientX <= d.right); }} onPointerCancel={() => finish(false)} onLostPointerCapture={() => { if (drag.current && !drag.current.settling) finish(false); }} onClick={e => e.stopPropagation()} onKeyDown={e => {
        if (drag.current || disabled || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault(); e.stopPropagation();
        const to = index + (e.key === "ArrowUp" ? -1 : 1);
        if (to < 0 || to >= items.length) return;
        const ids = items.map(t => t.id); ids.splice(to, 0, ids.splice(index, 1)[0]);
        onReorder(ids); setMessage(`${task.title}已移动到第 ${to + 1} 项`);
      }}><GripVertical size={17}/></button>}
      {render(task)}
    </div>)}
    <span className="sort-announcement" role="status" aria-live="polite">{message}</span>
  </div>;
}
