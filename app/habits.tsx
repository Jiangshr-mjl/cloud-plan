"use client";
import {useStoredValue} from "./stored-value";
import {useEffect,useRef,useState} from 'react';
import {Bell,BookOpen,CalendarDays,Check,MoreHorizontal,PersonStanding,Plus,Sprout,X} from 'lucide-react';
import {beijingDate,habitDate,type Task,type Operation} from '@/lib/planner';
type Props={tasks:Task[];revision:number;disabled:boolean;visible:boolean;open:()=>void;onReminderChange:(count:number)=>void;save:(op:Operation,after?:()=>void,revision?:number)=>Promise<void>;remove:(task:Task)=>void};
type Draft={id:string;title:string;notes:string;start:string;reminder:string;isNew:boolean;revision:number};
export default function Habits({tasks,revision,disabled,visible,open,onReminderChange,save,remove}:Props){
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
 const activeHabits=habits.filter(t=>t.plannedDate && t.plannedDate<=today && habitDate(t.plannedDate,20)>=today);
 const pending=activeHabits.filter(t=>!t.habit?.checks.includes(today));
 const due=pending.filter(t=>t.habit?.reminder && t.habit.reminder<=time);
 useEffect(()=>{onReminderChange(due.length);},[due.length,onReminderChange]);
 useEffect(()=>{const tick=()=>setClock(new Date());const timer=setInterval(tick,30000);window.addEventListener('focus',tick);return()=>{clearInterval(timer);window.removeEventListener('focus',tick);};},[]);
 useEffect(()=>{if(!notifications||!('Notification' in window)||Notification.permission!=='granted')return;for(const t of due){const key=`cloud-plan.habit-reminded:${t.id}:${today}`;if(notified.current.has(key))continue;try{if(localStorage.getItem(key))continue;const n=new Notification('Cloud Plan · 习惯打卡提醒',{body:'今天还有习惯等待打卡，回来完成一小步吧。',icon:'/icons/cloud-plan-192.png',tag:key});n.onclick=()=>{window.focus();open();n.close();};notified.current.add(key);localStorage.setItem(key,'1');}catch{queueMicrotask(()=>setMessage('浏览器暂时无法发送通知，请查看页面内提醒。'));}}},[notifications,today,due,open]);
 useEffect(()=>{const guard=(e:BeforeUnloadEvent)=>{if(draft){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[draft]);
 async function toggleNotifications(){if(notifications){setNotifications(false);try{localStorage.removeItem('cloud-plan.habit-notifications');}catch{}return;}if(!('Notification' in window)){setMessage('此浏览器不支持通知，页面内提醒仍可使用。');return;}try{const permission=await Notification.requestPermission();if(permission==='granted'){setNotifications(true);localStorage.setItem('cloud-plan.habit-notifications','true');setMessage('已开启本机浏览器通知。');}else setMessage('未获得通知权限，页面内提醒仍可使用。可在浏览器网站设置中调整。');}catch{setMessage('无法开启浏览器通知，请使用页面内提醒。');}}
 function edit(task?:Task){setDraft({id:task?.id??crypto.randomUUID(),title:task?.title??'',notes:task?.notes??'',start:task?.plannedDate??today,reminder:task?.habit?.reminder??(task?'':'20:00'),isNew:!task,revision});}
 function submit(e:React.FormEvent){e.preventDefault();if(!draft||disabled)return;const task=habits.find(t=>t.id===draft.id);const habit={checks:task?.habit?.checks??[],reminder:draft.reminder||null};const values={title:draft.title.trim(),notes:draft.notes,plannedDate:draft.start,habit};const operation:Operation=draft.isNew?{type:'create',task:{...values,id:draft.id,kind:'habit',parentId:null,dueDate:null,important:false,urgent:false,order:habits.length}}:{type:'edit',id:draft.id,changes:values};void save(operation,()=>setDraft(null),draft.revision);}
 return <>{visible&&<>
   <div className="page-heading">
     <div>
       <h1>21 天习惯</h1>
       <span className="heading-count" role="status">{activeHabits.length
         ? `今日已打卡 ${activeHabits.length-pending.length} / ${activeHabits.length} 项`
         : "今天没有打卡安排"}</span>
     </div>
     <button className="primary" disabled={disabled||!!draft} onClick={()=>edit()}><Plus size={18} aria-hidden="true"/>新建习惯</button>
   </div>
   {hideReminder ? <button className="habit-reminder-open" onClick={()=>setHideReminder(false)}><Bell size={16}/>提醒设置</button> :
     <div className="habit-notifications">
       <Bell size={20} aria-hidden="true"/>
       <div><strong>每日提醒 · 北京时间</strong><p>提醒需保持网页打开</p></div>
       <button className="secondary" onClick={()=>void toggleNotifications()}>{notifications?'关闭本机通知':'开启浏览器通知'}</button>
       <button className="icon-button" aria-label="收起提醒说明" onClick={()=>setHideReminder(true)}><X size={17}/></button>
     </div>}
   {message&&<p className="notice" role="status">{message}</p>}{draft&&<form ref={editor} className="habit-editor" onSubmit={submit}><h2>{draft.isNew?'新建习惯':'编辑习惯'}</h2><label>习惯名称<input required maxLength={160} value={draft.title} placeholder="例如：每天阅读 20 分钟" onChange={e=>setDraft({...draft,title:e.target.value})}/></label><label>行动说明<textarea maxLength={10000} value={draft.notes} placeholder="把目标写具体一点" onChange={e=>setDraft({...draft,notes:e.target.value})}/></label><div className="habit-fields"><label>开始日期<input type="date" required min="1900-01-01" max="2200-12-11" disabled={!draft.isNew&&!!habits.find(t=>t.id===draft.id)?.habit?.checks.length} value={draft.start} onChange={e=>setDraft({...draft,start:e.target.value})}/></label><label>每天提醒时间（选填）<input type="time" value={draft.reminder} onChange={e=>setDraft({...draft,reminder:e.target.value})}/></label></div>{draft.revision!==revision&&<button type="button" className="text-button" disabled={disabled} onClick={()=>setDraft({...draft,revision})}>使用最新版本重试（保留输入）</button>}<div className="habit-editor-actions"><button className="primary" disabled={disabled||!draft.title.trim()}>保存习惯</button><button type="button" className="secondary" disabled={disabled} onClick={()=>{if(confirm('放弃未保存的习惯输入？'))setDraft(null);}}>取消</button></div></form>}
   <div className="habits-grid">{habits.map(t=>{
     const start=t.plannedDate!, checks=t.habit?.checks??[], end=habitDate(start,20);
     const active=today>=start && today<=end, checked=checks.includes(today);
     const percent=Math.round(checks.length/21*100);
     const SymbolIcon=/阅读|读书|学习/.test(t.title)?BookOpen:/运动|活动|跑步|散步|健身/.test(t.title)?PersonStanding:Sprout;
     const state=checks.length===21?'21 天打卡完成':today<start?'尚未开始':today>end?'周期结束 · 可补打':'';
     return <section className="habit-card" key={t.id} aria-label={t.title}>
       <div className="habit-card-heading">
         <span className="habit-symbol"><SymbolIcon size={24} aria-hidden="true"/></span>
         <div><h2>{t.title}</h2>{t.notes&&<p className="habit-notes">{t.notes}</p>}</div>
       </div>
       <p className="habit-meta">
         <span><CalendarDays size={15} aria-hidden="true"/><time dateTime={start}>{start.slice(5).replace("-","/")}</time> – <time dateTime={end}>{end.slice(5).replace("-","/")}</time></span>
         <span><Bell size={14} aria-hidden="true"/>{t.habit?.reminder?`每天 ${t.habit.reminder} 提醒`:'提醒关闭'}</span>
       </p>
       <div className="habit-progress">
         <span aria-label={`已打卡 ${checks.length} / 21 天`}><b>{checks.length}</b> / 21 天</span>
         {state&&<span className="habit-cycle-state">{state}</span>}
         <strong>{percent}%</strong>
       </div>
       <div className="thin-progress"><span style={{transform:`scaleX(${checks.length/21})`}}/></div>
       <div className="habit-days">{Array.from({length:21},(_,i)=>{
         const date=habitDate(start,i), done=checks.includes(date), missed=date<today&&!done;
         const action=done?'撤销打卡':missed?'补打':date>today?'尚未到来':'打卡';
         return <button type="button" key={date} className={`${done?'done':''} ${date===today?'today':''} ${missed?'missed':''}`}
           disabled={disabled||date>today} aria-pressed={done} aria-current={date===today?'date':undefined}
           aria-label={`${t.title} ${date} ${action}`} title={`${date} · ${action}`}
           onClick={()=>{if(done&&!confirm(`撤销 ${date} 的打卡？`))return;void save({type:'habitCheck',id:t.id,date,done:!done});}}>
           <span className="habit-day-face"><b>{i+1}</b>
             {done?<Check size={16} strokeWidth={3} aria-hidden="true"/>:missed?<span>补打</span>:date===today?<span>今天</span>:null}
           </span>
           <small>{date.slice(5).replace('-','/')}</small>
         </button>;
       })}</div>
       <div className="habit-actions">
         {active&&<button className={`primary small ${checked?'is-checked':''}`} disabled={disabled||checked}
           onClick={()=>void save({type:'habitCheck',id:t.id,date:today,done:true})}>
           <Check size={17} aria-hidden="true"/>{checked?'今日已打卡':'今日打卡'}
         </button>}
         <button className="text-button" disabled={disabled||!!draft} onClick={()=>edit(t)}>编辑</button>
         <details className="habit-more">
           <summary aria-label={`更多习惯操作：${t.title}`} title="更多操作"><MoreHorizontal size={20}/></summary>
           <button className="text-button danger" disabled={disabled} onClick={()=>remove(t)}>删除</button>
         </details>
       </div>
     </section>;
   })}</div>
   {!habits.length&&!draft&&<div className="empty-state"><h3>从一个想坚持的小习惯开始</h3></div>}</>}</>;
}
