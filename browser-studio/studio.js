"use strict";
const root = "/web-studio/";
const $ = id => document.getElementById(id);
const modes = {"text-to-video":"Видео по описанию", "image-to-video":"Оживить фото", "reference-to-video":"Видео с референсами",
  "video-edit":"Изменить видео", "text-to-image":"Изображение по описанию", "image-edit":"Изменить изображение"};
const state = {models:[], monthlyPlans:[], uploadLimits:{}, account:null, auth:{}, enabled:false, kind:"all", pending:null, busy:false};
let selection = {};
let topupReturn = null;
let telegramMiniApp = /(?:^|[#&?])tgWebApp(?:Data|Platform|Version)=/.test(location.hash + location.search) ||
  Boolean(window.Telegram?.WebApp?.initData || window.TelegramWebviewProxy ||
    typeof window.external?.notify === "function");
let topupRequested = new URLSearchParams(location.search).get("payment")==="sbp";
try {
  if(telegramMiniApp)sessionStorage.setItem("reelseex-telegram-mini-app","1");
  else telegramMiniApp=sessionStorage.getItem("reelseex-telegram-mini-app")==="1";
  selection = JSON.parse(sessionStorage.getItem("reelseex-studio-selection") || "{}");
  topupReturn = sessionStorage.getItem("reelseex-topup-return");
  topupRequested ||= sessionStorage.getItem("reelseex-topup-intent")==="1";
} catch {}
const node=(tag,text,cls)=>{const e=document.createElement(tag); if(text!==undefined)e.textContent=text; if(cls)e.className=cls; return e;};
const button=(text,action,cls="outline")=>{const e=node("button",text,cls);e.type="button";e.addEventListener("click",action);return e;};
const project=text=>{$("project-status").textContent=text;};
const money = n => new Intl.NumberFormat("ru").format(n) + " кр.";
const rubles = new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB"});
const localDate = new Intl.DateTimeFormat("ru-RU",{dateStyle:"medium",timeStyle:"short"});

async function api(path, options={}) {
  const request = {...options, credentials:"same-origin", cache:"no-store", headers:{...options.headers}};
  if(telegramMiniApp && path.startsWith("payments/")) request.headers["X-Reelseex-Surface"]="telegram-mini-app";
  if (state.account?.csrf && request.method && request.method!=="GET") request.headers["X-CSRF-Token"]=state.account.csrf;
  if (options.json!==undefined) {request.headers["Content-Type"]="application/json";request.body=JSON.stringify(options.json);}
  const reply=await fetch(root+path,request);
  if (!reply.ok) {
    const data=await reply.json().catch(()=>({}));
    if (reply.status===401 && state.account) {state.account=null;state.pending=null;renderAccount();clearMusicAccount();showLogin();}
    throw Object.assign(new Error(data.message || "Не удалось выполнить запрос."),{status:reply.status});
  }
  return reply.json();
}

function showLogin() {
  if($("topup-dialog").open)$("topup-dialog").close();
  const labels={telegram:"Telegram",google:"Google"};
  const unavailable=Object.entries(labels).filter(([p])=>!state.auth[p]).map(([,label])=>label);
  for (const p in labels) $(p+"-login").disabled=!state.auth[p];
  $("login-status").textContent=unavailable.length ? "Вход через "+unavailable.join(" и ")+" пока недоступен.":"";
  if (!$("login-dialog").open) $("login-dialog").showModal();
}
const draftKey="reelseex-studio-auth-draft";
function takeAuthDraft() {
  try {
    const raw=sessionStorage.getItem(draftKey);
    sessionStorage.removeItem(draftKey);
    const draft=JSON.parse(raw);
    if(draft && draft.expires>Date.now() && typeof draft.prompt==="string")return draft;
  } catch {}
}
async function auth(provider, intent, returnToComposer=false) {
  try {
    const redirect=await api("auth/"+provider+"/"+intent,{method:"POST"});
    if(!telegramMiniApp && topupRequested) {
      try {sessionStorage.setItem("reelseex-topup-intent","1");} catch {}
    }
    storeSelection();
    try {
      sessionStorage.setItem(draftKey, JSON.stringify({
        prompt:$("prompt").value, expires:Date.now()+15*60*1000,
        profile:intent==="link" && !returnToComposer, hadFiles:Boolean($("refs").files.length)
      }));
    } catch {}
    location.assign(redirect.url);
  } catch(e) { if($("login-dialog").open)$("login-status").textContent=e.message;else project(e.message); }
}

function options(id, values, desired) {
  const select=$(id);
  select.replaceChildren(...values.map(([value,label])=>new Option(label,value)));
  if(values.some(([value])=>String(value)===String(desired))) select.value=String(desired);
}
const currentModel=()=>state.models.find(item=>item.id===$("model").value);
const currentMode=()=>currentModel()?.modes.find(item=>item.id===$("mode").value);
const resolutionLabel=value=>({"4k":"4K","2k-upscale":"2K · апскейл"}[value] || value);

function syncResolution(desired) {
  const mode=currentMode();
  if(!mode)return;
  const ratio=$("ratio").value;
  const upscales=Object.keys(mode.upscales || {}).filter(value=>mode.upscales[value][ratio]);
  const resolutions=[...mode.resolutions,...upscales];
  options("resolution",resolutions.map(value=>[value,resolutionLabel(value)]),
    resolutions.includes(desired)?desired:"1080p");
}

function storeSelection() {
  selection=Object.fromEntries(["model","mode","ratio","resolution","duration"].map(id=>[id,$(id).value]));
  selection.audio=$("audio").checked;
  try {sessionStorage.setItem("reelseex-studio-selection",JSON.stringify(selection));} catch {}
}
function referenceRule(mode=currentMode()) {
  const rule=mode?.references;
  if(!rule?.video_resolutions || rule.video_resolutions.includes($("resolution").value))return rule;
  return {...rule,videos:[0,0],max_files:Math.min(rule.max_files,rule.images[1])};
}
function referenceTypes(rule) {
  return Object.keys(state.uploadLimits).filter(type=>rule[type.startsWith("image/")?"images":"videos"][1]>0);
}
function referenceMime(file) {
  const extension=file.name.toLowerCase().split(".").at(-1);
  return file.type || ({jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",mp4:"video/mp4"})[extension];
}
function referenceProblem(files, rule, requireMinimum=false) {
  const videos=files.filter(file=>referenceMime(file)==="video/mp4").length;
  if(videos && !rule.videos[1] && rule.video_resolutions)
    return "Видеореференсы доступны в "+rule.video_resolutions.join(", ")+".";
  if(files.length>rule.max_files || (requireMinimum && files.length<rule.min_files))
    return "Количество референсов: "+rule.min_files+"–"+rule.max_files+".";
  if(videos>rule.videos[1] || (requireMinimum && videos<rule.videos[0]))
    return "Проверь число видео MP4. Допустимо от "+rule.videos[0]+" до "+rule.videos[1]+".";
  const images=files.length-videos;
  if(images>rule.images[1] || (requireMinimum && images<rule.images[0]))
    return "Проверь число изображений. Допустимо от "+rule.images[0]+" до "+rule.images[1]+".";
  const types=referenceTypes(rule);
  for(const file of files) {
    const type=referenceMime(file);
    if(!types.includes(type))return "Этот формат не подходит для выбранного режима: "+file.name+".";
    if(!file.size)return "Пустой файл. Выбери другой.";
    const maxMB=state.uploadLimits[type];
    if(file.size>maxMB*1024*1024)return "Файл "+file.name+" превышает лимит "+maxMB+" МБ.";
  }
  return "";
}
function renderReferences() {
  const rule=referenceRule();
  const input=$("refs");
  $("refs-row").hidden=!rule?.max_files;
  input.disabled=!rule?.max_files || !state.account || state.busy;
  if(!rule?.max_files)return;
  input.accept=referenceTypes(rule).join(",");
  const formats=[];
  if(rule.images[1]){
    const minimum=rule.videos[1]?rule.images[0]:Math.max(rule.images[0],rule.min_files);
    formats.push("Фото "+minimum+"–"+rule.images[1]);
  }
  if(rule.videos[1])formats.push("MP4 "+rule.videos.join("–")+
    (rule.video_seconds?.length ? " ("+rule.video_seconds.join("–")+" с)" : ""));
  $("ref-hint").textContent=state.account ?
    formats.join(" · ")+". Выбери или перетащи файлы. Загрузим при расчёте."+
    (rule.videos[1] ? " Видео H.264, 24–60 кадров/с, каждая сторона 700–4096 px, до "+state.uploadLimits["video/mp4"]+" МБ." :
      rule.video_resolutions ? " Видеореференсы доступны в "+rule.video_resolutions.join(", ")+".":"") :
    "Войди, чтобы добавить файлы и рассчитать стоимость.";
  $("ref-files").textContent=Array.from(input.files,file=>file.name+" · "+
    (file.size<1048576 ? Math.ceil(file.size/1024)+" КБ" : (file.size/1048576).toFixed(1)+" МБ")).join("\n");
  $("clear-refs").hidden=!input.files.length;
  $("clear-refs").disabled=input.disabled;
}
function updateCheckout() {
  $("submit").textContent=state.busy ? (state.pending?"Отправляем…":"Считаем…") :
    state.pending ? "Повторить отправку · "+money(state.pending.price) :
    state.account ? "Рассчитать стоимость" : "Войти для расчёта";
  $("checkout-hint").textContent=state.pending ? "Сначала проверь историю заказа в кабинете." :
    !state.enabled ? "Только расчёт. Запуск с сайта пока недоступен." :
    "Расчёт бесплатный. Списание только после подтверждения.";
}
function resetPendingForEdit() {
  if(!state.pending)return;
  state.pending=null;
  updateCheckout();
  project("Параметры изменены. Перед новым запуском проверь историю предыдущего заказа.");
}
function syncMode(useSelection=true) {
  const mode=currentMode();
  if (!mode) return;
  const prior=useSelection?selection:{};
  options("ratio",mode.aspect_ratios.map(v=>[v,v]),prior.ratio || "9:16");
  syncResolution(prior.resolution);
  const duration=$("duration");
  const allowed=mode.durations;
  const fromSource=mode.id==="video-edit";
  duration.hidden=fromSource;
  duration.disabled=fromSource || !allowed.length;
  duration.required=!duration.disabled;
  duration.min=allowed[0] ?? "";
  duration.max=allowed.at(-1) ?? "";
  const defaultDuration=allowed.includes(5)?5:allowed[0];
  duration.value=duration.disabled?"":(allowed.includes(Number(prior.duration))?prior.duration:defaultDuration);
  $("duration-hint").textContent=fromSource?"Как у исходника":allowed.length?duration.min+"–"+duration.max+" с":"";
  $("duration-row").hidden=!mode.durations.length;
  const audio=mode.audio || [];
  $("audio-row").hidden=!audio.length;
  $("audio").disabled=audio.length<2;
  if(audio.length){
    const sound=prior.audio!==false;
    $("audio").checked=audio.includes(sound)?sound:audio[0];
  }
  $("refs").value="";
  renderReferences();
  $("prompt").maxLength=mode.prompt_max;
  updateEstimate();
}
function syncModel(desired) {
  const m=currentModel();
  options("mode",(m?.modes || []).map(x=>[x.id,modes[x.id] || x.id]),desired);
  syncMode();
}
function updateEstimate() {
  const m=currentModel(), rule=currentMode();
  if(!m || !rule){$("estimate").textContent="Каталог временно недоступен.";return;}
  const size=rule.upscales?.[$("resolution").value]?.[$("ratio").value];
  const quality=$("quality-hint");
  quality.hidden=!size;
  quality.textContent=size?`${size[0]}×${size[1]}. Апскейл после генерации в 1080p.`:"";
  if(rule.id==="video-edit"){
    $("estimate").textContent="Цена учитывает длительность исходного видео. Загрузи файл для точного расчёта.";
    return;
  }
  const duration=$("duration");
  const allowed=rule.durations;
  duration.setCustomValidity(!allowed.length || allowed.includes(duration.valueAsNumber)?"":
    "Выбери длительность в секундах. Доступно: "+allowed.join(", ")+".");
  if(!duration.validity.valid){$("estimate").textContent="Укажи допустимую длину для расчёта.";return;}
  const resolution=$("resolution").value;
  const mult={"4K":2,"4k":4}[resolution]||1;
  const seconds=allowed.length?duration.valueAsNumber:1;
  const price=rule.prices?.[resolution]?.[seconds];
  if(rule.prices && price==null){
    $("estimate").textContent="Точную цену покажет расчёт перед запуском.";
    return;
  }
  const estimate=price ?? (rule.credit_rates?.[resolution] ?? m.credit_rate) * mult * seconds;
  $("estimate").textContent=(state.account && m.available?"Ориентир: ":"Пример: ")+money(estimate)+
    (referenceRule(rule).videos[1]?" без входного видео.":" за выбранные настройки.")+
    (m.available?"":" Модель не подключена на этом стенде.");
}
function renderModels() {
  const list=$("model-list");
  list.replaceChildren();
  for(const item of state.models) {
    if(state.kind!=="all" && !item.modes.some(mode=>mode.output===state.kind))continue;
    const row=node("div",undefined,"model");
    row.append(button(item.name,()=>{$("model").value=item.id;resetPendingForEdit();syncModel();storeSelection();$("composer").scrollIntoView();}));
    const textMode=item.modes.find(mode=>mode.id==="text-to-video");
    const example=textMode?.prices?.["720p"]?.[5];
    const label=example!=null ? money(example)+" за 5 с, 720p" :
      money(item.credit_rate)+(item.unit==="second"?" / с":" / кадр");
    row.append(node("span",label));
    list.append(row);
  }
  if(!list.children.length)list.append(node("p","Подходящих моделей пока нет.","quiet"));
}
function renderGallery(items) {
  $("gallery-grid").replaceChildren(...items.map(item=>{
    const tile=button("",()=>{
      $("prompt").value=item.prompt;
      project("Описание из примера добавлено. Его можно изменить.");
      resetPendingForEdit();$("composer").scrollIntoView();
    },"tile");
    const img=node("img");img.src=item.url;img.alt="";img.loading="lazy";
    tile.append(img,node("span",item.title)); return tile;
  }));
}

const topupStatus=text=>{$("topup-status").textContent=text;};
const topupLabels={creating:"Счёт создаётся",pending:"Ожидает оплаты",succeeded:"Оплачено",canceled:"Оплата отменена",failed:"Счёт не создан"};
const packageLabel=pack=>pack.plan==="generation-140" || pack.kind==="generation" ? "Один обычный ролик" : money(pack.credits);

function packageExamples(pack) {
  const list=node("ul",undefined,"quiet");
  for(const sample of pack.examples)list.append(node("li",sample.count+" × "+sample.label+
    (pack.kind==="credits" ? " · по "+money(sample.credits)+
      (sample.remaining==null?"":" · остаток "+money(sample.remaining)) : "")));
  return list;
}

function renderMonthlyCatalog(packs) {
  const catalog=$("monthly-catalog");
  catalog.hidden=!packs.length;
  $("monthly-plans").replaceChildren(...packs.map(pack=>{
    const details=node("details",undefined,"plan-details");
    details.append(node("summary",rubles.format(pack.kopecks/100)+" · "+packageLabel(pack)+
      (pack.bonus_credits ? " · бонус включён: "+money(pack.bonus_credits) : "")),packageExamples(pack));
    return details;
  }));
}

function showSbpResult(invoice) {
  const label=invoice.refunded_kopecks ? "Возврат "+rubles.format(invoice.refunded_kopecks/100) : topupLabels[invoice.status];
  topupStatus(label+" · "+packageLabel(invoice)+" · "+rubles.format(invoice.kopecks/100)+
    (invoice.expires_at ? " · до "+localDate.format(new Date(invoice.expires_at)) : ""));
}

async function checkSbp(ident) {
  const invoice=await api("payments/sbp/"+ident+"/check",{method:"POST"});
  if(ident===topupReturn){
    topupReturn=null;
    try { sessionStorage.removeItem("reelseex-topup-return"); } catch {}
  }
  state.account=await api("account");
  renderAccount();
  const data=await api("payments/");
  renderTopup(data);
  showSbpResult(invoice);
}

async function runTopup(control, action) {
  if(control.disabled)return;
  control.disabled=true;topupStatus("");
  try {await action();} catch(e) {topupStatus(e.message);}
  finally {control.disabled=false;}
}

function renderTopup(data) {
  const area=$("topup-methods");
  area.replaceChildren();
  if(!state.enabled)area.append(node("p","Пополнение доступно для общего баланса ReelseeX. Использовать кредиты можно в боте.","quiet"));
  if(!telegramMiniApp)renderSbp(area,data);
  if(data.stars.length){
    area.append(node("h3",data.stars_days?"Telegram Stars · 30 дней":"Telegram Stars · разово"));
    if(data.stars_days)area.append(node("p","Срок с оплаты. Продление вручную, без автосписаний.","quiet"));
    for(const pack of data.stars){
      const pay=button(money(pack.credits)+" · "+pack.stars+" ⭐",()=>runTopup(pay,async()=>{
        const reply=await api("payments/stars",{method:"POST",json:{credits:pack.credits}});
        location.assign(reply.url);
      }));
      area.append(pay);
    }
    const refresh=button("Обновить баланс",()=>runTopup(refresh,async()=>{
      state.account=await api("account");renderAccount();topupStatus("Баланс "+money(state.account.total_credits));
    }));
    const controls=node("div");controls.append(refresh);area.append(controls);
  }
}

function renderSbp(area,data) {
  area.append(node("h3","СБП через ЮKassa"));
  const plans=data.monthly_plans || [];
  const packs=plans.length ? plans : data.sbp;
  if(plans.length){
    const terms=node("a","Условия пакетов");terms.href=root+"package-terms";
    area.append(node("p","Пакет действует 30 дней с оплаты. Продление вручную.","quiet"),terms);
  }
  const open=data.recent.some(row=>row.status==="creating"||row.status==="pending");
  if(!packs.length){
    area.append(node("p","Оплата по СБП пока недоступна.","quiet"));
    if(data.sbp_preview?.length){
      const list=node("ul","", "quiet");
      for(const pack of data.sbp_preview){
        const bonus=pack.bonus_credits ? " (из них "+money(pack.bonus_credits)+" бонусом)" : "";
        list.append(node("li",rubles.format(pack.kopecks/100)+" · "+money(pack.credits)+bonus));
      }
      area.append(list);
    }
  } else if(!open){
    const form=node("form");
    const label=node("label",plans.length?"Пакет на 30 дней":"Пакет кредитов");label.htmlFor="sbp-pack";
    const select=node("select");select.id="sbp-pack";
    select.replaceChildren(...packs.map(pack=>new Option(packageLabel(pack)+" · "+rubles.format(pack.kopecks/100),pack.id || pack.credits)));
    const chosenPack=()=>packs.find(p=>String(p.id || p.credits)===select.value);
    const bonus=node("p","","quiet");bonus.setAttribute("aria-live","polite");
    const examples=node("details");
    const updateBonus=()=>{
      const pack=chosenPack();
      const credits=pack?.bonus_credits || 0;
      bonus.hidden=!credits;
      bonus.textContent=credits?"В пакет входит бонус "+money(credits):"";
      if(pack?.examples)examples.replaceChildren(node("summary","Что входит в пакет"),packageExamples(pack));
    };
    select.addEventListener("change",updateBonus);
    updateBonus();
    form.append(label,select,bonus);
    if(plans.length)form.append(examples);
    const email=node("input");email.id="receipt-email";email.type="email";email.autocomplete="email";email.maxLength=254;
    if(data.receipt_email){
      const emailLabel=node("label","Email для чека");emailLabel.htmlFor=email.id;
      email.required=true;form.append(emailLabel,email);
    }
    const pay=node("button","Оплатить через СБП","button primary full");pay.type="submit";form.append(pay);
    let id=null;
    form.onsubmit=event=>{
      event.preventDefault();
      runTopup(pay,async()=>{
        id ||= crypto.randomUUID();
        const pack=chosenPack();
        const spec={id,...(pack.id ? {plan:pack.id} : {credits:pack.credits}),
          expected_kopecks:pack.kopecks,email:email.value.trim()||null};
        try {
          const invoice=await api("payments/sbp",{method:"POST",json:spec});
          if(invoice.url)location.assign(invoice.url);
          else {renderTopup(await api("payments/"));showSbpResult(invoice);}
        } catch(e) {
          if(e.status===409 || e.status===503)renderTopup(await api("payments/"));
          throw e;
        }
      });
    };
    area.append(form);
  }
  for(const row of data.recent){
    const group=node("div",undefined,"history-row");
    const desc=row.refunded_kopecks ? "Возврат "+rubles.format(row.refunded_kopecks/100) : topupLabels[row.status];
    group.append(node("span",packageLabel(row)+" · "+rubles.format(row.kopecks/100)+" · "+desc+
      (row.expires_at ? " · до "+localDate.format(new Date(row.expires_at)) : "")));
    if(row.url){const a=node("a","К оплате","button outline");a.href=row.url;group.append(a);}
    if(row.status==="creating"||row.status==="pending"){
      const check=button("Проверить",()=>runTopup(check,()=>checkSbp(row.id)));group.append(check);
    }
    area.append(group);
  }
}

async function openTopup(returnId) {
  const dialog=$("topup-dialog");
  $("topup-methods").replaceChildren();topupStatus("Загружаем способы оплаты…");
  if(!dialog.open)dialog.showModal();
  try {
    if(returnId)await checkSbp(returnId);
    else {renderTopup(await api("payments/"));topupStatus("");}
  } catch(e) {topupStatus(e.message);}
}

function renderAccount() {
  const area=$("profile-data");
  $("account-button").textContent=state.account ? "Кабинет" : "Войти";
  renderReferences();updateCheckout();updateEstimate();
  if(!state.account) {
    area.replaceChildren(node("p","История и баланс доступны после входа."),button("Войти или зарегистрироваться",showLogin));
    return;
  }
  const u=state.account;
  area.replaceChildren(node("p",u.name || "Пользователь"),node("p","Баланс "+money(u.total_credits ?? u.credits)),
    node("p","Доступно для генерации "+money(u.credits),"quiet"));
  if(!u.telegram)area.append(node("p","Привяжи тот же Telegram, которым пользуешься в боте. В кабинет подтянутся его баланс и история студии."));
  if(u.linked.includes("google"))area.append(node("p","Google подключён.","quiet"));
  for(const pack of u.packages || [])area.append(node("p",(pack.kind==="generation" ? pack.remaining+" ролик" : money(pack.remaining))+
    " · до "+localDate.format(new Date(pack.expires_at)),"quiet"));
  if(u.telegram)area.append(node("p","Telegram подключён.","quiet"),
    button(u.packages?.length?"Продлить пакет вручную":state.monthlyPlans.length?"Купить или продлить пакет":"Пополнить баланс",()=>openTopup()));
  for(const [provider,label] of [["telegram","Telegram"],["google","Google"]]) {
    if(!u.linked.includes(provider) && (provider!=="telegram" || !u.telegram)) {
      if(state.auth[provider])area.append(button("Привязать "+label,()=>auth(provider,"link")));
      else area.append(node("p","Привязка "+label+" пока недоступна на этом стенде.","quiet"));
    }
  }
  area.append(button("Выйти",async()=>{
    try {await api("auth/logout",{method:"POST"});state.account=null;state.pending=null;clearMusicAccount();takeAuthDraft();project("");$("prompt").value="";$("refs").value="";renderAccount();}
    catch(e){project(e.message);}
  }));
  const history=node("div");
  history.setAttribute("role","status");
  const refresh=button("Обновить баланс и историю",async()=>{
    refresh.disabled=true;
    try {
      const account=await api("account");
      if(state.account===u){state.account=account;renderAccount();}
    } catch(e){history.textContent=e.message;}
    finally {refresh.disabled=false;}
  });
  area.append(node("h3","История студии"),refresh,history);
  api("history").then(({items})=>{
    if(!items.length)history.append(node("p","Заказов в студии пока нет.","quiet"));
    for(const entry of items) {
      const row=node("div",undefined,"history-row");
      const labels={done:"Готово",error:"Ошибка",running:"В работе",queued:"В очереди"};
      const historicalModel=state.models.find(model=>model.id===entry.model)?.name || entry.model;
      const details=["№"+entry.id,labels[entry.status]||entry.status,historicalModel,
        entry.resolution && resolutionLabel(entry.resolution),
        Number.isInteger(entry.credits) && money(entry.credits)];
      row.append(node("span",details.filter(Boolean).join(" · ")));
      if(entry.url){const a=node("a","Скачать");a.href=entry.url;row.append(a);}
      history.append(row);
    }
  }).catch(e=>{history.textContent=e.message;});
}

async function submitProject(event) {
  event.preventDefault();
  if(state.busy)return;
  if(!state.account){storeSelection();showLogin();return;}
  const prompt=$("prompt");
  const length=prompt.value.trim().length;
  if(length<prompt.minLength || length>prompt.maxLength){
    project("Добавь описание от "+prompt.minLength+" до "+prompt.maxLength+" символов без пробелов по краям.");
    prompt.focus();return;
  }
  if (!$("form").reportValidity()) return;
  const model=currentModel(), mode=currentMode();
  if(!model || !mode || !model.available){project("Модель недоступна на этом стенде.");return;}
  const spec={model:model.id,mode:mode.id,aspect_ratio:$("ratio").value,resolution:$("resolution").value,prompt:$("prompt").value.trim()};
  if(!$("duration").disabled)spec.duration=$("duration").valueAsNumber;
  if(mode.audio?.length)spec.audio=$("audio").checked;
  const references=referenceRule(mode);
  const files=references.max_files ? [...$("refs").files] : [];
  const problem=referenceProblem(files,references,true);
  if(problem){project(problem);return;}
  state.busy=true;
  $("confirm-dialog").returnValue="cancel";
  const workspace=document.querySelector(".workspace");
  workspace.inert=true;
  $("account-button").disabled=true;
  $("profile").inert=true;
  $("submit").disabled=true;updateCheckout();renderReferences();project("");
  try {
    // Following an ambiguous send, repeat the same checkout including client_id and uploaded references.
    if(!state.pending) {
      spec.reference_ids=[];
      for(const file of files){
        const uploaded=await api("references",{method:"POST",body:file,headers:{"Content-Type":referenceMime(file)}});
        spec.reference_ids.push(uploaded.id);
        if(mode.id==="video-edit" && uploaded.kind==="video")spec.duration=Math.round(uploaded.duration);
      }
      const quote=await api("quote",{method:"POST",json:spec});
      if(quote.resolution!==spec.resolution || (quote.effective_model && quote.effective_model!==model.id))
        throw new Error("Параметры расчёта изменились. Обнови страницу и рассчитай стоимость снова.");
      const size=quote.output_dimensions;
      const quality=resolutionLabel(quote.resolution)+(size?` (${size.width}×${size.height})`:"");
      const account=state.account;
      if(!account)return;
      const pass=$("generation-pass");pass.checked=false;
      const allowed=Boolean(state.enabled && account.telegram);
      const needsLink=Boolean(state.enabled && !account.telegram);
      const canUsePass=Boolean(allowed && quote.generation_pass_eligible && account.generation_passes);
      $("generation-pass-row").hidden=!canUsePass;
      $("confirm-link").hidden=!needsLink || !state.auth.telegram;
      $("confirm-bot").hidden=!allowed;
      let canSubmit=false;
      $("confirm-details").textContent=[model.name,modes[mode.id],spec.aspect_ratio,quality,
        spec.duration && spec.duration+" с",
        typeof spec.audio==="boolean" && (spec.audio?"со звуком":"без звука"),
        quote.billable_input_seconds ? "+ "+quote.billable_input_seconds+" с исходника" : ""].filter(Boolean).join(" · ");
      $("confirm-cancel").textContent=state.enabled ? "Отмена" : "Готово";
      const renderConfirmation=()=>{
        const usingPass=canUsePass && pass.checked;
        canSubmit=allowed && (usingPass || account.credits>=quote.price);
        $("confirm-title").textContent=canSubmit ? "Подтвердить заказ" : "Стоимость проекта";
        $("confirm-price").textContent=usingPass ? "1 ролик из пакета" : money(quote.price);
        $("confirm-info").textContent="Доступно для генерации "+money(account.credits)+". "+
          (!state.enabled ? "Запуск с сайта пока недоступен. Кредиты не списаны." :
            needsLink ? (state.auth.telegram ? "Привяжи Telegram для доставки. После возврата выбери файлы заново." :
              "Привязка Telegram сейчас недоступна.") :
            usingPass ? "При запуске используем один ролик из пакета." :
            !canSubmit && canUsePass ? "Можно использовать пакет на один ролик." :
            !canSubmit ? "Для запуска не хватает "+money(quote.price-account.credits)+" Пополни баланс в кабинете." :
            "Кредиты спишутся при запуске.");
        $("confirm-profile").hidden=!allowed || canSubmit || canUsePass;
        $("confirm-submit").hidden=$("confirm-submit").disabled=!canSubmit;
        $("confirm-submit").textContent=usingPass ? "Создать по пакету" : "Создать за "+money(quote.price);
      };
      pass.onchange=renderConfirmation;
      renderConfirmation();
      const dialog=$("confirm-dialog");
      dialog.showModal();
      const confirmed=await new Promise(resolve=>dialog.addEventListener("close",()=>resolve(dialog.returnValue==="confirm"),{once:true}));
      if(!canSubmit || !confirmed){
        project("Стоимость "+money(quote.price)+" Заказ не запускался.");
        if(dialog.returnValue==="link" && needsLink && state.auth.telegram)await auth("telegram","link",true);
        if(dialog.returnValue==="profile")$("profile").scrollIntoView();
        return;
      }
      state.pending={...spec,price:quote.price,quote_id:quote.quote_id,client_id:crypto.randomUUID()};
      if(canUsePass && pass.checked)state.pending.use_generation_pass=true;
    }
    updateCheckout();
    const result=await api("generations",{method:"POST",json:state.pending});
    state.pending=null;
    project(result.status==="error" ? (result.error || "Заказ не запустился. Проверь историю и баланс в кабинете.") :
      result.status==="done" ? "Заказ №"+result.id+" готов. Скачать результат можно в кабинете." :
      "Заказ №"+result.id+" принят. Статус можно проверить в кабинете.");
    const owner=state.account;
    const updated=await api("account").catch(()=>null);
    if(state.account===owner){state.account=updated || owner;renderAccount();}
  } catch(e) {
    if(e.status && e.status<500)state.pending=null;
    project(e.message+(state.pending?" Повтори отправку тем же действием.":""));
  } finally {
    state.busy=false;workspace.inert=false;
    $("account-button").disabled=false;
    $("profile").inert=false;
    $("submit").disabled=false;updateCheckout();renderReferences();
    if(!$("login-dialog").open && $("confirm-dialog").returnValue!=="profile"){
      $("submit").focus({preventScroll:true});
      $("project-status").scrollIntoView({block:"nearest"});
    }
  }
}

$("account-button").onclick=()=>state.account?$("profile").scrollIntoView():showLogin();
$("profile-login").onclick=showLogin;
$("telegram-login").onclick=()=>auth("telegram","login");
$("google-login").onclick=()=>auth("google","login");
$("model").onchange=()=>{resetPendingForEdit();syncModel();storeSelection();};
$("mode").onchange=()=>{resetPendingForEdit();syncMode();storeSelection();};
$("duration").oninput=()=>{resetPendingForEdit();updateEstimate();};
$("prompt").oninput=resetPendingForEdit;
$("clear-refs").onclick=()=>{$("refs").value="";$("refs").onchange();$("refs").focus();};
for(const id of ["ratio","resolution","duration","audio","prompt"])$(id).onchange=()=>{
  resetPendingForEdit();
  if(id==="ratio")syncResolution($("resolution").value);
  if(id==="ratio" || id==="resolution"){
    const rule=referenceRule();
    const input=$("refs");
    const files=[...input.files];
    if(rule?.video_resolutions && !rule.videos[1] && files.some(file=>referenceMime(file)==="video/mp4")){
      const compatible=new DataTransfer();
      for(const file of files)if(referenceMime(file)!=="video/mp4")compatible.items.add(file);
      input.files=compatible.files;
      project("Видео убрано из выбора. Видеореференсы доступны в "+rule.video_resolutions.join(", ")+".");
    }
    renderReferences();
  }
  storeSelection();updateEstimate();
};
$("refs").onchange=()=>{
  const pending=state.pending;
  resetPendingForEdit();
  renderReferences();
  const rule=referenceRule();
  const problem=rule ? referenceProblem([...$("refs").files],rule) : "";
  if(problem || !pending)project(problem);
};
const dropzone=$("refs-drop");
dropzone.addEventListener("dragover",event=>{
  event.preventDefault();
  const allowed=!$("refs").disabled && event.dataTransfer.types.includes("Files");
  event.dataTransfer.dropEffect=allowed?"copy":"none";
  dropzone.classList.toggle("is-dragging",allowed);
});
dropzone.addEventListener("dragleave",event=>{
  if(!dropzone.contains(event.relatedTarget))dropzone.classList.remove("is-dragging");
});
dropzone.addEventListener("drop",event=>{
  event.preventDefault();
  dropzone.classList.remove("is-dragging");
  if($("refs").disabled || !event.dataTransfer.files.length)return;
  const problem=referenceProblem([...event.dataTransfer.files],referenceRule());
  if(problem){project(problem);return;}
  $("refs").files=event.dataTransfer.files;
  $("refs").onchange();
});
$("form").onsubmit=submitProject;
$("filters").onclick=e=>{
  if(!e.target.dataset.kind)return;
  state.kind=e.target.dataset.kind;for(const b of $("filters").children)b.setAttribute("aria-pressed",String(b===e.target));renderModels();
};

const music = {tools:[], uploadMb:15, draft:null, busy:false, timer:null, revision:0};
const musicStates = {queued:"В очереди",running:"Обрабатывается",done:"Готово",error:"Ошибка"};
const musicMessage = text => {$("music-feedback").textContent=text;};

function clearMusicAccount() {
  $("music-form").reset();
  changeMusicModel();
  musicMessage(music.tools.some(tool=>tool.credits!==null)?"":"Запуск Suno пока недоступен.");
  void refreshMusicHistory();
}

function changeMusicMode() {
  const mode=$("music-mode").value;
  const upload=["cover","extend","split"].includes(mode);
  const show={
    prompt:["song","instrumental"].includes(mode), style:mode!=="split",
    lyrics:["lyrics","cover","extend"].includes(mode), duration:mode==="lyrics",
    continue:mode==="extend", audio:upload
  };
  for(const [field,visible] of Object.entries(show)) {
    $("music-"+field+"-row").hidden=!visible;
    $("music-"+field).disabled=!visible;
  }
  $("music-lyrics").required=mode==="lyrics";
  $("music-style").required=["song","instrumental"].includes(mode);
  $("music-continue").required=mode==="extend";
  $("music-audio").required=upload;
  music.revision+=1;
  music.draft=null;
  $("music-confirm").hidden=true;
}

function changeMusicModel() {
  const tool=music.tools.find(item=>item.id===$("music-model").value);
  if(!tool)return;
  options("music-mode",tool.modes.map(mode=>[mode.id,mode.label]));
  $("music-mode-row").hidden=tool.modes.length<2;
  $("music-prompt").placeholder=tool.example;
  changeMusicMode();
}

function showMusicCatalog(data) {
  music.tools=data.tools;
  music.uploadMb=data.upload_mb;
  const area=$("music-tools");
  area.replaceChildren();
  for(const tool of data.tools) {
    const card=node("div",undefined,"music-tool");
    card.append(node("h3",tool.name),node("p",tool.description,"quiet"),node("p",tool.example,"quiet"));
    if(tool.credits!==null)card.append(node("p",money(tool.credits),"music-price"));
    area.append(card);
  }
  $("music-form").hidden=!data.available;
  if(!data.available)musicMessage("Запуск Suno пока недоступен.");
  $("music-audio-hint").textContent=`До ${data.upload_mb} МБ, до ${data.max_seconds/60} минут. Используй трек, на который у тебя есть права.`;
  options("music-model",data.tools.map(tool=>[tool.id,tool.name]));
  changeMusicModel();
}

function drawMusicHistory(items) {
  const area=$("music-history");
  area.replaceChildren();
  if(!items.length)area.append(node("p","Музыкальных заказов пока нет.","quiet"));
  for(const item of items) {
    const row=node("div",undefined,"music-history-item");
    const tool=music.tools.find(tool=>tool.id===item.model);
    row.append(node("p",(tool?.name||"Suno")+" · "+musicStates[item.status]+" · "+money(item.credits)));
    if(item.error)row.append(node("p",item.error,"quiet"));
    if(item.track_expired)row.append(node("p","Срок хранения дорожек истёк.","quiet"));
    if(item.tracks.length) {
      const tracks=node("div",undefined,"music-tracks");
      for(const track of item.tracks) {
        const link=node("a","Скачать: "+track.label,"button outline");
        link.href=root+"music/"+encodeURIComponent(item.id)+"/tracks/"+encodeURIComponent(track.index);
        link.download="suno-"+track.index+".mp3";
        tracks.append(link);
      }
      row.append(tracks);
    }
    area.append(row);
  }
}

async function refreshMusicHistory() {
  clearTimeout(music.timer);
  const area=$("music-history");
  if(!state.account) {
    area.replaceChildren(button("Войти для просмотра истории",showLogin));
    return;
  }
  try {
    const {items}=await api("music/history");
    drawMusicHistory(items);
    if(items.some(item=>item.status==="queued"||item.status==="running")){
      music.timer=setTimeout(refreshMusicHistory,12000);
    }
  } catch(e){area.replaceChildren(node("p",e.message,"quiet"));}
}

async function confirmMusic() {
  if(!music.draft||music.busy)return;
  music.busy=true;
  const draft=music.draft;
  $("music-confirm").querySelectorAll("button").forEach(control=>{control.disabled=true;});
  try {
    const result=await api("music/"+draft.id+"/confirm",{method:"POST"});
    music.draft=null;
    $("music-confirm").hidden=true;
    musicMessage(result.status==="error" ? result.error : "Заказ принят. Ход работы и все дорожки появятся в истории Suno.");
    await refreshMusicHistory();
    state.account=await api("account");
    renderAccount();
  } catch(e) {
    musicMessage(e.message);
    $("music-confirm").querySelectorAll("button").forEach(control=>{control.disabled=false;});
  } finally {music.busy=false;}
}

async function quoteMusic(event) {
  event.preventDefault();
  if(music.busy)return;
  if(!state.account){showLogin();return;}
  const spec={model:$("music-model").value,mode:$("music-mode").value};
  for(const field of ["prompt","style","lyrics","duration","continue"]) {
    const input=$("music-"+field);
    if(input.disabled||!input.value.trim())continue;
    spec[field==="continue"?"continue_at":field]=input.type==="number"?Number(input.value):input.value.trim();
  }
  const audio=$("music-audio").disabled?null:$("music-audio").files[0];
  if(audio && audio.size>music.uploadMb*1024*1024){musicMessage("Аудиофайл превышает лимит.");return;}
  const revision=music.revision;
  music.busy=true;
  $("music-quote").disabled=true;
  $("music-confirm").hidden=true;
  music.draft=null;
  musicMessage("Проверяю параметры и цену…");
  try {
    const source=audio ? (await api("music/source",{method:"POST",body:audio,
                                                   headers:{"Content-Type":"application/octet-stream"}})).source : null;
    const draft=await api("music/quote",{method:"POST",json:{spec,source}});
    if(revision!==music.revision){musicMessage("Параметры изменились. Рассчитай цену ещё раз.");return;}
    music.draft=draft;
    const area=$("music-confirm");
    area.replaceChildren(node("strong","Стоимость "+money(draft.credits)),
      button("Подтвердить заказ",confirmMusic,"button primary"),
      button("Отмена",()=>{music.draft=null;area.hidden=true;}));
    area.hidden=false;
    musicMessage("");
  } catch(e){musicMessage(e.message);}
  finally{music.busy=false;$("music-quote").disabled=false;}
}

$("music-history-refresh").onclick=refreshMusicHistory;
$("music-form").onsubmit=quoteMusic;
$("music-model").onchange=changeMusicModel;
$("music-mode").onchange=changeMusicMode;
$("music-form").addEventListener("input",event=>{
  if(event.target.id==="music-model"||event.target.id==="music-mode")return;
  music.revision+=1;
  music.draft=null;
  $("music-confirm").hidden=true;
});

(async()=>{
  const results=await Promise.allSettled([api("catalog"),api("auth/status"),api("account"),api("music/catalog")]);
  if(results[0].status==="fulfilled"){
    const d=results[0].value; state.models=d.models;state.enabled=d.generation_enabled;state.uploadLimits=d.upload_limits;
    $("availability").hidden=state.enabled;
    state.monthlyPlans=d.monthly_plans || [];
    $("version").textContent="Studio "+d.version;
    renderGallery(d.showcase);renderModels();
    renderMonthlyCatalog(telegramMiniApp ? [] : state.monthlyPlans);
    options("model",d.models.map(m=>[m.id,m.name]),selection.model);
    syncModel(selection.mode);
    if(state.models.length)storeSelection();
  } else project("Каталог недоступен. Обнови страницу.");
  if(results[1].status==="fulfilled"){
    state.auth=results[1].value.providers;
    if($("login-dialog").open)showLogin();
  }
  if(results[2].status==="fulfilled")state.account=results[2].value;
  renderAccount();
  if(results[3].status==="fulfilled")showMusicCatalog(results[3].value);
  else $("music-tools").textContent="Каталог Suno сейчас недоступен.";
  void refreshMusicHistory();
  const topup=new URLSearchParams(location.search).get("topup");
  if(!telegramMiniApp && topup && /^[\da-f-]{36}$/.test(topup)){
    topupReturn=topup;
    try { sessionStorage.setItem("reelseex-topup-return",topup); } catch {}
    history.replaceState(null,"",location.pathname+"#profile");
  }
  const outcome=new URLSearchParams(location.search).get("auth");
  if(outcome){
    const draft=takeAuthDraft();
    if(draft)$("prompt").value=draft.prompt;
    const target=draft?.profile || (!telegramMiniApp && topupRequested) ? "profile" : "composer";
    history.replaceState(null,"",location.pathname+"#"+target);
    requestAnimationFrame(()=>$(target).scrollIntoView());
    if(outcome==="ok")project(state.account ? "Вход подтверждён."+(draft?.hadFiles?" Выбери файлы заново.":"") :
      "Сессия не открылась. Войди снова, чтобы добавить файлы.");
    else {showLogin();$("login-status").textContent=outcome==="cancelled"?"Вход отменён.":"Вход или привязка не подтверждены. Попробуй снова.";}
  }
  if(!telegramMiniApp && topupReturn && /^[\da-f-]{36}$/.test(topupReturn)){
    if(state.account?.telegram)await openTopup(topupReturn);
    else if(!state.account && !$("login-dialog").open)showLogin();
  } else if(!telegramMiniApp && topupRequested){
    if(state.account?.telegram){
      topupRequested=false;
      try {sessionStorage.removeItem("reelseex-topup-intent");} catch {}
      const url=new URL(location.href);
      url.searchParams.delete("payment");
      url.hash="profile";
      history.replaceState(null,"",url);
      await openTopup();
    } else if(!state.account && !$("login-dialog").open)showLogin();
  }
})();
