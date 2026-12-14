"use client";
import {useLayoutEffect, useRef, type ReactNode} from "react";

type Column = {key:string; label:string; value:number; title:string; children?:ReactNode};
type Props = {
  columns:Column[];
  max:number;
  unit:string;
  selected:string;
  onSelect:(key:string)=>void;
};

export default function ChartPlot({columns,max,unit,selected,onSelect}:Props) {
  const scroll=useRef<HTMLDivElement>(null);
  const size=columns.length;
  useLayoutEffect(()=>{
    const node=scroll.current;
    if(node) node.scrollLeft=node.scrollWidth;
  },[size]);
  return <div className="chart-frame">
    <div className="chart-scale" aria-hidden="true">
      {[3,2,1,0].map(i=><span key={i}>{Math.round(max*i/3)}</span>)}
    </div>
    <div className="chart-scroll" ref={scroll}>
      <div className="chart-bars" style={{minWidth:size>7 ? size*46 : 0}}>
        {columns.map(({key,label,value,title,children})=>
          <button type="button" className="chart-column" key={key}
            aria-pressed={selected===key} onClick={()=>onSelect(selected===key?'':key)}
            aria-label={`${key}：${Math.round(value)} ${unit}`} title={title}>
            <span className="chart-track">
              <span className={`chart-bar${children ? " chart-stacked" : ""}`} style={{height:`${value/max*100}%`}}>
                <b>{Math.round(value)}</b>{children}
              </span>
            </span>
            <span className="chart-label">{label}</span>
          </button>
        )}
      </div>
    </div>
  </div>;
}
