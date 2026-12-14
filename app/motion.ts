"use client";

import { useLayoutEffect, useRef } from "react";

const settle = "cubic-bezier(.2,.85,.25,1)";
const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Keep the marker in the track. CSS can retarget its current position on each tap.
export function useSelectionTrack<T extends HTMLElement>(selection: string | null) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const track = ref.current;
    const active = track?.querySelector<HTMLElement>(':scope > [aria-current="page"], :scope > [aria-pressed="true"]');
    if (!track || !active || !window.ResizeObserver) return;
    const place = () => {
      const circle = active.querySelector<HTMLElement>(":scope > strong");
      if (circle) {
        const { left, top, width } = circle.getBoundingClientRect();
        const origin = track.getBoundingClientRect();
        track.style.setProperty("--circle-x", left - origin.left + "px");
        track.style.setProperty("--circle-y", top - origin.top + "px");
        track.style.setProperty("--circle-size", width + "px");
      }
      track.style.setProperty("--mark-x", active.offsetLeft + "px");
      track.style.setProperty("--mark-y", active.offsetTop + "px");
      track.style.setProperty("--mark-height", active.offsetHeight + "px");
      track.style.setProperty("--mark-scale", String(active.offsetWidth / 100));
      track.dataset.tracked = "";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(track);
    for (const button of track.children) observer.observe(button);
    return () => observer.disconnect();
  }, [selection]);
  return ref;
}

function arrive(node: Element | null, start: string) {
  if (!node || reduceMotion() || !node.animate) return;
  for (const animation of node.getAnimations()) {
    if (animation.id === "view-arrival") animation.cancel();
  }
  node.animate([
    { opacity: 0.65, translate: start },
    { opacity: 1, translate: "0 0" },
  ], { id: "view-arrival", duration: 240, easing: settle });
}

export function usePlannerMotion(view: string | null, section: string | null, date: string) {
  const content = useRef<HTMLDivElement>(null);
  const previous = useRef({ view, section, date });
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = { view, section, date };
    const root = content.current;
    if (!root || !from.view || !view) return;

    if (from.view !== view) {
      arrive(root, "0 5px");
    } else if (view === "daily" && from.date !== date) {
      arrive(root.querySelector(".daily-layout"), date > from.date ? "12px 0" : "-12px 0");
    } else if (section && from.section && from.section !== section) {
      const order = ["list", "quadrants", "timeline", "time", "project"];
      arrive(root.querySelector(":scope > :is(.projects-list, .priority-matrix, .project-timeline), .history-card"),
        order.indexOf(section) > order.indexOf(from.section) ? "8px 0" : "-8px 0");
    }
  }, [view, section, date]);
  return content;
}

// Measure only on an explicit completion, never on a timer, refresh or drag.
// Use translate independently of the reorder handles' transform.
export function useCompletionMotion() {
  const checkRef = useRef<SVGSVGElement>(null);
  const pending = useRef(new Map<HTMLElement, number>());
  const source = useRef<{ button: HTMLButtonElement; rect: DOMRect } | null>(null);
  useLayoutEffect(() => {
    const positions = pending.current;
    const clicked = source.current;
    source.current = null;
    const check = checkRef.current;
    if (check && clicked && !clicked.button.isConnected && !clicked.button.classList.contains("checked")) {
      const { left, top, width, height } = clicked.rect;
      for (const animation of check.getAnimations()) animation.cancel();
      const at = `translate(${left + width / 2 - 12}px, ${top + height / 2 - 12}px)`;
      check.animate([
        { transform: at + " scale(.76)", opacity: 0.8 },
        { transform: at, opacity: 1, offset: .35 },
        { transform: at + " translateY(-8px) scale(.85)", opacity: 0 }
      ], { duration: 210, easing: "ease-out" });
    }
    if (!positions.size) return;
    const moves = [];
    for (const [node, top] of positions) {
      if (!node.isConnected) continue;
      for (const animation of node.getAnimations()) {
        if (animation.id === "list-shift") animation.cancel();
      }
      const dy = top - node.getBoundingClientRect().top;
      if (Math.abs(dy) > 1 && Math.abs(dy) < 240) moves.push({ node, dy });
    }
    positions.clear();
    for (const { node, dy } of moves) {
      node.animate([{ translate: `0 ${dy}px` }, { translate: "0 0" }],
        { id: "list-shift", duration: 260, easing: settle });
    }
  });

  function captureCompletion(button: HTMLButtonElement) {
    if (reduceMotion() || !button.animate) return;
    source.current = { button, rect: button.getBoundingClientRect() };
    const group = button.closest(".project-content, .weekly-subtasks, .task-card");
    if (!group || group.querySelector(".sort-active")) return;
    const rows = group.querySelectorAll<HTMLElement>(
      ":scope > :is(.add-line, .completed-subtasks, .daily-habits), " +
      ":scope > .sortable-tasks > .sortable-task, :scope > .daily-paper > :is(.add-line,.daily-entry), " +
      ":scope > .daily-paper > .task-list > .sortable-tasks > .sortable-task"
    );
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < innerHeight + 120) pending.current.set(row, rect.top);
    }
  }
  return { checkRef, captureCompletion };
}
