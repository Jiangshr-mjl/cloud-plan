"use client";
import {useStoredValue} from "./stored-value";
import {useEffect,useRef,useState} from 'react';
import {Bell,BookOpen,CalendarDays,Check,MoreHorizontal,PersonStanding,Plus,Sprout,X} from 'lucide-react';
import {beijingDate,habitChecked,habitSchedule,type Task,type Operation} from '@/lib/planner';
type Props={tasks:Task[];revision:number;disabled:boolean;visible:boolean;open:()=>void;onReminderChange:(count:number)=>void;save:(op:Operation,after?:()=>void,revision?:number)=>Promise<void>;remove:(task:Task)=>void};
type Draft={id:string;title:string;notes:string;count:string;cycle:"day"|"week"|"month";reminder:string;isNew:boolean;revision:number};
export default function Habits({tasks,revision,disabled,visible,open,onReminderChange,save,remove}:Props){
 const [pages,setPages]=useState<Record<string,number>>({});
 const [hideReminder,setHideReminder]=useState(false);
 const [draft,setDraft]=useState<Draft|null>(null);const [clock,setClock]=useState(()=>new Date());const [notificationsOverride,setNotifications]=useState<boolean|null>(null);const [message,setMessage]=useState('');const notified=useRef(new Set<string>());
 const editor=useRef<HTMLFormElement>(null);
 const editingId=draft?.id;
 useEffect(()=>{
   if(!visible || !editingId || !editor.current)return;
   editor.current.scrollIntoView({block:"center"});
   editor.current.querySelector("input")?.focus({preventScroll:true});
 },[editingId,visible]);
 const savedNotifications=useStoredValue('cloud-plan.habit-notifications');
 const notifications=notificationsOverride ?? savedNotifications==='true';
 const habits=tasks.filter(t=>t.kind==='habit');const today=beijingDate(clock);const time=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false}).format(clock);
 const activeHabits=habits.filter(t=>t.plannedDate && t.plannedDate<=today && habitSchedule(t).end>=today);
 const pending=activeHabits.filter(t=>!habitChecked(t,today));
 const due=pending.filter(t=>t.habit?.reminder && t.habit.reminder<=time);
 useEffect(()=>{onReminderChange(due.length);},[due.length,onReminderChange]);
 useEffect(()=>{const tick=()=>setClock(new Date());const timer=setInterval(tick,30000);window.addEventListener('focus',tick);return()=>{clearInterval(timer);window.removeEventListener('focus',tick);};},[]);
 useEffect(()=>{if(!notifications||!('Notification' in window)||Notification.permission!=='granted')return;for(const t of due){const key=`cloud-plan.habit-reminded:${t.id}:${today}`;if(notified.current.has(key))continue;try{if(localStorage.getItem(key))continue;const n=new Notification('Cloud Plan · 打卡提醒',{body:'还有未完成的打卡。',icon:'/icons/cloud-plan-192.png',tag:key});n.onclick=()=>{window.focus();open();n.close();};notified.current.add(key);localStorage.setItem(key,'1');}catch{queueMicrotask(()=>setMessage('浏览器暂时无法发送通知，请查看页面内提醒。'));}}},[notifications,today,due,open]);
 useEffect(()=>{const guard=(e:BeforeUnloadEvent)=>{if(draft){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[draft]);
 async function toggleNotifications(){if(notifications){setNotifications(false);try{localStorage.removeItem('cloud-plan.habit-notifications');}catch{}return;}if(!('Notification' in window)){setMessage('此浏览器不支持通知，页面内提醒仍可使用。');return;}try{const permission=await Notification.requestPermission();if(permission==='granted'){setNotifications(true);localStorage.setItem('cloud-plan.habit-notifications','true');setMessage('已开启本机浏览器通知。');}else setMessage('未获得通知权限，页面内提醒仍可使用。可在浏览器网站设置中调整。');}catch{setMessage('无法开启浏览器通知，请使用页面内提醒。');}}
 function edit(task?:Task){setDraft({id:task?.id??crypto.randomUUID(),title:task?.title??'',notes:task?.notes??'',count:task?String(habitSchedule(task).goal??''):'',cycle:task?.habit?.cycle??'day',reminder:task?.habit?.reminder??(task?'':'20:00'),isNew:!task,revision});}
 function submit(e:React.FormEvent){e.preventDefault();if(!draft||disabled||draftError)return;const task=habits.find(t=>t.id===draft.id);const habit={...draftPlan,cycle:draft.cycle,checks:task?.habit?.checks??[],reminder:draft.reminder||null};const values={title:draft.title.trim(),notes:draft.notes,plannedDate:task?.plannedDate??beijingDate(),habit};const operation:Operation=draft.isNew?{type:'create',task:{...values,id:draft.id,kind:'habit',parentId:null,dueDate:null,important:false,urgent:false,order:habits.length}}:{type:'edit',id:draft.id,changes:values};void save(operation,()=>{setPages({});setDraft(null)},draft.revision);}
 const editing=habits.find(t=>t.id===draft?.id);
 const existingChecks=editing?.habit?.checks??[];
 const target=draft?.count?Number(draft.count):null;
 const legacy=editing && editing.habit?.target===undefined && target===habitSchedule(editing).goal && draft?.cycle===habitSchedule(editing).cycle;
 const draftPlan=legacy ? {endDate:editing.habit?.endDate} : {target};
 const draftError=(()=>{
   if(!draft)return '';
   if(target!==null && (!Number.isSafeInteger(target)||target<1))return '请输入正整数，或留空不限次数';
   if(target!==null && target<existingChecks.length)return '打卡次数不能少于已打卡次数';
   const {index}=habitSchedule({plannedDate:editing?.plannedDate??today,habit:{checks:existingChecks,reminder:null,cycle:draft.cycle,...draftPlan}});
   return new Set(existingChecks.map(index)).size<existingChecks.length?'所选周期内已有多次打卡，请先撤销重复记录或选择更短的周期。':'';
 })();
 return <>{visible&&<>
   <div className="page-heading">
     <div>
       <h1>打卡</h1>
       <span className="heading-count" role="status">{activeHabits.length
         ? `本期已打卡 ${activeHabits.length-pending.length} / ${activeHabits.length} 项`
         : "今天没有打卡安排"}</span>
     </div>
     <button className="primary" disabled={disabled||!!draft} onClick={()=>edit()}><Plus size={18} aria-hidden="true"/>新建打卡</button>
   </div>
   {hideReminder ? <button className="habit-reminder-open" onClick={()=>setHideReminder(false)}><Bell size={16}/>提醒设置</button> :
     <div className="habit-notifications">
       <Bell size={20} aria-hidden="true"/>
       <div><strong>每日提醒 · 北京时间</strong><p>提醒需保持网页打开</p></div>
       <button className="secondary" onClick={()=>void toggleNotifications()}>{notifications?'关闭本机通知':'开启浏览器通知'}</button>
       <button className="icon-button" aria-label="收起提醒说明" onClick={()=>setHideReminder(true)}><X size={17}/></button>
     </div>}
   {message&&<p className="notice" role="status">{message}</p>}{draft&&<form ref={editor} className="habit-editor" onSubmit={submit}><h2>{draft.isNew?'新建打卡':'编辑打卡'}</h2><label>打卡名称<input required maxLength={160} value={draft.title} placeholder="例如：每天阅读 20 分钟" onChange={e=>setDraft({...draft,title:e.target.value})}/></label><label>行动说明<textarea maxLength={10000} value={draft.notes} placeholder="把目标写具体一点" onChange={e=>setDraft({...draft,notes:e.target.value})}/></label><div className="habit-fields">
     <label>打卡次数（选填）<input type="number" min="1" step="1" inputMode="numeric" placeholder="留空则一直打卡" value={draft.count} onChange={e=>setDraft({...draft,count:e.target.value})}/></label>
     <label>打卡周期<select value={draft.cycle} onChange={e=>setDraft({...draft,cycle:e.target.value as Draft["cycle"]})}>
       <option value="day">每日一次</option><option value="week">每周一次（周一至周日）</option><option value="month">每月一次（自然月）</option>
     </select></label>
     <label>每天提醒时间（选填）<input type="time" value={draft.reminder} onChange={e=>setDraft({...draft,reminder:e.target.value})}/></label></div>{!legacy&&<p className="restart-note">从{draft.isNew?"今天":"开始日期"}起，连续两{draft.cycle==="day"?"天":draft.cycle==="week"?"周":"个月"}未打卡，次数归零，重新开始。</p>}{draftError&&<p role="alert">{draftError}</p>}{draft.revision!==revision&&<button type="button" className="text-button" disabled={disabled} onClick={()=>setDraft({...draft,revision})}>使用最新版本重试（保留输入）</button>}<div className="habit-editor-actions"><button className="primary" disabled={disabled||!!draftError||!draft.title.trim()}>保存打卡</button><button type="button" className="secondary" disabled={disabled} onClick={()=>{if(confirm('放弃未保存的打卡输入？'))setDraft(null);}}>取消</button></div></form>}
   <div className="habits-grid">{habits.map(t=>{
     const {start,end,index,total,goal,first,last,cycle}=habitSchedule(t,today);
     const checks=t.habit!.checks;
     const slots=new Set(checks.map(index));
     const current=index(today);
     const active=today>=start && today<=end, checked=slots.has(current);
     const unit={day:'天',week:'周',month:'月'}[cycle];
     const nowLabel={day:'今日',week:'本周',month:'本月'}[cycle];
     const page=Math.min(Math.floor((total-1)/21),Math.max(0,pages[t.id]??Math.floor(current/21)));
     const offset=page*21;
     const complete=checks.length===goal;
     const percent=goal===null?null:complete?100:Math.min(99,Math.round(checks.length/goal*100));
     const SymbolIcon=/阅读|读书|学习/.test(t.title)?BookOpen:/运动|活动|跑步|散步|健身/.test(t.title)?PersonStanding:Sprout;
     const state=complete?'打卡完成':today<start?'尚未开始':today>end?'周期结束 · 可补打':'';
     return <section className="habit-card" key={t.id} aria-label={t.title}>
       <div className="habit-card-heading">
         <span className="habit-symbol"><SymbolIcon size={24} aria-hidden="true"/></span>
         <div><h2>{t.title}</h2>{t.notes&&<p className="habit-notes">{t.notes}</p>}</div>
       </div>
       <p className="habit-meta">
         <span><CalendarDays size={15} aria-hidden="true"/><time dateTime={start}>{start}</time>{t.habit!.target===undefined?<> – <time dateTime={end}>{end}</time></>:' 起'}</span>
         <span>每{unit}一次</span>
         <span><Bell size={14} aria-hidden="true"/>{t.habit?.reminder?`每天 ${t.habit.reminder} 提醒`:'提醒关闭'}</span>
       </p>
       <div className="habit-progress">
         <span>已打卡 <b>{checks.length}</b>{goal===null?' 次 · 不限次数':` / ${goal} 次`}</span>
         {state&&<span className="habit-cycle-state">{state}</span>}
         {percent!==null&&<strong>{percent}%</strong>}
       </div>
       {goal!==null&&<div className="thin-progress"><span style={{transform:`scaleX(${checks.length/goal})`}}/></div>}
       {total>21&&<div className="habit-paging">
         <button className="text-button" disabled={!page} onClick={()=>setPages({...pages,[t.id]:page-1})}>上一页</button>
         <span>{first(offset)} 至 {last(Math.min(total-1,offset+20))}</span>
         <button className="text-button" disabled={offset+21>=total} onClick={()=>setPages({...pages,[t.id]:page+1})}>下一页</button>
       </div>}
       <div className="habit-days">{Array.from({length:Math.min(21,total-offset)},(_,position)=>{
         const i=offset+position, date=first(i), done=slots.has(i), missed=last(i)<today&&!done;
         const currentSlot=active&&i===current;
         const range=cycle==='day'?date:date+' 至 '+last(i);
         const action=done?'撤销打卡':missed?'补打':date>today?'尚未到来':'打卡';
         return <button type="button" key={date} className={`${done?'done':''} ${currentSlot?'today':''} ${missed?'missed':''}`}
           disabled={disabled||date>today||(complete&&!done)} aria-pressed={done} aria-current={currentSlot?'date':undefined}
           aria-label={`${t.title} ${range} ${action}`} title={`${range} · ${action}`}
           onClick={()=>{if(done&&!confirm(`撤销 ${range} 的打卡？`))return;void save({type:'habitCheck',id:t.id,date:currentSlot?today:date,done:!done});}}>
           <span className="habit-day-face"><b>{total>999?date.slice(2,4)+"年":i+1}</b>
             {done?<Check size={16} strokeWidth={3} aria-hidden="true"/>:missed?<span>补打</span>:currentSlot?<span>{cycle==='day'?'今天':nowLabel}</span>:null}
           </span>
           <small>{cycle==='month'?Number(date.slice(5,7))+'月':date.slice(5).replace('-','/')}</small>
         </button>;
       })}</div>
       <div className="habit-actions">
         {active&&(!complete||checked)&&<button className={`primary small ${checked?'is-checked':''}`} disabled={disabled||checked}
           onClick={()=>void save({type:'habitCheck',id:t.id,date:today,done:true})}>
           <Check size={17} aria-hidden="true"/>{nowLabel+(checked?'已打卡':'打卡')}
         </button>}
         <button className="text-button" disabled={disabled||!!draft} onClick={()=>edit(t)}>编辑</button>
         <details className="habit-more">
           <summary aria-label={`更多打卡操作：${t.title}`} title="更多操作"><MoreHorizontal size={20}/></summary>
           <button className="text-button danger" disabled={disabled} onClick={()=>remove(t)}>删除</button>
         </details>
       </div>
     </section>;
   })}</div>
   {!habits.length&&!draft&&<div className="empty-state"><h3>新建第一项打卡</h3></div>}</>}</>;
}
