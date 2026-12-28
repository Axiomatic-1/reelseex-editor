"use strict";
// Localize product copy only; never translate keys, prompt values, account names or file names.
const studioText = v => globalThis.ReelseexLocale?.t(v) ?? v;
const studioFormat = globalThis.ReelseexLocale?.format || "ru-RU";
const root = "/web-studio/";
const $ = id => document.getElementById(id);

// Translate only the authored hint; the prompt value may contain a restored draft.
const promptField = $("prompt");
if (globalThis.ReelseexLocale?.lang === "en" && promptField?.hasAttribute("placeholder"))
  promptField.placeholder = studioText(promptField.placeholder);
const modes = {"text-to-video":studioText("Видео по описанию"), "image-to-video":studioText("Оживить фото"), "reference-to-video":studioText("Видео с референсами"),
  "video-edit":studioText("Изменить видео"), "text-to-image":studioText("Изображение по описанию"), "image-edit":studioText("Изменить изображение")};
const state = {models:[], monthlyPlans:[], uploadLimits:{}, account:null, auth:{}, enabled:false, kind:"all", pending:null, busy:false};
let selection = {};
let topupReturn = null;
let cabinetSessionExpired = false;
const query = new URLSearchParams(location.search);
const planId = value => typeof value === "string" && /^[a-z0-9-]{1,48}$/.test(value) ? value : null;
const planPath = root+"sbp";
let planEntry = [planPath, planPath+"/"].includes(location.pathname) || query.get("payment") === "sbp";
let selectedPlan = planEntry ? planId(query.get("package")) : null;
const isMiniApp = () => /(?:^|[#&?])tgWebApp(?:Data|Platform|Version)=/.test(location.hash + location.search) ||
  Boolean(window.Telegram?.WebApp?.initData);
const isTelegramSurface = () => isMiniApp() ||
  Boolean(window.TelegramWebviewProxy || typeof window.external?.notify === "function");
// Telegram iOS also injects TelegramWebviewProxy into its ordinary link browser.
let knownMiniApp = isMiniApp();
const canShowPlanEntry = () => planEntry && !knownMiniApp && !isMiniApp();
let telegramMiniApp = isTelegramSurface();
try {
  if(knownMiniApp)sessionStorage.setItem("reelseex-direct-mini-app","1");
  else knownMiniApp=sessionStorage.getItem("reelseex-direct-mini-app")==="1";
  if(telegramMiniApp)sessionStorage.setItem("reelseex-telegram-mini-app","1");
  else telegramMiniApp=sessionStorage.getItem("reelseex-telegram-mini-app")==="1";
  selection = JSON.parse(sessionStorage.getItem("reelseex-studio-selection") || "{}");
  topupReturn = sessionStorage.getItem("reelseex-topup-return");
} catch {}
if(canShowPlanEntry()){
  document.body.classList.add("sbp-entry-on");
  $("sbp-entry").hidden=false;
}
const node=(tag,text,cls)=>{const e=document.createElement(tag); if(text!==undefined)e.textContent=text; if(cls)e.className=cls; return e;};
const button=(text,action,cls="outline")=>{const e=node("button",text,cls);e.type="button";e.addEventListener("click",action);return e;};
const project=text=>{$("project-status").textContent=text;};
const money = n => new Intl.NumberFormat(studioFormat).format(n) + studioText(" кр.");
const rubles = new Intl.NumberFormat(studioFormat,{style:"currency",currency:"RUB"});
const localDate = new Intl.DateTimeFormat(studioFormat,{dateStyle:"medium",timeStyle:"short"});

async function api(path, options={}) {
  const request = {...options, credentials:"same-origin", cache:"no-store", headers:{...options.headers}};
  if((telegramMiniApp || isTelegramSurface()) && (path==="account" || path.startsWith("payments/"))) request.headers["X-Reelseex-Surface"]="telegram-mini-app";
  if (state.account?.csrf && request.method && request.method!=="GET") request.headers["X-CSRF-Token"]=state.account.csrf;
  if (options.json!==undefined) {request.headers["Content-Type"]="application/json";request.body=JSON.stringify(options.json);}
  const reply=await fetch(root+path,request);
  if (!reply.ok) {
    const data=await reply.json().catch(()=>({}));
    if(reply.status===401 && state.account){
      cabinetSessionExpired=state.account.personal_cabinet===true;
      clearDirectSbp();
      state.account=null;state.pending=null;renderAccount();clearMusicAccount();
      if(planEntry && !telegramMiniApp){
        $("topup-dialog").close();
        renderPlanEntry(cabinetSessionExpired ?
          studioText("Сессия кабинета истекла. Открой «Баланс» в боте и получи новую личную ссылку.") :
          studioText("Сессия истекла. Выбранный пакет сохранён — войди снова."));
      }else showLogin();
    }
    if(reply.status===402 && !telegramMiniApp && state.account?.telegram && !path.startsWith("payments/"))
      requestTopup();
    throw Object.assign(new Error((globalThis.ReelseexLocale?.error(data.message,reply.status,data.error) || data.message) || studioText("Не удалось выполнить запрос.")),{status:reply.status,code:data.error});
  }
  return reply.json();
}

let wantsTopup=false, resumeAudioSong=false, authBusy=false;
function syncAuthButtons() {
  for(const provider of ["telegram","google"]) $(provider+"-login").disabled=authBusy || !state.auth[provider];
}
function showLogin() {
  if($("topup-dialog").open)$("topup-dialog").close();
  const labels={telegram:"Telegram",google:"Google"};
  const unavailable=Object.entries(labels).filter(([p])=>!state.auth[p]).map(([,label])=>label);
  syncAuthButtons();
  if(!authBusy)$("login-status").textContent=unavailable.length ? studioText("Вход через ")+unavailable.join(studioText(" и "))+studioText(" пока недоступен."):"";
  if (!$("login-dialog").open) $("login-dialog").showModal();
}
const draftKey="reelseex-studio-auth-draft";
function takeAuthDraft() {
  try {
    const raw=sessionStorage.getItem(draftKey);
    sessionStorage.removeItem(draftKey);
    const draft=JSON.parse(raw);
    if(draft && draft.expires>Date.now() && (planId(draft.planTopup) || typeof draft.prompt==="string"))return draft;
  } catch {}
}
async function auth(provider, intent, returnToComposer=false, resumeTopup=false, planTopup=null) {
  if(authBusy)return;
  authBusy=true;syncAuthButtons();
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),12000);
  const authStatus=message=>{
    if($("login-dialog").open)$("login-status").textContent=message;
    else if(planTopup && canShowPlanEntry()){
      $("sbp-entry-status").textContent=message;
      if(telegramMiniApp)$("sbp-entry-help").open=true;
    }
    else if(resumeTopup && $("topup-dialog").open)topupStatus(message);
    else project(message);
  };
  try {
    authStatus(studioText("Открываем окно входа…"));
    const redirect=await api("auth/"+provider+"/"+intent,{method:"POST",signal:controller.signal});
    storeSelection();
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(planTopup ? {
        planTopup, expires:Date.now()+10*60*1000
      } : {
        audioSong:resumeAudioSong, topup:wantsTopup || resumeTopup, prompt:$("prompt").value, expires:Date.now()+15*60*1000,
        profile:!returnToComposer && (intent==="link" || location.hash==="#profile"), hadFiles:Boolean($("refs").files.length)
      }));
    } catch {}
    location.assign(redirect.url);
  } catch(e) {
    // This timeout applies only to first-party authorization startup. Once
    // redirected, Telegram controls its own page and consent/return timing.
    authStatus(controller.signal.aborted ? studioText("Не удалось открыть окно входа за 12 секунд. Проверь подключение и повтори вход.") :
      e instanceof TypeError ? studioText("Нет связи с сервером входа. Проверь подключение и повтори вход.") : e.message);
  } finally {
    clearTimeout(timeout);authBusy=false;syncAuthButtons();
  }
}

function options(id, values, desired) {
  const select=$(id);
  select.replaceChildren(...values.map(([value,label])=>new Option(label,value)));
  if(values.some(([value])=>String(value)===String(desired))) select.value=String(desired);
}
const currentModel=()=>state.models.find(item=>item.id===$("model").value);
const currentMode=()=>currentModel()?.modes.find(item=>item.id===$("mode").value);
const resolutionLabel=value=>({"4k":"4K","2k-upscale":studioText("2K · апскейл")}[value] || value);

function syncResolution(desired) {
  const mode=currentMode();
  if(!mode)return;
  const ratio=$("ratio").value;
  const upscales=Object.keys(mode.upscales || {}).filter(value=>mode.upscales[value][ratio]);
  const resolutions=[...mode.resolutions,...upscales];
  options("resolution",resolutions.map(value=>[value,resolutionLabel(value)]),
    resolutions.includes(desired)?desired:(mode.default_resolution || "1080p"));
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
    return studioText("Видеореференсы доступны в ")+rule.video_resolutions.join(", ")+".";
  if(files.length>rule.max_files || (requireMinimum && files.length<rule.min_files))
    return studioText("Количество референсов: ")+rule.min_files+"–"+rule.max_files+".";
  if(videos>rule.videos[1] || (requireMinimum && videos<rule.videos[0]))
    return studioText("Проверь число видео MP4. Допустимо от ")+rule.videos[0]+studioText(" до ")+rule.videos[1]+".";
  const images=files.length-videos;
  if(images>rule.images[1] || (requireMinimum && images<rule.images[0]))
    return studioText("Проверь число изображений. Допустимо от ")+rule.images[0]+studioText(" до ")+rule.images[1]+".";
  const types=referenceTypes(rule);
  for(const file of files) {
    const type=referenceMime(file);
    if(!types.includes(type))return studioText("Этот формат не подходит для выбранного режима: ")+file.name+".";
    if(!file.size)return studioText("Пустой файл. Выбери другой.");
    const maxMB=state.uploadLimits[type];
    if(file.size>maxMB*1024*1024)return studioText("Файл ")+file.name+studioText(" превышает лимит ")+maxMB+studioText(" МБ.");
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
    formats.push(studioText("Фото ")+minimum+"–"+rule.images[1]);
  }
  if(rule.videos[1])formats.push("MP4 "+rule.videos.join("–")+
    (rule.video_seconds?.length ? " ("+rule.video_seconds.join("–")+studioText(" с)") : ""));
  $("ref-hint").textContent=state.account ?
    (studioText(currentMode()?.input_hint) || formats.join(" · ")+studioText(". Выбери или перетащи файлы. Загрузим при расчёте."))+
    (rule.videos[1] ? studioText(" Видео H.264, 24–60 кадров/с, каждая сторона 700–4096 px, до ")+state.uploadLimits["video/mp4"]+studioText(" МБ.") :
      rule.video_resolutions ? studioText(" Видеореференсы доступны в ")+rule.video_resolutions.join(", ")+".":"") :
    studioText("Войди, чтобы добавить файлы и рассчитать стоимость.");
  $("ref-files").textContent=Array.from(input.files,file=>file.name+" · "+
    (file.size<1048576 ? Math.ceil(file.size/1024)+studioText(" КБ") : (file.size/1048576).toFixed(1)+studioText(" МБ"))).join("\n");
  $("clear-refs").hidden=!input.files.length;
  $("clear-refs").disabled=input.disabled;
}
function updateCheckout() {
  $("submit").textContent=state.busy ? (state.pending?studioText("Отправляем…"):studioText("Считаем…")) :
    state.pending ? studioText("Повторить отправку · ")+money(state.pending.price) :
    state.account ? studioText("Рассчитать стоимость") : studioText("Войти для расчёта");
  $("checkout-hint").textContent=state.pending ? studioText("Сначала проверь историю заказа в кабинете.") :
    !state.enabled ? studioText("Только расчёт. Запуск с сайта пока недоступен.") :
    studioText("Расчёт бесплатный. Списание только после подтверждения.");
}
function resetPendingForEdit() {
  if(!state.pending)return;
  state.pending=null;
  updateCheckout();
  project(studioText("Параметры изменены. Перед новым запуском проверь историю предыдущего заказа."));
}
function syncMode(useSelection=true) {
  const mode=currentMode();
  if (!mode) return;
  const prior=useSelection && (!mode.default_resolution || selection.model===currentModel()?.id)?selection:{};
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
  const defaultDuration=mode.default_duration ?? (allowed.includes(5)?5:allowed[0]);
  duration.value=duration.disabled?"":(allowed.includes(Number(prior.duration))?prior.duration:defaultDuration);
  $("duration-hint").textContent=fromSource?studioText("Как у исходника"):allowed.length?duration.min+"–"+duration.max+studioText(" с"):"";
  $("duration-row").hidden=!mode.durations.length;
  const audio=mode.audio || [];
  $("audio-row").hidden=!audio.length;
  $("audio").disabled=audio.length<2;
  if($("audio-label"))$("audio-label").textContent=studioText(currentModel()?.id==="kling-4.5-preview"
    ? "Звук модели включён · можно убрать после получения" : "Генерировать звук");
  if(audio.length){
    const sound=prior.audio!==false;
    $("audio").checked=audio.includes(sound)?sound:audio[0];
  }
  $("refs").value="";
  renderReferences();
  const limit = mode.provider_prompt_max ?? mode.prompt_max ?? 50000;
  $("prompt-limit").textContent = studioText("Studio · до 50 000 символов. Для этой модели · до ") +
    limit.toLocaleString(studioFormat) + studioText(" символов.");
  updateEstimate();
}
function syncModel(desired) {
  const m=currentModel();
  $("model-hint").hidden=!m?.description;
  $("model-hint").textContent=studioText(m?.description) || "";
  options("mode",(m?.modes || []).map(x=>[x.id,modes[x.id] || x.id]),desired);
  syncMode();
}
function updateEstimate() {
  const m=currentModel(), rule=currentMode();
  if(!m || !rule){$("estimate").textContent=studioText("Каталог временно недоступен.");return;}
  const size=rule.upscales?.[$("resolution").value]?.[$("ratio").value];
  const quality=$("quality-hint");
  quality.hidden=!size;
  quality.textContent=size?`${size[0]}×${size[1]}${studioText(". Апскейл после генерации в 1080p.")}`:"";
  if(rule.id==="video-edit"){
    $("estimate").textContent=studioText("Цена учитывает длительность исходного видео. Загрузи файл для точного расчёта.");
    return;
  }
  const duration=$("duration");
  const allowed=rule.durations;
  duration.setCustomValidity(!allowed.length || allowed.includes(duration.valueAsNumber)?"":
    studioText("Выбери длительность в секундах. Доступно: ")+allowed.join(", ")+".");
  if(!duration.validity.valid){$("estimate").textContent=studioText("Укажи допустимую длину для расчёта.");return;}
  const resolution=$("resolution").value;
  const mult={"4K":2,"4k":4}[resolution]||1;
  const seconds=allowed.length?duration.valueAsNumber:1;
  const price=rule.prices?.[resolution]?.[seconds];
  if(rule.prices && price==null){
    $("estimate").textContent=studioText("Точную цену покажет расчёт перед запуском.");
    return;
  }
  const estimate=price ?? (rule.credit_rates?.[resolution] ?? m.credit_rate) * mult * seconds;
  $("estimate").textContent=(state.account && m.available?studioText("Ориентир: "):studioText("Пример: "))+money(estimate)+
    (referenceRule(rule).videos[1]?studioText(" без входного видео."):studioText(" за выбранные настройки."))+
    (m.available?"":studioText(" Модель не подключена на этом стенде."));
}
function renderModels() {
  const list=$("model-list");
  list.replaceChildren();
  for(const item of state.models) {
    if(state.kind!=="all" && !item.modes.some(mode=>mode.output===state.kind))continue;
    const row=node("div",undefined,"model");
    row.append(button(item.name,()=>{$("model").value=item.id;resetPendingForEdit();syncModel();storeSelection();$("composer").scrollIntoView();}));
    const textMode=item.modes.find(mode=>mode.id==="text-to-video");
    const sampleResolution=textMode?.default_resolution || "720p";
    const sampleSeconds=textMode?.default_duration || 5;
    const example=textMode?.prices?.[sampleResolution]?.[sampleSeconds];
    let label=example!=null ? money(example)+`${studioText(" за ")}${sampleSeconds}${studioText(" с, ")}${sampleResolution}` :
      money(item.credit_rate)+(item.unit==="second"?studioText(" / с"):studioText(" / кадр"));
    const defaultImage=item.modes.find(mode=>mode.id==="text-to-image" && mode.default_resolution);
    const examplePrice=textMode?.default_duration ? example : defaultImage?.prices?.[defaultImage.default_resolution]?.[1];
    if(examplePrice && state.monthlyPlans.some(plan=>plan.credits===250))
      label += ` · ${Math.floor(250/examplePrice)}${studioText(" за 250 кр.")}`;
    row.append(node("span",label));
    list.append(row);
  }
  if(!list.children.length)list.append(node("p",studioText("Подходящих моделей пока нет."),"quiet"));
}
function renderGallery(items) {
  $("gallery-grid").replaceChildren(...items.map(item=>{
    const tile=button("",()=>{
      $("prompt").value=item.prompt;
      project(studioText("Описание из примера добавлено. Его можно изменить."));
      resetPendingForEdit();$("composer").scrollIntoView();
    },"tile");
    const img=node("img");img.src=item.url;img.alt="";img.loading="lazy";
    tile.append(img,node("span",studioText(item.title))); return tile;
  }));
}

const topupStatus=text=>{$("topup-status").textContent=text;};
const topupLabels={creating:studioText("Счёт создаётся"),pending:studioText("Ожидает оплаты"),succeeded:studioText("Оплачено"),canceled:studioText("Оплата отменена"),failed:studioText("Счёт не создан")};
const packageLabel=pack=>pack.plan==="generation-140" || pack.kind==="generation" ? studioText("Один обычный ролик") : money(pack.credits);

function packageExamples(pack) {
  const list=node("ul",undefined,"quiet");
  for(const sample of pack.examples)list.append(node("li",sample.count+" × "+studioText(sample.label)+
    (pack.kind==="credits" ? studioText(" · по ")+money(sample.credits)+
      (sample.remaining==null?"":studioText(" · остаток ")+money(sample.remaining)) : "")));
  return list;
}

function renderMonthlyCatalog(packs) {
  const catalog=$("monthly-catalog");
  catalog.hidden=!packs.length;
  $("monthly-plans").replaceChildren(...packs.map(pack=>{
    const details=node("details",undefined,"plan-details");
    details.append(node("summary",rubles.format(pack.kopecks/100)+" · "+packageLabel(pack)+
      (pack.bonus_credits ? studioText(" · бонус включён: ")+money(pack.bonus_credits) : "")),packageExamples(pack));
    return details;
  }));
}

function showSbpResult(invoice) {
  const label=invoice.refunded_kopecks ? studioText("Возврат ")+rubles.format(invoice.refunded_kopecks/100) : topupLabels[invoice.status];
  topupStatus(label+" · "+packageLabel(invoice)+" · "+rubles.format(invoice.kopecks/100)+
    (invoice.expires_at ? studioText(" · до ")+localDate.format(new Date(invoice.expires_at)) : ""));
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
  if(!state.enabled)area.append(node("p",studioText("Пополнение доступно для общего баланса ReelseeX. Использовать кредиты можно в боте."),"quiet"));
  renderSbp(area,data);
}

function renderSbp(area,data) {
  area.append(node("h3",studioText("СБП через ЮKassa")));
  if(state.account?.name)area.append(node("p",studioText("Пополнение кабинета: ")+state.account.name,"quiet"));
  const plans=[...(data.monthly_plans || []), ...(data.owner_test_plan ? [data.owner_test_plan] : [])];
  const packs=plans.length ? plans : data.sbp;
  if(plans.length){
    const terms=node("a",studioText("Условия пакетов"));terms.href=root+"package-terms";
    area.append(node("p",studioText("Пакет действует 30 дней с оплаты. Продление вручную."),"quiet"),terms);
  }
  const open=data.recent.some(row=>row.status==="creating"||row.status==="pending");
  if(!packs.length){
    area.append(node("p",studioText("Оплата по СБП пока недоступна."),"quiet"));
    if(data.sbp_preview?.length){
      const list=node("ul","", "quiet");
      for(const pack of data.sbp_preview){
        const bonus=pack.bonus_credits ? studioText(" (из них ")+money(pack.bonus_credits)+studioText(" бонусом)") : "";
        list.append(node("li",rubles.format(pack.kopecks/100)+" · "+money(pack.credits)+bonus));
      }
      area.append(list);
    }
  } else if(!open){
    const form=node("form");
    const label=node("label",plans.length?studioText("Пакет на 30 дней"):studioText("Пакет кредитов"));label.htmlFor="sbp-pack";
    const select=node("select");select.id="sbp-pack";
    select.replaceChildren(...packs.map(pack=>new Option((pack.owner_check ? studioText("Проверка оплаты · ") : "")+packageLabel(pack)+" · "+rubles.format(pack.kopecks/100),pack.id || pack.credits)));
    const chosenPack=()=>packs.find(p=>String(p.id || p.credits)===select.value);
    const bonus=node("p","","quiet");bonus.setAttribute("aria-live","polite");
    const examples=node("details");
    const updateBonus=()=>{
      const pack=chosenPack();
      const credits=pack?.bonus_credits || 0;
      bonus.hidden=!credits;
      bonus.textContent=credits?studioText("В пакет входит бонус ")+money(credits):"";
      examples.hidden=pack?.owner_check===true;
      if(pack?.examples)examples.replaceChildren(node("summary",studioText("Что входит в пакет")),packageExamples(pack));
    };
    select.addEventListener("change",updateBonus);
    updateBonus();
    form.append(label,select,bonus);
    if(plans.length)form.append(examples);
    const email=node("input");email.id="receipt-email";email.type="email";email.autocomplete="email";email.maxLength=254;
    if(data.receipt_email){
      const emailLabel=node("label",studioText("Email для чека"));emailLabel.htmlFor=email.id;
      email.required=true;form.append(emailLabel,email);
    }
    const pay=node("button",studioText("Оплатить через СБП"),"button primary full");pay.type="submit";form.append(pay);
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
    const desc=row.refunded_kopecks ? studioText("Возврат ")+rubles.format(row.refunded_kopecks/100) : topupLabels[row.status];
    group.append(node("span",packageLabel(row)+" · "+rubles.format(row.kopecks/100)+" · "+desc+
      (row.expires_at ? studioText(" · до ")+localDate.format(new Date(row.expires_at)) : "")));
    if(row.url){const a=node("a",studioText("К оплате"),"button outline");a.href=row.url;group.append(a);}
    if(row.status==="creating"||row.status==="pending"){
      const check=button(studioText("Проверить"),()=>runTopup(check,()=>checkSbp(row.id)));group.append(check);
    }
    area.append(group);
  }
}

async function openTopup(returnId) {
  if(telegramMiniApp)return;
  const dialog=$("topup-dialog");
  $("topup-methods").replaceChildren();topupStatus(studioText("Загружаем способы оплаты…"));
  if(!dialog.open)dialog.showModal();
  try {
    if(returnId)await checkSbp(returnId);
    else {
      const offer=await paymentRequest("payments/");
      if(!telegramMiniApp && dialog.open){renderTopup(offer);topupStatus("");}
    }
  } catch(e) {topupStatus(e.message);}
}

let motionSurfaceAccount, motionCatalog;
function renderMotionTools() {
  const box = $("own-media-tools");
  const link = $("own-media-link");
  const owner = state.account;
  const identity = owner ? owner.csrf + "/" + owner.telegram : null;
  if (motionSurfaceAccount === identity) return;
  motionSurfaceAccount = identity;
  box.hidden = link.hidden = true;
  box.replaceChildren();
  if (!window.openMotionTools) return;
  motionCatalog ??= api("media-tools/catalog").catch(error => {
    motionCatalog = null;
    throw error;
  });
  const current = () => motionSurfaceAccount === identity;
  motionCatalog.then(({tools, checkout_enabled}) => {
    if (!current() || !tools.length) return;
    box.hidden = link.hidden = false;
    if (!owner) {
      const preview = node("section", undefined, "card own-media-panel");
      const list = node("ul", undefined, "own-media-choices");
      list.append(...tools.map(tool => node("li", studioText(tool.name))));
      preview.append(node("h2", studioText("Инструменты для своих файлов")), list,
        button(studioText("Войти и рассчитать стоимость"), showLogin, "button outline"));
      box.replaceChildren(preview);
      return;
    }
    box.replaceChildren(window.openMotionTools({
      catalog: tools, checkoutEnabled: checkout_enabled,
      onPaid: async () => {
        try {
          const updated = await api("account");
          if (current()) {state.account = updated; renderAccount();}
        } catch (error) {
          if (current()) project(error.message);
        }
      },
      canOrder: (show = true) => {
        if (current() && state.account.telegram) return true;
        if (show) $("account-button").click();
        return false;
      },
      request: (path, options) => {
        if (!current()) throw new Error(studioText("Сессия входа изменилась."));
        return api("media-tools" + path, options);
      },
      download: id => {
        if (current()) location.assign(root + "media-tools/orders/" + id + "/content");
      },
    }));
  }).catch(() => {
    if (current()) motionSurfaceAccount = undefined;
  });
}
function renderAccount() {
  renderMotionTools();
  const area=$("profile-data");
  const user=state.account;
  $("account-button").textContent=user ? money(user.total_credits ?? user.credits)+studioText(" · Кабинет") : studioText("Войти");
  $("quick-topup").hidden=telegramMiniApp;
  $("quick-topup").disabled=state.busy;
  renderReferences();updateCheckout();updateEstimate();
  const profileTopup=()=>{
    if(telegramMiniApp)return;
    const cta=button(studioText("Пополнить баланс"),requestTopup,"button primary profile-topup");
    cta.id="profile-topup";
    area.append(cta);
  };
  if(!state.account) {
    area.replaceChildren(node("p",studioText("История и баланс доступны после входа.")));
    profileTopup();
    area.append(button(studioText("Войти или зарегистрироваться"),showLogin));
    return;
  }
  const u=state.account;
  area.replaceChildren(node("p",u.name || studioText("Пользователь")),node("p",studioText("Баланс ")+money(u.total_credits ?? u.credits)),
    node("p",studioText("Доступно для генерации ")+money(u.credits),"quiet"));
  profileTopup();
  if(!u.telegram && !telegramMiniApp)area.append(node("p",state.auth.telegram ?
    studioText("Для пополнения привяжи Telegram из бота. Баланс и история будут общими.") :
    studioText("Для пополнения нужен связанный Telegram. Привязка сейчас недоступна.")));
  if(u.linked.includes("google"))area.append(node("p",studioText("Google подключён."),"quiet"));
  for(const pack of u.packages || [])area.append(node("p",(pack.kind==="generation" ? pack.remaining+studioText(" ролик") : money(pack.remaining))+
    studioText(" · до ")+localDate.format(new Date(pack.expires_at)),"quiet"));
  if(u.telegram)area.append(node("p",studioText("Telegram подключён."),"quiet"));
  for(const [provider,label] of [["telegram","Telegram"],["google","Google"]]) {
    if(!u.linked.includes(provider) && (provider!=="telegram" || !u.telegram)) {
      if(state.auth[provider]){
        const link=button(studioText("Привязать ")+label,()=>auth(provider,"link"));
        link.id="link-"+provider;area.append(link);
      }
      else area.append(node("p",studioText("Привязка ")+label+studioText(" пока недоступна на этом стенде."),"quiet"));
    }
  }
  area.append(button(studioText("Выйти"),async()=>{
    try {await api("auth/logout",{method:"POST"});clearDirectSbp();state.account=null;state.pending=null;clearMusicAccount();takeAuthDraft();project("");$("prompt").value="";$("refs").value="";renderAccount();}
    catch(e){project(e.message);}
  }));
  const history=node("div");history.id="studio-history";
  history.setAttribute("role","status");
  const refresh=button(studioText("Обновить баланс и историю"),async()=>{
    refresh.disabled=true;
    try {
      const account=await api("account");
      if(state.account===u){state.account=account;renderAccount();}
    } catch(e){history.textContent=e.message;}
    finally {refresh.disabled=false;}
  });
  area.append(node("h3",studioText("История студии")),refresh,history);
  api("history").then(({items})=>{
    if(!items.length)history.append(node("p",studioText("Заказов в студии пока нет."),"quiet"));
    for(const entry of items) {
      const row=node("div",undefined,"history-row");
      const labels={done:studioText("Готово"),error:studioText("Ошибка"),running:studioText("В работе"),queued:studioText("В очереди")};
      const historicalModel=state.models.find(model=>model.id===entry.model)?.name || entry.model;
      const details=["№"+entry.id,labels[entry.status]||entry.status,historicalModel,
        entry.resolution && resolutionLabel(entry.resolution),
        Number.isInteger(entry.credits) && money(entry.credits)];
      row.append(node("span",details.filter(Boolean).join(" · ")));
      if(entry.recovered_original===true) {
        row.append(node("small",studioText("Восстановлен бесплатно. Кредиты возвращены."),"quiet"));
        const recoveryPath="/web-studio/generations/"+entry.id+"/recovery-content";
        if(Number.isSafeInteger(entry.id)&&entry.id>0&&entry.url===recoveryPath){
          const a=node("a",studioText("Скачать оригинал"));a.href=recoveryPath;row.append(a);
        }
        history.append(row);
        continue;
      }
      if(entry.status==="done")row.append(node("small",studioText(entry.delivery==="document" ? "Исходный файл отправлен в Telegram" :
        entry.delivery==="sending" ? "Передаём оригинал в Telegram" : "Отправка оригинала в Telegram не подтверждена"),"quiet"));
      if(entry.url){const a=node("a",studioText("Скачать"));a.href=entry.url;row.append(a);}
      history.append(row);
    }
  }).catch(e=>{history.textContent=e.message;});
}

async function submitProject(event) {
  event.preventDefault();
  if(state.busy)return;
  if(!state.account){storeSelection();showLogin();return;}
  const prompt=$("prompt");
  const model=currentModel(), mode=currentMode();
  if(!model || !mode || !model.available){project(studioText("Модель недоступна на этом стенде."));return;}
  const length=Array.from(prompt.value.trim()).length;
  const max=mode.prompt_max ?? 50000;
  const providerMax=mode.provider_prompt_max ?? max;
  if(length<prompt.minLength || length>max || length>providerMax){
    project(length<prompt.minLength ? studioText("Добавь описание от 8 символов.") :
      length>max ? studioText("Лимит Studio — ")+max.toLocaleString(studioFormat)+studioText(" символов. Текст сохранён в поле.") :
      model.name+studioText(" принимает до ")+providerMax.toLocaleString(studioFormat)+studioText(" символов. Текст сохранён в поле."));
    prompt.focus();return;
  }
  if (!$("form").reportValidity()) return;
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
  $("quick-topup").disabled=$("all-sections").disabled=true;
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
        throw new Error(studioText("Параметры расчёта изменились. Обнови страницу и рассчитай стоимость снова."));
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
        spec.duration && spec.duration+studioText(" с"),
        typeof spec.audio==="boolean" && (spec.audio?studioText("со звуком"):studioText("без звука")),
        quote.billable_input_seconds ? "+ "+quote.billable_input_seconds+studioText(" с исходника") : ""].filter(Boolean).join(" · ");
      $("confirm-cancel").textContent=state.enabled ? studioText("Отмена") : studioText("Готово");
      const renderConfirmation=()=>{
        const usingPass=canUsePass && pass.checked;
        canSubmit=allowed && (usingPass || account.credits>=quote.price);
        $("confirm-bot").hidden=!canSubmit;
        $("confirm-title").textContent=canSubmit ? studioText("Подтвердить заказ") : studioText("Стоимость проекта");
        $("confirm-price").textContent=usingPass ? studioText("1 ролик из пакета") : money(quote.price);
        $("confirm-info").textContent=studioText("Доступно для генерации ")+money(account.credits)+". "+
          (!state.enabled ? studioText("Запуск с сайта пока недоступен. Кредиты не списаны.") :
            needsLink ? (state.auth.telegram ? studioText("Привяжи Telegram для доставки. После возврата выбери файлы заново.") :
              studioText("Привязка Telegram сейчас недоступна.")) :
            usingPass ? studioText("При запуске используем один ролик из пакета.") :
            !canSubmit && canUsePass ? studioText("Можно использовать пакет на один ролик.") :
            !canSubmit ? studioText("Для запуска не хватает ")+money(quote.price-account.credits)+
            (telegramMiniApp ? studioText(" Покупки в Telegram отключены.") : studioText(" Заказ не запущен.")) :
            studioText("Кредиты спишутся при запуске."));
        $("confirm-profile").textContent=telegramMiniApp?studioText("Баланс"):studioText("Пополнить баланс");
        $("confirm-profile").hidden=!allowed || canSubmit || canUsePass;
        $("confirm-submit").hidden=$("confirm-submit").disabled=!canSubmit;
        $("confirm-submit").textContent=usingPass ? studioText("Создать по пакету") : studioText("Создать за ")+money(quote.price);
      };
      pass.onchange=renderConfirmation;
      renderConfirmation();
      const dialog=$("confirm-dialog");
      dialog.showModal();
      const confirmed=await new Promise(resolve=>dialog.addEventListener("close",()=>resolve(dialog.returnValue==="confirm"),{once:true}));
      if(!canSubmit || !confirmed){
        project(studioText("Стоимость ")+money(quote.price)+studioText(" Заказ не запускался."));
        if(dialog.returnValue==="link" && needsLink && state.auth.telegram)await auth("telegram","link",true);
        if(dialog.returnValue==="profile")requestTopup();
        return;
      }
      state.pending={...spec,price:quote.price,quote_id:quote.quote_id,client_id:crypto.randomUUID()};
      if(canUsePass && pass.checked)state.pending.use_generation_pass=true;
    }
    updateCheckout();
    const result=await api("generations",{method:"POST",json:state.pending});
    state.pending=null;
    project(result.status==="error" ? (result.error || studioText("Заказ не запустился. Проверь историю и баланс в кабинете.")) :
      result.status==="done" ? studioText("Заказ №")+result.id+studioText(" готов. Скачать результат можно в кабинете.") :
      studioText("Заказ №")+result.id+studioText(" принят. Статус можно проверить в кабинете."));
    const owner=state.account;
    const updated=await api("account").catch(()=>null);
    if(state.account===owner){state.account=updated || owner;renderAccount();}
  } catch(e) {
    if(e.status>0 && e.status<500 && e.status!==408)state.pending=null;
    project(e.message+(state.pending?studioText(" Повтори отправку тем же действием."):""));
  } finally {
    state.busy=false;workspace.inert=false;
    $("quick-topup").disabled=$("all-sections").disabled=false;
    $("account-button").disabled=false;
    $("profile").inert=false;
    $("submit").disabled=false;updateCheckout();renderReferences();
    if(!$("login-dialog").open && $("confirm-dialog").returnValue!=="profile"){
      $("submit").focus({preventScroll:true});
      $("project-status").scrollIntoView({block:"nearest"});
    }
  }
}

function requestTopup(){
  restrictTelegram();
  if(telegramMiniApp)return $("profile").scrollIntoView();
  if(!state.account){wantsTopup=true;showLogin();return;}
  if(!state.account.telegram){
    const dialog=$("topup-dialog"), area=$("topup-methods");
    area.replaceChildren(node("p",studioText("Привяжи Telegram, чтобы пополнить общий баланс и пользоваться кредитами в боте.")));
    topupStatus("");
    if(state.auth.telegram)area.append(button(studioText("Привязать Telegram"),()=>auth("telegram","link",false,true),"button primary full"));
    else topupStatus(studioText("Привязка Telegram сейчас недоступна. Пополнение пока не начать."));
    if(!dialog.open)dialog.showModal();
    return;
  }
  return openTopup();
}
function planEntryPath(id) {
  return planPath+(id ? "?package="+encodeURIComponent(id) : "")+"#sbp-entry";
}
const planStory={
  "v1-250":[studioText("Старт"),studioText("Первый ролик и пробы")],
  "v1-600":[studioText("Ритм"),studioText("Для регулярных публикаций")],
  "v1-1250":[studioText("Студия"),studioText("Для серии роликов")]
};
const planRubles = new Intl.NumberFormat(studioFormat,{style:"currency",currency:"RUB",minimumFractionDigits:0});
function storyForPlan(plan) {
  if(plan.owner_check===true)return [studioText("Проверка оплаты"),studioText("Только для владельца · реальный платёж")];
  return Object.hasOwn(planStory,plan.id) ? planStory[plan.id] : [studioText("Пакет"),studioText("Для проектов ReelseeX")];
}
function planCard(plan,selected,onChoose) {
  const [name,benefit]=storyForPlan(plan);
  const ctrl=button("",onChoose,"sbp-entry-plan");
  ctrl.dataset.tier=plan.id;
  ctrl.setAttribute("aria-pressed",String(plan===selected));
  const price=node("strong",planRubles.format(plan.kopecks/100),"sbp-plan-price");
  const pick=node("span",plan===selected ? "✓" : "","sbp-plan-pick");
  pick.setAttribute("aria-hidden","true");
  ctrl.append(node("span",name,"sbp-plan-name"),price,node("span",packageLabel(plan),"sbp-plan-credits"),
    node("span",benefit,"sbp-plan-benefit"),pick);
  const examples=node("span",undefined,"sbp-plan-examples");
  const samples=Array.isArray(plan.examples) ? plan.examples : [];
  for(const [prefix,suffix] of [["Happy Wan · 5 с, 1080p",studioText("× Happy Wan (5 с, 1080p)")],
                                ["Suno V6 · запуск, две версии",studioText("× Suno V6 (по 2 версии)")]]){
    const sample=samples.find(row=>row.label?.startsWith(prefix));
    if(!Number.isInteger(sample?.count) || sample.count<=0)continue;
    if(examples.children.length)examples.append(node("span",studioText("или"),"or"));
    examples.append(node("span",sample.count+" "+suffix));
  }
  if(examples.children.length)ctrl.append(examples);
  return ctrl;
}

let planAuthBusy=false;
let directSbpBusy=false;
let directSbpAttempt=null;
let receiptDraft="";
const directSbpKey="reelseex-direct-sbp-attempt";
function clearDirectSbp(){
  directSbpAttempt=null;
  receiptDraft="";
  try {sessionStorage.removeItem(directSbpKey);} catch {}
}
async function paymentRequest(path, options={}){
  const abort=new AbortController();
  const timeout=setTimeout(()=>abort.abort(),18000);
  try {return await api(path,{...options,signal:abort.signal});}
  catch(e) {
    if(abort.signal.aborted)throw new Error(studioText("Сайт не получил ответ. Повтори действие: второй счёт не создастся."));
    if(e instanceof TypeError)throw new Error(studioText("Нет связи с ReelseeX. Проверь интернет и повтори действие."));
    throw e;
  } finally {clearTimeout(timeout);}
}
async function directId(plan,price,csrf){
  // Track retry of this tab's session without writing the session's CSRF token.
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(csrf));
  const owner=Array.from(new Uint8Array(digest).subarray(0,16),byte=>byte.toString(16).padStart(2,"0")).join("");
  let saved=directSbpAttempt;
  try {saved ||= JSON.parse(sessionStorage.getItem(directSbpKey));} catch {}
  if(saved?.plan===plan && saved.price===price && saved.owner===owner &&
      saved.until>Date.now() && /^[a-f0-9-]{36}$/.test(saved.id)){
    directSbpAttempt=saved;return saved.id;
  }
  directSbpAttempt={plan,price,owner,id:crypto.randomUUID(),until:Date.now()+22*60*60*1000};
  try {sessionStorage.setItem(directSbpKey,JSON.stringify(directSbpAttempt));} catch {}
  return directSbpAttempt.id;
}
function directCheckout(selected, actions, status){
  const form=node("form",undefined,"sbp-direct-form");
  const pay=node("button",studioText("Оплатить через СБП"),"button primary full");pay.id="sbp-entry-continue";pay.type="submit";
  const email=node("input");
  if(state.sbpReceiptEmail){
    const label=node("label",studioText("Email для чека"));label.htmlFor="sbp-entry-receipt";
    email.id=label.htmlFor;email.name="email";email.type="email";email.autocomplete="email";email.inputMode="email";
    email.required=true;email.maxLength=254;email.placeholder="name@example.com";email.value=receiptDraft;
    email.addEventListener("input",()=>{receiptDraft=email.value;});
    form.append(label,email);
  }
  form.append(pay);actions.append(form);
  form.onsubmit=async event=>{
    event.preventDefault();
    restrictTelegram();
    const account=state.account;
    if(directSbpBusy || telegramMiniApp || isTelegramSurface() || !account?.telegram ||
       !canShowPlanEntry() || selectedPlan!==selected.id)return;
    directSbpBusy=true;pay.disabled=true;email.disabled=true;
    for(const card of $("sbp-entry-plans").querySelectorAll("button"))card.disabled=true;
    pay.textContent=studioText("Открываем оплату…");status.textContent="";
    let navigating=false;
    try{
      // Keep exactly one invoice ID for an ambiguous attempt. The server verifies
      // owner, package, price and receipt, then reuses that ID at the provider.
      const id=await directId(selected.id,selected.kopecks,account.csrf);
      const data=await paymentRequest("payments/sbp",{method:"POST",
        json:{id,plan:selected.id,expected_kopecks:selected.kopecks,email:email.value.trim()||null}});
      if(state.account!==account || !form.isConnected || telegramMiniApp || isTelegramSurface())return;
      if(data.id!==id || data.plan!==selected.id || data.kopecks!==selected.kopecks)
        throw Error(studioText("Сайт не подтвердил данные счёта. Повтори это же действие."));
      if(data.url && data.status==="pending"){
        const target=new URL(data.url);
        if(target.protocol!=="https:" || !["yookassa.ru","yoomoney.ru"].includes(target.host) ||
           target.username || target.password)throw Error(studioText("Не удалось открыть страницу ЮKassa. Повтори это же действие."));
        location.assign(target.href);
        navigating=true;
      }else if(["failed","canceled"].includes(data.status)){
        clearDirectSbp();
        receiptDraft=email.value;
        status.textContent=studioText("Счёт не открыт. Можно повторить оплату.");
      }else if(data.status==="succeeded"){
        pay.textContent=studioText("Пакет оплачен");
        status.textContent=studioText("Пакет уже оплачен. Обнови кабинет, чтобы увидеть баланс.");
        return;
      }else{
        status.textContent=studioText("Счёт ещё готовится. Повтори это же действие, не создавая новый счёт.");
      }
    }catch(e){
      if(state.account!==account || !form.isConnected)return;
      status.textContent=e.message;
      if(e.code==="sbp_offer_changed"){
        actions.append(button(studioText("Обновить пакеты"),()=>location.reload()));
        pay.hidden=true;
      }
      if(e.code==="sbp_invoice_open" && !actions.querySelector(".sbp-existing-invoice")){
        const a=node("a",studioText("Открыть кабинет"),"button outline sbp-existing-invoice");
        a.href=root+"#profile";actions.append(a);
      }
    }finally{
      directSbpBusy=false;
      for(const card of $("sbp-entry-plans").querySelectorAll("button"))card.disabled=false;
      if(!navigating && pay.textContent!==studioText("Пакет оплачен")){
        pay.disabled=false;email.disabled=false;pay.textContent=studioText("Оплатить через СБП");
      }
    }
  };
}
window.addEventListener("pageshow",event=>{
  const pay=$("sbp-entry-continue"), email=$("sbp-entry-receipt");
  if(event.persisted && !directSbpBusy && pay?.textContent===studioText("Открываем оплату…")){
    pay.disabled=false;pay.textContent=studioText("Оплатить через СБП");
    if(email)email.disabled=false;
  }
});
function embeddedHandoff(initializing){
  const actions=$("sbp-embedded-actions"), status=$("sbp-embedded-status");
  const hint=$("sbp-embedded-instruction"), fallback=$("sbp-embedded-fallback");
  actions.replaceChildren();
  status.textContent="";
  hint.hidden=false;fallback.hidden=false;
  if(initializing)return;
  // A fresh bot link is handed off before it is redeemed. The extra transfer is
  // only for a cabinet that was already opened inside Telegram on the old UI.
  if(state.account?.cabinet_transfer){
    hint.hidden=true;fallback.hidden=true;
    const go=button(studioText("Подготовить личный вход"),async()=>{
      if(go.disabled)return;
      go.disabled=true;status.textContent=studioText("Готовим безопасный переход…");
      try{
        const plan=state.monthlyPlans.some(offer=>offer.id===selectedPlan) ? selectedPlan : null;
        const {url}=await paymentRequest("auth/cabinet/transfer",{method:"POST",json:{plan}});
        if(!go.isConnected)return;
        const dest=new URL(url);
        if(dest.origin!==location.origin || dest.pathname!==root+"cabinet" || !/^#x=[A-Za-z0-9_-]{43}$/.test(dest.hash))
          throw Error();
        location.assign(dest.href);
      }catch{
        if(go.isConnected){status.textContent=studioText("Не удалось подготовить переход. Повтори попытку.");go.disabled=false;}
      }
    },"button primary");
    actions.append(node("p",studioText("Ты уже вошёл. Подготовь личную ссылку, чтобы сохранить вход во внешнем браузере.")),go);
  }else if(state.account?.telegram){
    hint.hidden=true;fallback.hidden=true;
    const a=node("a",studioText("Открыть баланс в Telegram"),"button primary");
    a.href="https://t.me/Reelseex_bot?start=balance";a.rel="noreferrer noopener";
    actions.append(node("p",studioText("Открой новую карточку «Баланс» в боте и нажми «Пополнить СБП», чтобы войти без пароля.")),a);
  }
}
function renderPlanEntry(message="", initializing=false) {
  const panel=$("sbp-entry"), actions=$("sbp-entry-actions"), status=$("sbp-entry-status");
  panel.hidden=!canShowPlanEntry();
  document.body.classList.toggle("sbp-entry-on",!panel.hidden);
  if(panel.hidden)return;
  const browserOnly=telegramMiniApp || isTelegramSurface();
  panel.classList.toggle("sbp-before-packages-on",browserOnly);
  panel.setAttribute("aria-labelledby",browserOnly?"sbp-external-title":"sbp-entry-title");
  $("sbp-entry-external").hidden=!browserOnly;
  if(browserOnly){
    $("sbp-entry-plans").replaceChildren();
    actions.replaceChildren();status.textContent="";
    $("sbp-entry-next").hidden=true;
    embeddedHandoff(initializing);
    return;
  }
  const ownerLabel=$("sbp-entry-owner");
  if(ownerLabel)ownerLabel.textContent=state.account?.telegram ?
    studioText("Кабинет · ")+(state.account.name || "ReelseeX")+" · "+money(state.account.total_credits ?? state.account.credits) :
    studioText("ReelseeX / Пополнение СБП");
  const privatePlan=state.account?.owner_test_plan;
  const plans=[...state.monthlyPlans, ...(privatePlan ? [privatePlan] : [])].filter(plan=>planId(plan.id));
  const selected=plans.find(plan=>plan.id===selectedPlan);
  status.textContent=message || (selectedPlan && !selected ? studioText("Пакет больше недоступен. Выбери другой.")
    : !plans.length ? studioText("Пакеты сейчас недоступны. Обнови страницу чуть позже.") : "");
  const cards=$("sbp-entry-plans"), help=$("sbp-entry-help");
  cards.replaceChildren(...plans.map(plan=>planCard(plan,selected,()=>{
    if(planAuthBusy || directSbpBusy)return;
    const prev=selectedPlan;
    selectedPlan=plan.id;
    history.replaceState(null,"",planEntryPath(selectedPlan));
    if(prev!==selectedPlan){
      help.open=false;
    }
    renderPlanEntry("",initializing);
    const next=$("sbp-entry-continue");
    (next || cards.querySelector('[aria-pressed="true"]'))?.focus({preventScroll:true});
    if(next && next.getBoundingClientRect().bottom>window.innerHeight)next.scrollIntoView({block:"nearest"});
  })));
  actions.replaceChildren();
  $("sbp-entry-next").hidden=!selected;
  help.hidden=!selected || Boolean(state.account?.telegram);
  if(!selected)return;
  const [title]=storyForPlan(selected);
  $("sbp-entry-selection").textContent=(state.account?.name ? state.account.name+" · " : "")+title+" · "+packageLabel(selected)+" · "+planRubles.format(selected.kopecks/100);
  if(initializing)return;
  if(cabinetSessionExpired && !state.account){
    help.hidden=true;
    const a=node("a",studioText("Открыть баланс в Telegram"),"button primary");
    a.href="https://t.me/Reelseex_bot?start=balance";a.rel="noreferrer noopener";
    actions.append(a);return;
  }
  if(state.account?.telegram){
    directCheckout(selected,actions,status);
    return;
  }
  const action=(provider,intent)=>async e=>{
    restrictTelegram();
    if(!canShowPlanEntry() || planAuthBusy)return;
    const ctrl=e.currentTarget;
    planAuthBusy=true;
    ctrl.disabled=true;
    try{
      if(telegramMiniApp || isTelegramSurface())return;
      await auth(provider,intent,false,false,selected.id);
    }finally{
      planAuthBusy=false;
      ctrl.disabled=false;
    }
  };
  const main=button(state.account ? studioText("Привязать Telegram") : studioText("Войти через Telegram"),
    action("telegram",state.account ? "link" : "login"),"button primary");
  main.id="sbp-entry-continue";
  if(!state.account?.telegram && !state.auth.telegram){
    main.disabled=true;
    if(!status.textContent)status.textContent=studioText("Вход через Telegram сейчас недоступен.");
  }
  actions.append(main);
  if(!state.account && state.auth.google)actions.append(button(studioText("Войти через Google"),action("google","login")));
}
$("sbp-entry-copy").onclick=async()=>{
  if(!canShowPlanEntry() || !isTelegramSurface() || state.account?.telegram)return;
  const status=$("sbp-entry-copy-status");
  try{
    await navigator.clipboard.writeText(new URL(planEntryPath(selectedPlan),location.origin).href);
    status.textContent=studioText("Адрес скопирован. Вставь его в Safari или Chrome.");
  }catch{
    status.textContent=studioText("Не удалось скопировать адрес. Используй «Открыть в браузере» в меню Telegram.");
  }
};
function restrictTelegram(){
  if(isMiniApp()){
    knownMiniApp=true;
    try {sessionStorage.setItem("reelseex-direct-mini-app","1");} catch {}
  }
  if(telegramMiniApp){
    if(knownMiniApp)renderPlanEntry();
    return;
  }
  if(!isTelegramSurface())return;
  telegramMiniApp=true;
  try {sessionStorage.setItem("reelseex-telegram-mini-app","1");} catch {}
  $("topup-dialog").close();
  $("topup-methods").replaceChildren();
  $("confirm-profile").textContent=studioText("Баланс");
  renderMonthlyCatalog([]);
  renderPlanEntry();
  renderAccount();
}
window.addEventListener("hashchange",restrictTelegram);
window.addEventListener("pageshow",restrictTelegram);
$("quick-topup").onclick=requestTopup;
$("login-dialog").addEventListener("close",()=>{wantsTopup=false;resumeAudioSong=false;});
$("all-sections").onclick=()=>{
  const dialog=$("sections"), list=$("section-list");
  list.replaceChildren();
  const add=(name,action)=>list.append(button(name,()=>{dialog.close();action();}));
  const jump=(name,id)=>add(name,()=>$(id).scrollIntoView());
  const choices=(select,target)=>{
    if(!select || select.closest("[hidden]"))return;
    for(const option of select.options)if(option.value && !option.disabled)add(option.textContent,()=>{
      if(select.value!==option.value){select.value=option.value;select.dispatchEvent(new Event("change"));}
      $(target).scrollIntoView();
    });
  };
  jump(studioText("Дополнить реальность"),"reality");
  jump(studioText("Astra Режиссёр Pro"),"astra-director");
  jump(studioText("Профиль и баланс"),"profile");
  if(state.account)jump(studioText("Мои заказы"),"studio-history");
  jump(studioText("Модели и цены"),"catalog");
  jump(studioText("Галерея стилей"),"gallery");
  for(const [kind,label] of [["video",studioText("Создать видео")],["image",studioText("Создать фото")]]){
    const matches=m=>m.available && m.modes.some(mode=>mode.output===kind);
    const model=state.models.find(matches);
    if(model)add(label,()=>{
      if(!currentModel() || !matches(currentModel())){$("model").value=model.id;$("model").onchange();}
      $("composer").scrollIntoView();
    });
  }
  for(const [label,url] of [[studioText("Замена героя"),"replace/"],[studioText("Промпт"),"prompts/naruto-dota/"],[studioText("Тренды"),"trends/"]])
    add(label,()=>location.assign(root+url));
  choices($("music-model"),"music");
  if(!$("own-media-tools").hidden && !$("own-media-tools").querySelector("select"))
    jump(studioText("Обработать свои файлы"),"own-media-tools");
  choices($("own-media-tools").querySelector("select"),"own-media-tools");
  add(studioText("Помощь"),()=>$("help-dialog").showModal());
  add(studioText("Условия пакетов"),()=>location.assign(root+"package-terms"));
  dialog.showModal();
};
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
      project(studioText("Видео убрано из выбора. Видеореференсы доступны в ")+rule.video_resolutions.join(", ")+".");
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

const musicPanel = window.mountMusicPanel($("music"), {
  api, signedIn: () => Boolean(state.account), onSignIn: song=>{resumeAudioSong=song;showLogin();},
  balance:()=>state.account?.credits, onBalance:()=>$("profile").scrollIntoView(),
  onPaid: async () => {state.account=await api("account");renderAccount();},
  trackURL: path => root+path,
});
function clearMusicAccount() { musicPanel.reset(); }
function openAudioSong() {
  musicPanel.startSong();
  $("music").scrollIntoView();
}
$("song-link").onclick=event=>{
  event.preventDefault();
  history.replaceState(null,"",location.pathname+location.search+"#audio-song");
  openAudioSong();
};

(async()=>{
  const checkoutEntry=canShowPlanEntry();
  const connect=checkoutEntry ? paymentRequest : api;
  const catalogue=connect("catalog");
  if(checkoutEntry)catalogue.then(d=>{
    state.monthlyPlans=d.monthly_plans || [];
    state.sbpReceiptEmail=d.sbp_receipt_email===true;
    renderPlanEntry("",true);
    requestAnimationFrame(()=>$("sbp-entry").scrollIntoView());
  },()=>renderPlanEntry());
  // A payment entry only needs this site's offers and account/auth state. An
  // unrelated slow music SDK/catalog must not hold its button or render state.
  const results=await Promise.allSettled([catalogue,connect("auth/status"),connect("account"),
    checkoutEntry ? null : api("music/catalog")]);
  if(results[0].status==="fulfilled"){
    const d=results[0].value; state.models=d.models;state.enabled=d.generation_enabled;state.uploadLimits=d.upload_limits;
    $("availability").hidden=state.enabled;
    state.monthlyPlans=d.monthly_plans || [];
    state.sbpReceiptEmail=d.sbp_receipt_email===true;
    $("version").textContent="Studio "+d.version;
    renderGallery(d.showcase);renderModels();
    renderMonthlyCatalog(telegramMiniApp ? [] : state.monthlyPlans);
    options("model",d.models.map(m=>[m.id,m.name]),selection.model);
    syncModel(selection.mode);
    if(state.models.length)storeSelection();
  } else project(studioText("Каталог недоступен. Обнови страницу."));
  if(results[1].status==="fulfilled"){
    state.auth=results[1].value.providers;
    if($("login-dialog").open)showLogin();
  }
  if(results[2].status==="fulfilled")state.account=results[2].value;
  renderAccount();
  if(!checkoutEntry){
    if(results[3].status==="fulfilled"){
      musicPanel.catalog(results[3].value);
      $("song-link").hidden=!window.musicSongTool(results[3].value);
    }
    else $("music-tools").textContent=studioText("Каталог звука сейчас недоступен.");
    void musicPanel.history();
  }
  const topup=new URLSearchParams(location.search).get("topup");
  if(!telegramMiniApp && topup && /^[\da-f-]{36}$/.test(topup)){
    topupReturn=topup;
    try { sessionStorage.setItem("reelseex-topup-return",topup); } catch {}
    history.replaceState(null,"",location.pathname+"#profile");
  }
  const outcome=new URLSearchParams(location.search).get("auth");
  if(outcome){
    const draft=takeAuthDraft();
    if(planId(draft?.planTopup) && !knownMiniApp && !isMiniApp()){
      planEntry=true;
      selectedPlan=draft.planTopup;
      history.replaceState(null,"",planEntryPath(selectedPlan));
      renderPlanEntry(outcome==="cancelled" ? studioText("Вход отменён. Выбранный пакет сохранён.") :
        outcome!=="ok" || !state.account ? studioText("Вход не подтверждён. Выбранный пакет сохранён — попробуй снова.") : "");
      requestAnimationFrame(()=>$("sbp-entry").scrollIntoView());
      return;
    }
    if(typeof draft?.prompt==="string")$("prompt").value=draft.prompt;
    if(outcome==="ok" && draft?.topup && state.account && !telegramMiniApp){
      draft.profile=true;
      requestTopup();
    }
    const target=draft?.audioSong ? "audio-song" : draft?.profile ? "profile" : "composer";
    history.replaceState(null,"",location.pathname+"#"+target);
    requestAnimationFrame(()=>target==="audio-song"?openAudioSong():$(target).scrollIntoView());
    if(outcome==="ok")project(state.account ? studioText("Вход подтверждён.")+(draft?.hadFiles?studioText(" Выбери файлы заново."):"") :
      studioText("Сессия не открылась. Войди снова, чтобы добавить файлы."));
    else {showLogin();$("login-status").textContent=outcome==="cancelled"?studioText("Вход отменён."):studioText("Вход или привязка не подтверждены. Попробуй снова.");}
  }
  if(canShowPlanEntry()){
    renderPlanEntry();
    requestAnimationFrame(()=>$("sbp-entry").scrollIntoView());
    return;
  }
  if(!outcome && location.hash==="#audio-song")requestAnimationFrame(openAudioSong);
  if(!outcome && location.hash==="#profile")requestAnimationFrame(()=>$("profile").scrollIntoView());
  if(!telegramMiniApp && topupReturn && /^[\da-f-]{36}$/.test(topupReturn)){
    if(state.account?.telegram)await openTopup(topupReturn);
    else if(!state.account && !$("login-dialog").open)showLogin();
  }
})();


const trendNumbers = new Intl.NumberFormat(studioFormat);
const trendLabels = {
  instagram_label: studioText("AI · отметка Instagram"),
  author_disclosure: studioText("AI · указано автором"),
  hashtags: studioText("Возможно AI · по хештегам")
};
const externalTrendLink = (title, href) => {
  const link = node("a", title);
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
};

function trendCard(reel) {
  const card = node("article", undefined, "ig-trend");
  const heading = node("h3");
  heading.append(externalTrendLink("@" + reel.handle, reel.profile_url));
  card.append(heading);
  if (reel.thumbnail_url) {
    const image = node("img");
    image.src = reel.thumbnail_url;
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    image.alt = studioText("Превью Instagram Reel");
    image.addEventListener("error", () => image.replaceWith(node("p", studioText("Превью недоступно"), "quiet")), {once:true});
    card.append(image);
  } else {
    card.append(node("p", studioText("Превью недоступно"), "quiet"));
  }
  const metrics = trendNumbers.format(reel.followers) + studioText(" подписчиков") + (reel.near_range ? studioText(" · до 3000") : "") +
    " · " + trendNumbers.format(reel.views) + studioText(" просмотров · ") + reel.published_at.slice(0,10);
  card.append(node("p", metrics),
    node("p", (globalThis.ReelseexLocale?.trendReason(reel.reason) ?? reel.reason) + studioText(" · проверено ") + reel.checked_at.slice(0,10), "quiet"));
  if (trendLabels[reel.ai_signal]) card.append(node("p", trendLabels[reel.ai_signal], "quiet"));
  card.append(externalTrendLink(studioText("Открыть Reel"), reel.url));
  if (reel.audio) {
    const {kind, title, artist, url, handle} = reel.audio;
    const audioTitle = kind === "original"
      ? "Original audio" + (title && title.toLowerCase() !== "original audio" ? " · " + title : "")
      : title || studioText("Название недоступно");
    const audioArtist = artist || (kind === "original" ? "@" + handle : studioText("Автор недоступен"));
    const sound = node("p");
    sound.append(externalTrendLink(audioTitle + " · " + audioArtist, url));
    card.append(sound);
  }
  const create = node("a", studioText("Создать свой ролик"), "button outline");
  create.href = "#composer";
  card.append(create);
  return card;
}

async function loadInstagramTrends(topic = "ai") {
  const filters = [...$("ig-trends-filters").querySelectorAll("[data-topic]")];
  const status = $("ig-trends-status");
  const list = $("ig-trends-list");
  for (const filter of filters) {
    filter.disabled = true;
    filter.setAttribute("aria-pressed", String(filter.dataset.topic === topic));
  }
  status.textContent = studioText("Загружаем подборку…");
  list.replaceChildren();
  try {
    const data = await api("instagram-trends?topic=" + topic);
    if (data.source !== "instagram") throw new Error();
    const updated = data.refresh?.updated_at;
    $("ig-edition-link").href = (data.edition?.url || "/web-studio/trends/") + "?topic=" + topic;
    const notes = [];
    if (updated) notes.push(studioText("Подборка от ") + updated.slice(0,10) + ".");
    if (["error", "overdue"].includes(data.refresh?.state)) notes.push(studioText("Ежедневное обновление задерживается."));
    if (!data.items.length) notes.push(studioText("Пока нет свежих Reels с проверенными метриками и звуком."));
    if (data.items.length) notes.push(studioText("Звук открывается в Instagram. Доступность зависит от аккаунта."));
    status.textContent = notes.join(" ");
    list.append(...data.items.map(trendCard));
  } catch {
    status.textContent = studioText("Подборка временно недоступна.");
  } finally {
    for (const filter of filters) filter.disabled = false;
  }
}

$("ig-trends-filters").addEventListener("click", event => {
  const topic = event.target.dataset.topic;
  if (topic) void loadInstagramTrends(topic);
});
void loadInstagramTrends();

window.mountReelseexDictation?.({
  identity: () => state.account && !state.account.personal_cabinet && state.account.csrf,
  recognize: (blob,signal) => api("dictation",{method:"POST",body:blob,signal,redirect:"error",headers:{"Content-Type":blob.type}}),
});
