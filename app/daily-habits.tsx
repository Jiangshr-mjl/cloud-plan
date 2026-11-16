"use client";
import {Check,Sprout} from "lucide-react";
import {habitDate,sorted,type Task,type Operation} from "@/lib/planner";
export default function DailyHabits({tasks,date,today,disabled,save}:{tasks:Task[];date:string;today:string;disabled:boolean;save:(op:Operation)=>Promise<void>}){
 const habits=sorted(tasks.filter(t=>t.kind === "habit" && t.habit && t.plannedDate && t.plannedDate<=date && habitDate(t.plannedDate,20)>=date && (t.habit.checks.length<21 || t.habit.checks.includes(date))));
 if(!habits.length)return null;
 const checked=habits.filter(t=>t.habit!.checks.includes(date)).length;
 return <section className="daily-habits" aria-label="21天习惯打卡"><header><h2><Sprout size={20} aria-hidden="true"/>21天习惯</h2><span>{checked} / {habits.length} 已打卡</span></header>{habits.map(t=>{const done=t.habit!.checks.includes(date),day=Math.round((Date.parse(date)-Date.parse(t.plannedDate!))/86400000)+1;return <div className={`daily-habit ${done ? "habit-checked" : ""}`} key={t.id}><span className="daily-habit-icon"><Sprout size={20} aria-hidden="true"/></span><div><strong>{t.title}</strong><span className="daily-habit-meta">第 {day} 天 · {t.habit!.checks.length} / 21 次</span></div><button className="daily-habit-check" disabled={disabled || date>today} aria-pressed={done} aria-label={`${t.title} ${date} ${done?'撤销打卡':'打卡'}`} onClick={()=>{if(done&&!confirm(`撤销 ${date} 的打卡？`))return;void save({type:"habitCheck",id:t.id,date,done:!done});}}>{done&&<Check size={16} aria-hidden="true"/>}{done?'已打卡':date>today?'待打卡':'打卡'}</button></div>;})}</section>;
}
