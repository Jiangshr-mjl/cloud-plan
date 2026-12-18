"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, FolderInput, Folder, Ban } from "lucide-react";
import { sorted, type Operation, type Task } from "@/lib/planner";

type Move = Extract<Operation, {type:"moveProject"}>;
type Props = { children:ReactNode; tasks:Task[]; disabled:boolean; onMove:(move:Move)=>boolean };
type Target = { node:HTMLElement; mode:"before"|"after"|"inside"|"root"; label:string; move:Move };
type Preview = { x:number; y:number; title:string; mode:Target["mode"]|"cancel"; label:string };
type Session = {
  pointer:number; source:HTMLDetailsElement; name:HTMLElement; project:Task;
  x:number; y:number; touch:boolean; active:boolean; timer?:number; frame?:number; target?:Target;
};
const selector = ".project-card[data-project-id]";
const cards = (root:Element) => Array.from(root.querySelectorAll<HTMLDetailsElement>(selector));
const cardId = (card:HTMLElement) => card.dataset.projectId!;
const summary = (card:HTMLElement) => card.querySelector<HTMLElement>(":scope > summary")!;

function placement(list:HTMLElement, d:Session, tasks:Task[]):Target | undefined {
  const hit = document.elementFromPoint(d.x,d.y);
  if (!hit || !list.contains(hit) || d.source.contains(hit)) return;
  const id = d.project.id;
  const node = hit.closest<HTMLDetailsElement>(selector);
  if (!node) {
    const heading = hit.closest<HTMLElement>(".project-table-heading");
    if (heading && d.project.parentId) return {node:heading,mode:"root",label:"移至顶层末尾",move:{type:"moveProject",id,parentId:null}};
    return;
  }
  const anchor = tasks.find(t=>t.id===cardId(node));
  if (!anchor || anchor.completedAt) return;
  const box = summary(node).getBoundingClientRect();
  const edge = Math.min(20,box.height*0.23);
  // The middle of a heading nests. The edges refer to the entire subtree.
  const before = d.y < box.top+edge;
  const after = d.y > box.bottom-edge;
  if (after && d.y>box.bottom && d.y<node.getBoundingClientRect().bottom-10) return;
  if (!before && !after) {
    if (d.project.parentId===anchor.id) return;
    return {node,mode:"inside",label:"移入「"+anchor.title+"」",move:{type:"moveProject",id,parentId:anchor.id}};
  }
  const side = before ? "before" : "after";
  const parentId = anchor.parentId;
  const level = parentId===d.project.parentId ? "" : parentId ? "移至「"+tasks.find(t=>t.id===parentId)?.title+"」 · " : "移至顶层 · ";
  return {node,mode:side,label:level+"放在「"+anchor.title+"」"+(before?"之前":"之后"),
    move:{type:"moveProject",id,parentId,insert:{anchorId:anchor.id,side}}};
}

export default function ProjectList({tasks,disabled,onMove,children}:Props) {
  const root = useRef<HTMLElement>(null);
  const latest = useRef({tasks,disabled,onMove});
  const [preview,setPreview] = useState<Preview|null>(null);
  const [message,setMessage] = useState("");
  const pending = useRef<{id:string; open:Set<string>; tops:Map<string,number>; keyboard:boolean}|null>(null);
  useLayoutEffect(()=>{
    latest.current={tasks,disabled,onMove};
    const change = pending.current;
    if (!change || !root.current) return;
    pending.current=null;
    const rows=cards(root.current);
    const moved=rows.find(row=>cardId(row)===change.id);
    if (!moved) return;
    for (const row of rows) if (change.open.has(cardId(row))) row.open=true;
    const title=summary(moved);
    if (change.keyboard) title.focus({preventScroll:true});
    const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduced) {
      for (const row of rows) {
        const top=change.tops.get(cardId(row));
        if (top===undefined || !row.getClientRects().length) continue;
        const delta=top-row.getBoundingClientRect().top;
        if (delta && Math.abs(delta)<innerHeight) summary(row).animate(
          [{translate:"0 "+delta+"px"},{translate:"0 0"}],{duration:220,easing:"cubic-bezier(.2,.8,.25,1)"});
      }
      title.animate([{backgroundColor:"#cfe5ff"},{backgroundColor:"transparent"}],{duration:650});
    }
    title.scrollIntoView({block:"nearest",behavior:reduced?"instant":"smooth"});
  },[tasks,disabled,onMove]);

  useEffect(()=>{
    const list=root.current!;
    let drag:Session|undefined;
    let blockClick=false;
    const commit=(move:Move,keyboard=false)=>{
      const rows=cards(list);
      const open=new Set(rows.filter(row=>row.open).map(cardId));
      if (move.parentId) open.add(move.parentId);
      const tops=new Map(rows.filter(row=>row.getClientRects().length).map(row=>[cardId(row),row.getBoundingClientRect().top]));
      pending.current={id:move.id,open,tops,keyboard};
      if (!latest.current.onMove(move)) pending.current=null;
      else setMessage("已移动项目「"+latest.current.tasks.find(t=>t.id===move.id)?.title+"」");
    };
    function clear(){
      const d=drag;
      if (!d) return;
      drag=undefined;
      clearTimeout(d.timer);
      if (d.frame) cancelAnimationFrame(d.frame);
      delete d.source.dataset.moving;
      if (d.target) delete d.target.node.dataset.placement;
      if (d.name.hasPointerCapture(d.pointer)) d.name.releasePointerCapture(d.pointer);
      setPreview(null);
    }
    function valid(d:Session){
      const data=latest.current;
      return !data.disabled && d.source.isConnected && data.tasks.some(t=>t.id===d.project.id && t.version===d.project.version);
    }
    function paint(d:Session) {
      if (!valid(d)) { clear(); return; }
      const target=placement(list,d,latest.current.tasks);
      if (d.target && (d.target.node!==target?.node || d.target.mode!==target.mode)) delete d.target.node.dataset.placement;
      if (target) target.node.dataset.placement=target.mode;
      d.target=target;
      // Keep the destination name and insert marker clear of the floating label.
      const box=target?.node instanceof HTMLDetailsElement ? summary(target.node).getBoundingClientRect() : target?.node.getBoundingClientRect();
      const top=box ? Math.min(d.y,box.top) : d.y;
      const y=top>90 ? top-82 : Math.max(d.y,box?.bottom??0)+14;
      setPreview({x:d.x,y,title:d.project.title,mode:target?.mode??"cancel",label:target?.label??"松开取消"});
    }
    function scroll(d:Session) {
      if (drag!==d) return;
      const speed=d.y<72 ? d.y-72 : Math.max(0,d.y-innerHeight+72);
      if (speed) {
        const previous=window.scrollY;
        window.scrollBy(0,Math.sign(speed)*Math.min(14,Math.ceil(Math.abs(speed)/5)));
        if (previous!==window.scrollY) paint(d);
      }
      d.frame=requestAnimationFrame(()=>scroll(d));
    }
    function lift(d:Session) {
      if (drag!==d) return;
      d.active=true;
      blockClick=true;
      d.source.dataset.moving="true";
      paint(d);
      scroll(d);
    }
    function down(e:PointerEvent) {
      if (!e.isPrimary || e.button!==0 || drag) return;
      blockClick=false;
      const name=(e.target as Element).closest<HTMLElement>(".project-card > summary > strong");
      if (!name || latest.current.disabled) return;
      const source=name.closest<HTMLDetailsElement>(selector)!;
      const project=latest.current.tasks.find(t=>t.id===cardId(source));
      if (!project || project.completedAt) return;
      name.setPointerCapture(e.pointerId);
      const d:Session={pointer:e.pointerId,source,name,project,x:e.clientX,y:e.clientY,touch:e.pointerType==="touch",active:false};
      drag=d;
      if (d.touch) d.timer=window.setTimeout(()=>lift(d),280);
    }
    function move(e:PointerEvent) {
      const d=drag;
      if (!d || d.pointer!==e.pointerId) return;
      if (!d.active) {
        if (Math.hypot(e.clientX-d.x,e.clientY-d.y)<6) return;
        if (d.touch) { clear(); return; }
      }
      d.x=e.clientX; d.y=e.clientY;
      if (d.active) paint(d); else lift(d);
    }
    function up(e:PointerEvent) {
      const d=drag;
      if (!d || e.pointerId!==d.pointer) return;
      d.x=e.clientX; d.y=e.clientY;
      const target=d.active && valid(d) && placement(list,d,latest.current.tasks);
      clear();
      if (target) commit(target.move);
    }
    function cancel(e:PointerEvent){ if (e.pointerId===drag?.pointer) clear(); }
    function click(e:MouseEvent) {
      if (blockClick && e.detail) { blockClick=false; e.preventDefault(); e.stopPropagation(); }
    }
    function touch(e:TouchEvent){ if (drag?.active && e.cancelable) e.preventDefault(); }
    function context(e:MouseEvent){ if (drag?.touch) e.preventDefault(); }
    function key(e:KeyboardEvent){
      if (e.key==="Escape" && drag) { e.preventDefault(); clear(); return; }
      if (!(e.target instanceof HTMLElement)) return;
      const title=e.target;
      if (!e.altKey || !e.key.startsWith("Arrow") || latest.current.disabled || !title.matches(".project-card > summary") || !list.contains(title)) return;
      e.preventDefault();
      const id=cardId(title.parentElement!);
      const projects=latest.current.tasks.filter(t=>t.kind==="goal" && !t.completedAt);
      const project=projects.find(t=>t.id===id);
      if (!project) return;
      const siblings=sorted(projects.filter(t=>t.parentId===project.parentId));
      const index=siblings.indexOf(project);
      const parent=projects.find(t=>t.id===project.parentId);
      if (e.key==="ArrowLeft") {
        if (parent) commit({type:"moveProject",id,parentId:parent.parentId,insert:{anchorId:parent.id,side:"after"}},true);
      } else if (e.key==="ArrowRight") {
        if (index>0) commit({type:"moveProject",id,parentId:siblings[index-1].id},true);
      } else {
        const up=e.key==="ArrowUp";
        const anchor=siblings[index+(up?-1:1)];
        if (anchor) commit({type:"moveProject",id,parentId:project.parentId,insert:{anchorId:anchor.id,side:up?"before":"after"}},true);
      }
    }
    list.addEventListener("pointerdown",down);
    list.addEventListener("pointermove",move);
    list.addEventListener("pointerup",up);
    list.addEventListener("pointercancel",cancel);
    list.addEventListener("lostpointercapture",cancel);
    list.addEventListener("touchmove",touch,{passive:false});
    list.addEventListener("contextmenu",context);
    list.addEventListener("click",click,true);
    document.addEventListener("keydown",key);
    window.addEventListener("blur",clear);
    return ()=>{
      clear();
      list.removeEventListener("pointerdown",down);
      list.removeEventListener("pointermove",move);
      list.removeEventListener("pointerup",up);
      list.removeEventListener("pointercancel",cancel);
      list.removeEventListener("lostpointercapture",cancel);
      list.removeEventListener("touchmove",touch);
      list.removeEventListener("contextmenu",context);
      list.removeEventListener("click",click,true);
      document.removeEventListener("keydown",key);
      window.removeEventListener("blur",clear);
    };
  },[]);

  const Icon=preview?.mode==="before"?ArrowUp:preview?.mode==="after"?ArrowDown:preview?.mode==="cancel"?Ban:FolderInput;
  return <>
    <section ref={root} className="projects-list" aria-label="项目列表">{children}</section>
    <span role="status" className="sr-only">{message}</span>
    {preview && <div className="project-move-preview" data-mode={preview.mode} aria-hidden="true"
      style={{left:Math.max(8,Math.min(innerWidth-284,preview.x+16)),top:Math.min(preview.y,innerHeight-80)}}>
      <strong><Folder size={17}/><span>{preview.title}</span></strong>
      <div><Icon size={15}/><span>{preview.label}</span></div>
    </div>}
  </>;
}
