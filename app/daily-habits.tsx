"use client";
import {Check,Sprout} from "lucide-react";
import {habitSchedule,habitChecked,sorted,type Task,type Operation} from "@/lib/planner";
export default function DailyHabits({tasks,date,today,disabled,save}:{tasks:Task[];date:string;today:string;disabled:boolean;save:(op:Operation)=>Promise<void>}){
 const habits=sorted(tasks.filter(t=>t.kind === "habit" && t.habit && t.plannedDate && t.plannedDate<=date && habitSchedule(t).end>=date));
 if(!habits.length)return null;
 const checked=habits.filter(t=>habitChecked(t,date)).length;
 return <section className="daily-habits" aria-label="打卡"><header><h2><Sprout size={20} aria-hidden="true"/>打卡</h2><span>{checked} / {habits.length} 已打卡</span></header>{habits.map(t=>{const done=habitChecked(t,date),{index,goal,cycle}=habitSchedule(t);return <div className={`daily-habit ${done ? "habit-checked" : ""}`} key={t.id}><span className="daily-habit-icon"><Sprout size={20} aria-hidden="true"/></span><div><strong>{t.title}</strong><span className="daily-habit-meta">第 {index(date)+1} {{day:"天",week:"周",month:"月"}[cycle]} · {t.habit!.checks.length}{goal===null?'':' / '+goal} 次</span></div><button className="daily-habit-check" disabled={disabled || date>today || (!done && goal===t.habit!.checks.length)} aria-pressed={done} aria-label={`${t.title} ${date} ${done?'撤销打卡':'打卡'}`} onClick={()=>{if(done&&!confirm(`撤销 ${date} 的打卡？`))return;void save({type:"habitCheck",id:t.id,date,done:!done});}}>{done&&<Check size={16} aria-hidden="true"/>}{done?'已打卡':date>today?'待打卡':'打卡'}</button></div>;})}</section>;
}
