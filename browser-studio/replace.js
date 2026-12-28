"use strict";
const replaceText = value => globalThis.ReelseexLocale?.t(value) ?? value;
const $ = id => document.getElementById(id);
const base = "/web-studio/replace/";
const statuses = {queued:replaceText("В очереди"), running:replaceText("В работе"), done:replaceText("Готово"), error:replaceText("Ошибка"), cancelled:replaceText("Отменён")};
const models = {seedance:"Seedance 2.6 Flash",nemesis:"Nemesis",wan:"Wan 3.0",magi:"MAGI-2",pro:"Kling",lite:"H3"};
let account, draft, available, busy=false, timer;
const message = text => {$("feedback").textContent=text;};
const pending = state => state?.status==="queued" || state?.status==="running";

async function call(path, options={}) {
  const headers={...options.headers};
  const body=options.json===undefined?options.body:JSON.stringify(options.json);
  if(options.json!==undefined)headers["Content-Type"]="application/json";
  if(options.method && options.method!=="GET" && account)headers["X-CSRF-Token"]=account.csrf;
  const response=await fetch(path.startsWith("/")?path:base+path,
    {...options, headers, body, credentials:"same-origin", cache:"no-store"});
  if(!response.ok) {
    const details=await response.json().catch(()=>({}));
    throw Object.assign(new Error(globalThis.ReelseexLocale?.error(details.message, response.status) || details.message || replaceText("Связь со студией потеряна.")),{status:response.status});
  }
  return response.json();
}

function setDraft(next) {
  draft=next;
  $("consent").checked=false;
  $("description").value=draft?.subject?.description || "";
}

function draw() {
  const editing=draft?.status==="draft", active=pending(draft);
  const legacy=editing && draft.quality!=="nemesis";
  const cast=draft?.subject?.mode==="cast";
  const photos=draft?.subject?.photos || [];
  $("replacement").hidden=!editing;
  $("start").hidden=editing || active || !available;
  $("active").hidden=!active;
  $("active-text").textContent=active?statuses[draft.status]:"";
  $("selected").textContent=editing?
    models[draft.quality]+" · "+(draft.source ?
      replaceText("Видео загружено · ")+draft.source.duration.toLocaleString(globalThis.ReelseexLocale?.format || "ru-RU")+replaceText(" с.") : replaceText("Видео ещё не загружено.")):"";
  const photoRows=photos.map((item,index)=>{
    const remove=document.createElement("button");
    remove.type="button";remove.className="button outline";remove.disabled=busy;
    remove.textContent=replaceText("Удалить фото ")+(index+1);
    remove.onclick=()=>act(async()=>setDraft(await call(draft.id+"/photo?photo_id="+encodeURIComponent(item.id),
      {method:"DELETE"})));
    return remove;
  });
  $("photos").replaceChildren(...photoRows);
  const pick=$("model");
  pick.replaceChildren(...(editing ? draft.qualities || [] : []).map(id=>{
    const item=document.createElement("option");item.value=id;item.textContent=models[id] || id;
    return item;
  }));
  if(editing)pick.value=draft.quality;
  pick.disabled=!editing || busy || pick.options.length<2;
  $("method").textContent=editing ? replaceText(draft.quality==="seedance" ?
    "Редактирует исходное видео в 720p. Отдельные детали могут измениться." :
    "Создаёт новый вариант по референсам в 1080p. Точного совпадения с исходником не гарантирует.") : "";
  $("describe").hidden=!legacy || !photos.length;
  $("save-description").disabled=busy;
  $("description").disabled=busy;
  $("preparation").textContent=cast?
    replaceText("Настройки ролей этого черновика доступны в боте и Mini App. ")+(replaceText(draft.preparation_hint)||""):
    (replaceText(draft?.preparation_hint)||"");
  $("consent-text").textContent=legacy?
    replaceText("У меня есть разрешение на использование внешности."):replaceText("В первом кадре один человек. У меня есть разрешение на использование внешности.");
  $("price").textContent=editing && draft.cost?
    replaceText("Резерв до ")+draft.cost+replaceText(" кр. · Доступно ")+draft.paid_credits+replaceText(" кр."):"";
  $("confirm").textContent=draft?.cost ? replaceText("Запустить · до ")+draft.cost+replaceText(" кр.") : replaceText("Подтвердить запуск");
  $("confirm").disabled=busy || !available || !editing || !draft.can.go || !$("consent").checked;
  $("create").disabled=busy;
  $("cancel").disabled=busy;
  $("clip").disabled=busy;
  $("photo").disabled=busy || cast;
}

function history(items) {
  const rows=items.map(item=>{
    const row=document.createElement("div");row.className="history-row";
    const summary=document.createElement("div");
    summary.textContent="#"+item.id+" · "+(models[item.quality]||replaceText("Замена"))+" · "+(statuses[item.status]||item.status)
      +(item.cost?" · "+item.cost+replaceText(" кр."):"");
    if(item.error){
      const error=document.createElement("p");error.className="quiet";error.textContent=replaceText(item.error);
      summary.append(error);
    }
    row.append(summary);
    if(item.status==="done"){
      const notice=document.createElement("p");notice.className="quiet";
      notice.textContent=replaceText(item.delivery==="document" ? "Исходный файл отправлен в Telegram" : "Отправка оригинала в Telegram не подтверждена");
      summary.append(notice);
    }
    if(item.status==="done"&&item.delivery!=="unconfirmed"){
      const download=document.createElement("a");
      download.href=base+item.id+"/content";download.textContent=replaceText("Скачать MP4");
      row.append(download);
    }
    return row;
  });
  if(!rows.length){
    const empty=document.createElement("p");empty.textContent=replaceText("Готовые и выполняемые замены появятся здесь.");rows.push(empty);
  }
  $("history").replaceChildren(...rows);
}

function nextRefresh() {
  clearTimeout(timer);
  if(pending(draft)) timer=setTimeout(refresh,10000);
}

async function refresh() {
  try {
    const [state,list]=await Promise.all([call("current"),call("history")]);
    available=state.available;
    if (draft?.id!==state.swap?.id || draft?.updated_at!==state.swap?.updated_at ||
        draft?.quality!==state.swap?.quality) {
      setDraft(state.swap);
    } else {
      draft=state.swap;
    }
    history(list.items);
    if(!available&&!draft)message(replaceText("Открой кабинет, привяжи Telegram и проверь доступность запуска."));
    draw();nextRefresh();
  } catch(error) {message(error.message);}
}

async function act(action) {
  if(busy)return;
  busy=true;draw();message("");
  try {await action();}
  catch(error){message(error.message);}
  finally {busy=false;draw();nextRefresh();}
}

$("create").onclick=()=>act(async()=>{setDraft(await call("draft",{method:"POST"}));});
$("cancel").onclick=()=>act(async()=>{
  if(!draft || !window.confirm(replaceText("Удалить черновик замены?")))return;
  await call(draft.id+"/cancel",{method:"POST"});
  setDraft(null);$("replacement").reset();
});
$("model").onchange=event=>{
  const selected=event.target.value;
  $("consent").checked=false;
  void act(async()=>setDraft(await call(draft.id+"/quality",{method:"POST",json:{quality:selected}})));
};
$("consent").onchange=draw;
$("refresh").onclick=refresh;
$("save-description").onclick=()=>act(async()=>{
  const text=$("description").value.trim();
  if(text.length<2){message(replaceText("Коротко опиши внешность и одежду героя."));return;}
  setDraft(await call(draft.id+"/photo-description",{method:"PATCH",json:{text}}));
});
for(const [field,endpoint] of [["clip","source"],["photo","photo"]]){
  $(field).onchange=()=>act(async()=>{
    const file=$(field).files[0];
    if(!file)return;
    $("consent").checked=false;
    try{
      message(replaceText("Загружаю файл…"));
      setDraft(await call(draft.id+"/"+endpoint+"?name="+encodeURIComponent(file.name),{
        method:"POST",body:file,headers:{"Content-Type":"application/octet-stream"}}));
      message("");
    } finally {$(field).value="";}
  });
}
$("replacement").onsubmit=event=>{
  event.preventDefault();
  void act(async()=>{
    if(!draft?.can.go||!$("consent").checked)return;
    message(replaceText("Проверяю стоимость перед запуском…"));
    let data;
    try {
      data=await call(draft.id+"/confirm",{method:"POST",
        headers:{"X-Reelseex-Replace-Form":"fh-edit-1"},
        json:{price:draft.cost,expected:draft.updated_at,consent:true,model:draft.quality}});
    } catch (error) {
      if(error.status===409){$("consent").checked=false;await refresh();}
      throw error;
    }
    setDraft(data.swap);message(replaceText("Заказ принят. Видео будет в истории и в Telegram."));
    await refresh();
  });
};

(async()=>{
  call("options").then(option=>{
    const [min,max]=option.duration;
    $("requirements").textContent=(models[option.model] ? models[option.model]+". " : "")+
      replaceText("MP4 или MOV от ")+min+replaceText(" до ")+max+replaceText(" с, до ")+option.video_max_mb+replaceText(" МБ. ")+
      (option.model==="nemesis"?replaceText("В первом кадре один человек. Добавь одно фото героя."):
        replaceText("Добавь фото нового героя. Если нужны другие ракурсы, форма подскажет."));
    $("tariff").textContent=option.available && option.prices["5"] ?
      replaceText("Резерв до ")+option.prices["5"]+replaceText(" кр. за 5 с · до ")+option.prices["10"]+replaceText(" кр. за 10 с.") :
      replaceText("Стоимость появится в черновике перед запуском.");
  }).catch(()=>{});
  try {
    account=await call("/web-studio/account");
    $("balance-link").textContent=(account.total_credits ?? account.credits)+replaceText(" кр. · Кабинет");
    let embedded=Boolean(window.Telegram?.WebApp?.initData || window.TelegramWebviewProxy ||
      typeof window.external?.notify==="function" || /(?:^|[#&?])tgWebApp(?:Data|Platform|Version)=/.test(location.hash+location.search));
    try {embedded ||= sessionStorage.getItem("reelseex-telegram-mini-app")==="1";} catch {}
    $("balance-topup").hidden=embedded;
    await refresh();
  }
  catch(error) {
    message(error.status===401?replaceText("Войди тем же Telegram, которым пользуешься в боте."):error.message);
    $("login").hidden=false;
  }
})();

window.mountReelseexDictation?.({
  identity: () => account && !account.personal_cabinet && account.csrf,
  recognize: (blob,signal) => call("/web-studio/dictation",{method:"POST",body:blob,signal,redirect:"error",headers:{"Content-Type":blob.type}}),
});
