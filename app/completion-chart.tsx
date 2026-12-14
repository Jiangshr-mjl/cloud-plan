"use client";
import ChartPlot from "./chart-plot";
import { useState } from 'react';
import { beijingDate, type Task } from '@/lib/planner';
const TYPES = [
 {kind:'daily',label:'每日任务',color:'#3980ef'},
 {kind:'step',label:'子任务',color:'#20b9ab'},
 {kind:'goal',label:'项目',color:'#8798b0'},
 {kind:'weekly',label:'周重点',color:'#f6ac35'},
] as const;
export default function CompletionChart({tasks,today,selected, onSelect,kind,onKindChange}:{tasks:Task[];today:string;selected:string;onSelect:(value:string)=>void;kind:string;onKindChange:(value:string)=>void}) {
 const [range,setRange]=useState('7');
 const monthly=range==='12';const n=Number(range);
 const buckets=Array.from({length:n},(_,i)=>{const d=new Date(today+'T12:00:00Z');if(monthly){d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-(n-1-i));}else d.setUTCDate(d.getUTCDate()-(n-1-i));const key=d.toISOString().slice(0,monthly?7:10);return {key,label:monthly?key.slice(2):key.slice(5).replace('-','/'),count:0,counts:{daily:0,step:0,goal:0,weekly:0}};});
 for(const task of tasks){if(task.kind==='habit'||!task.completedAt||(kind!=='all'&&task.kind!==kind))continue;const key=beijingDate(new Date(task.completedAt)).slice(0,monthly?7:10);const bucket=buckets.find(b=>b.key===key);if(bucket){bucket.count++;bucket.counts[task.kind]++;}}
 const total=buckets.reduce((sum,b)=>sum+b.count,0),max=Math.max(3,Math.ceil(Math.max(0,...buckets.map(b=>b.count))/3)*3);
 const types=TYPES.filter(t=>kind==='all'||kind===t.kind);
 return <section className="completion-chart" aria-label="完成量统计">
   <div className="chart-heading">
     <h2>完成量趋势</h2>
     <div className="chart-controls">
       <select aria-label="统计时间范围" value={range} onChange={e=>{setRange(e.target.value);onSelect('');}}>
         <option value="7">近 7 天</option><option value="30">近 30 天</option><option value="12">近 12 个月</option>
       </select>
       <select aria-label="统计任务类型" value={kind} onChange={e=>onKindChange(e.target.value)}>
         <option value="all">全部类型</option>
         {TYPES.map(t=><option key={t.kind} value={t.kind}>{t.label}</option>)}
       </select>
     </div>
   </div>
   <div className="chart-caption">
     <span>共完成 <strong>{total}</strong> 项</span>
     <div className="chart-legend" aria-label="任务类型颜色图例">{types.map(t=>
       <span key={t.kind}><i style={{background:t.color}} />{t.label}</span>)}</div>
   </div>
   <ChartPlot max={max} unit="项" selected={selected} onSelect={onSelect} columns={buckets.map(b=>({
     key:b.key,label:b.label,value:b.count,
     title:`${b.key}：${b.count} 项；${types.map(t=>`${t.label} ${b.counts[t.kind]} 项`).join('，')}`,
     children:types.filter(t=>b.counts[t.kind]>0).map(t=><span key={t.kind} className="chart-segment"
       aria-label={`${t.label}：${b.counts[t.kind]} 项`} style={{height:`${b.counts[t.kind]/b.count*100}%`,background:t.color}} />)
   }))}/>
   {total===0&&<p className="chart-empty">这段时间还没有完成记录。</p>}
 </section>;
}
