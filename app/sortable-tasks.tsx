"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { GripVertical } from "lucide-react";
import type { Task } from "@/lib/planner";

type Props = { direct?: boolean; items: Task[]; render: (task: Task) => ReactNode; onReorder: (ids: string[]) => void; disabled?: boolean; label: string; canDrag?: (task: Task) => boolean };
type Drag = { id: string; pointer: number; startY: number; y: number; x: number; scroll: number; top: number; left: number; right: number; ids: string[]; heights: number[]; offsets: number[]; next: string[]; active: boolean; settling: boolean; frame: number; timer?: ReturnType<typeof setTimeout>; handle: HTMLElement; hold?: ReturnType<typeof setTimeout> };

// Keep DOM order stable while dragging: neighbours make room with transforms.
// Persist a single reorder only after a valid drop; cancellation never writes.
export default function SortableTasks({ direct = false, items, render, onReorder, disabled = false, label, canDrag = () => true }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const latest = useRef({ items, onReorder, disabled });
  useLayoutEffect(() => { latest.current = { items, onReorder, disabled }; });
  const [message, setMessage] = useState("");
  const nodes = () => Array.from(root.current?.children ?? []).filter((node): node is HTMLElement => node instanceof HTMLElement && !!node.dataset.sortId);
  function clear() {
    const d = drag.current;
    if (!d) return;
    cancelAnimationFrame(d.frame); clearTimeout(d.timer); clearTimeout(d.hold);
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
    if (commit) { paint(); cancelAnimationFrame(d.frame); }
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
  // Let ordinary swipes scroll until a long press activates touch sorting.
  useEffect(() => {
    const list = root.current;
    if (!direct || !list) return;
    const preventScroll = (e: TouchEvent) => {
      if (drag.current?.active && !drag.current.settling && e.cancelable) e.preventDefault();
    };
    list.addEventListener("touchmove", preventScroll, {passive:false});
    return () => list.removeEventListener("touchmove", preventScroll);
  }, [direct]);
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
  function lift(d: Drag, task: Task) {
    if (drag.current !== d || d.settling) return;
    d.active = true;
    suppressClick.current = direct;
    root.current?.classList.add("sort-active");
    d.handle.closest(".sortable-task")?.classList.add("sort-lifted");
    setMessage(`正在移动${task.title}，按 Escape 取消`);
    paint();
  }
  function begin(event: ReactPointerEvent<HTMLElement>, task: Task) {
    if (event.button !== 0 || !event.isPrimary) return;
    suppressClick.current = false;
    if (disabled || drag.current) return;
    const target = event.target as Element;
    if (direct && target.closest("button:not(.task-main),details,a,input,select,textarea")) return;
    if (!direct) event.preventDefault();
    event.stopPropagation();
    const elements = nodes(), rects = elements.map(n => n.getBoundingClientRect());
    const bounds = root.current!.getBoundingClientRect();
    const handle = target.closest<HTMLElement>(".task-main") ?? event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    drag.current = { id: task.id, pointer: event.pointerId, startY: event.clientY, y: event.clientY, x: event.clientX, scroll: window.scrollY, top: rects[0].top, left: bounds.left, right: bounds.right, ids: items.map(t => t.id), next: items.map(t => t.id), heights: rects.map(r => r.height), offsets: rects.map(r => r.top - rects[0].top), active: false, settling: false, frame: 0, handle };
    const d = drag.current;
    if (direct && event.pointerType === "touch") {
      d.hold = setTimeout(() => lift(d, task), 280);
    }
  }
  function handlers(task: Task, index: number) {
    return {
      onPointerDown: (e: ReactPointerEvent<HTMLElement>) => begin(e, task),
      onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
        const d = drag.current;
        if (!d || d.pointer !== e.pointerId || d.settling) return;
        if (!d.active && d.hold !== undefined) {
          if (Math.hypot(e.clientX - d.x, e.clientY - d.startY) > 7) clear();
          return;
        }
        d.y = e.clientY; d.x = e.clientX;
        if (!d.active && Math.abs(d.y - d.startY) >= 4) lift(d, task);
      },
      onPointerUp: (e: ReactPointerEvent<HTMLElement>) => {
        const d = drag.current;
        if (d?.pointer === e.pointerId) finish(e.clientX >= d.left && e.clientX <= d.right);
      },
      onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => {
        if (drag.current?.pointer === e.pointerId) finish(false);
      },
      onLostPointerCapture: (e: ReactPointerEvent<HTMLElement>) => {
        if (drag.current?.handle === e.target && drag.current.pointer === e.pointerId) finish(false);
      },
      onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
        if (direct && !(e.target as Element).matches(".task-main")) return;
        if (drag.current || disabled || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault(); e.stopPropagation();
        const to = index + (e.key === "ArrowUp" ? -1 : 1);
        if (to < 0 || to >= items.length) return;
        const ids = items.map(t => t.id); ids.splice(to, 0, ids.splice(index, 1)[0]);
        onReorder(ids); setMessage(`${task.title}已移动到第 ${to + 1} 项`);
      }
    };
  }
  return <div className="sortable-tasks" ref={root} aria-label={label}>
    {items.map((task, index) => {
      const sortable = canDrag(task) && items.length > 1;
      const events = sortable ? handlers(task, index) : undefined;
      return <div className={`sortable-task ${sortable ? direct ? "direct-sort" : "has-sort-handle" : ""}`}
        data-sort-id={task.id} key={task.id} {...(direct ? events : undefined)}
        onClickCapture={e => {
          if (direct && suppressClick.current && e.detail > 0) {
            e.preventDefault(); e.stopPropagation(); suppressClick.current = false;
          }
        }}>
        {!direct && sortable && <button type="button" className="task-sort-handle" aria-label={`拖动排序：${task.title}`} title="拖动排序；也可用上下方向键移动" disabled={disabled} {...events} onClick={e=>e.stopPropagation()}><GripVertical size={17}/></button>}
        {render(task)}
      </div>;
    })}
    <span className="sort-announcement" role="status" aria-live="polite">{message}</span>
  </div>;
}
