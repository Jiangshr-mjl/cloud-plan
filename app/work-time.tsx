"use client";
import ChartPlot from "./chart-plot";
import {useStoredValue} from "./stored-value";
import {type ReactNode,useEffect,useRef,useState} from 'react';
import {Pause,Play,Timer,Download} from 'lucide-react';
import {beijingDate,habitDate,weekStart} from '@/lib/planner';
import type {Span} from '@/lib/work-time';
type Day={day:string;seconds:number};const PREFIX='cloud-plan.work-pending:';
export function duration(seconds:number){const minutes=Math.floor(seconds/60);return `${Math.floor(minutes/60)} 小时 ${minutes%60} 分 ${Math.floor(seconds%60)} 秒`;}
export default function WorkTime({accessKey,visible,open,children,selected,onSelect}:{selected:string;onSelect:(date:string)=>void;accessKey:string;visible:boolean;open:()=>void;children?:ReactNode}){
 const [days,setDays]=useState<Day[]>([]),[pausedOverride,setPaused]=useState<boolean|null>(null),[error,setError]=useState(''),[pending,setPending]=useState(0),[today,setToday]=useState(beijingDate()),[range,setRange]=useState(7);
 const retry=useRef<()=>void>(()=>{});
 const savedPaused=useStoredValue('cloud-plan.work-paused');
 const paused=pausedOverride ?? savedPaused==='true';
 useEffect(()=>{const changed=(event:StorageEvent)=>{if(event.key==='cloud-plan.work-paused')setPaused(null);};window.addEventListener('storage',changed);return()=>window.removeEventListener('storage',changed);},[]);
 useEffect(()=>{
 let last=Date.now(),running=false,disposed=false;const memory:Record<string,Span>={};
 function collect(){const now=Date.now(),elapsed=now-last;last=now;setToday(beijingDate());if(paused||elapsed<=0||elapsed>120000)return;const id=PREFIX+crypto.randomUUID();const span:Span=[now-elapsed,now];try{localStorage.setItem(id,JSON.stringify(span));}catch{memory[id]=span;setError('浏览器无法暂存计时，关闭页面前请确认同步成功。');}}
 function queued(){const result:{id:string;span:Span}[]=Object.entries(memory).map(([id,span])=>({id,span}));try{for(let i=0;i<localStorage.length;i++){const id=localStorage.key(i);if(id?.startsWith(PREFIX)){try{const span=JSON.parse(localStorage.getItem(id)!);if(Array.isArray(span)&&span.length===2&&span.every(Number.isFinite))result.push({id,span:span as Span});}catch{}}}}catch{}return result;}
 async function sync(keepalive=false){if(running)return;running=true;let succeeded=false;const all=queued(),batch=all.slice(0,100);if(!disposed)setPending(all.length);try{
 const r=await fetch('/api/work-time',{method:batch.length?'POST':'GET',headers:{'X-Planner-Key':accessKey,...(batch.length?{'Content-Type':'application/json'}:{})},body:batch.length?JSON.stringify({spans:batch.map(x=>x.span)}):undefined,cache:'no-store',keepalive,signal:AbortSignal.timeout(15000)});if(!r.ok)throw new Error('工作时长未同步，已暂存本机，将自动重试。');const data=await r.json() as {days:Day[]};succeeded=true;for(const item of batch){delete memory[item.id];try{localStorage.removeItem(item.id);}catch{}}if(!disposed){setDays(data.days);setPending(queued().length);setError('');}
 }catch(e){if(!disposed)setError((e as Error).message==='Failed to fetch'?'工作时长未同步，已暂存本机，将自动重试。':(e as Error).message);}finally{running=false;}if(!disposed&&queued().length>0&&succeeded&&batch.length===100)setTimeout(()=>void sync(),1000);}
 retry.current=()=>{collect();void sync();};void sync();const timer=setInterval(()=>{collect();void sync();},30000);
 const ending=()=>{collect();void sync(true);};const focus=()=>{collect();void sync();};window.addEventListener('pagehide',ending);window.addEventListener('focus',focus);
 return()=>{clearInterval(timer);window.removeEventListener('pagehide',ending);window.removeEventListener('focus',focus);collect();disposed=true;void sync(true);};
 },[accessKey,paused]);
 const total=(from:string,to=today)=>days.filter(d=>d.day>=from&&d.day<=to).reduce((sum,d)=>sum+d.seconds,0);const todaySeconds=total(today);
 const bars=Array.from({length:range},(_,i)=>{const day=habitDate(today,i-range+1);return {day,seconds:days.find(d=>d.day===day)?.seconds??0};});const max=Math.max(3,Math.ceil(Math.max(...bars.map(d=>d.seconds))/900)*15);
 function toggle(){const value=!paused;setPaused(value);try{localStorage.setItem('cloud-plan.work-paused',String(value));}catch{}}
 function download(){const url=URL.createObjectURL(new Blob([JSON.stringify({format:'cloud-plan-work-time',timezone:'Asia/Shanghai',exportedAt:new Date().toISOString(),days},null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=`Cloud-Plan-工作时长-${today}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 const clockLabel=`${String(Math.floor(todaySeconds/3600)).padStart(2,'0')}:${String(Math.floor(todaySeconds/60)%60).padStart(2,'0')}`;
 return <><div className="work-status-anchor"><div className={`work-status ${visible?'work-status-records':''}`}><div className="work-timer"><button className="work-timer-readout" onClick={open} aria-label={`查看工作记录，今天 ${duration(todaySeconds)}`} title="今日网页运行时长"><Timer className="work-timer-icon" size={21}/><span>{visible?(paused?'计时已暂停':'工作计时中'):(paused?'已暂停':'工作计时')}</span><strong>{clockLabel}</strong></button><button className="work-timer-toggle" onClick={toggle} aria-label={paused?'恢复计时':'暂停计时'} title={paused?'恢复计时':'暂停计时'}>{paused?<Play size={18}/>:<Pause size={18}/>}<span>{paused?'恢复计时':'暂停计时'}</span></button></div>{error&&<span className="work-timer-error" role="status">{error}<button className="text-button" onClick={()=>retry.current()}>重试</button></span>}</div></div>{visible&&<>
   <div className="page-heading"><div><h1>工作记录</h1><span className="heading-count">时长按网页运行时间统计</span></div></div>
   <div className="work-summary">
     {([['今天',todaySeconds],['本周',total(weekStart(today))],['近 30 天',total(habitDate(today,-29))]] as const).map(([label,value])=>
       <section key={label}><span>{label}</span>
         <strong>{Math.floor(value/3600)}<small>小时</small>{Math.floor(value/60)%60}<small>分</small></strong>
       </section>)}
   </div>
   <div className="records-charts">
     <section className="completion-chart" aria-label="工作时长统计">
       <div className="chart-heading">
         <h2>每日工作时长</h2>
         <div className="chart-controls">
           <select aria-label="工作时长统计范围" value={range} onChange={e=>setRange(Number(e.target.value))}>
             <option value={7}>近 7 天</option><option value={30}>近 30 天</option>
           </select>
           <button className="text-button" onClick={download}><Download size={16} aria-hidden="true"/>导出时长</button>
         </div>
       </div>
       <div className="chart-caption">
         <span>日均 <strong>{Math.round(bars.reduce((sum,d)=>sum+d.seconds,0)/range/60)}</strong> 分钟</span>
         {pending>0&&<span role="status">{pending} 段待同步</span>}
       </div>
       <ChartPlot max={max} unit="分钟" selected={selected} onSelect={onSelect} columns={bars.map(d=>({
         key:d.day,label:d.day.slice(5).replace("-","/"),value:d.seconds/60,title:`${d.day}：${duration(d.seconds)}`
       }))}/>
       <details className="task-card work-days">
         <summary>每日时长明细</summary>
         {days.length?days.map(d=><div key={d.day}><span>{d.day}</span><strong>{duration(d.seconds)}</strong></div>):<p>暂无工作时长记录</p>}
       </details>
     </section>
     {children}
   </div>
 </>}</>;
}
