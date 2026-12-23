"use strict";
const $ = id => document.getElementById(id);
const base = "/web-studio/replace/";
const statuses = {queued:"В очереди", running:"В работе", done:"Готово", error:"Ошибка", cancelled:"Отменён"};
const models = {nemesis:"Nemesis",wan:"Wan 3.0",magi:"MAGI-2",pro:"Kling",lite:"H3"};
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
    throw Object.assign(new Error(details.message || "Связь со студией потеряна."),{status:response.status});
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
      "Видео загружено · "+draft.source.duration.toLocaleString("ru-RU")+" с." : "Видео ещё не загружено."):"";
  const photoRows=photos.map((item,index)=>{
    const remove=document.createElement("button");
    remove.type="button";remove.className="button outline";remove.disabled=busy;
    remove.textContent="Удалить фото "+(index+1);
    remove.onclick=()=>act(async()=>setDraft(await call(draft.id+"/photo?photo_id="+encodeURIComponent(item.id),
      {method:"DELETE"})));
    return remove;
  });
  $("photos").replaceChildren(...photoRows);
  $("describe").hidden=!legacy || !photos.length;
  $("save-description").disabled=busy;
  $("description").disabled=busy;
  $("preparation").textContent=cast?
    "Настройки ролей этого черновика доступны в боте и Mini App. "+(draft.preparation_hint||""):
    (draft?.preparation_hint||"");
  $("consent-text").textContent=legacy?
    "У меня есть разрешение на использование внешности.":"В первом кадре один человек. У меня есть разрешение на использование внешности.";
  $("price").textContent=editing && draft.cost?
    "Резерв до "+draft.cost+" кр. · Доступно "+draft.paid_credits+" кр.":"";
  $("confirm").textContent=draft?.cost ? "Запустить · до "+draft.cost+" кр." : "Подтвердить запуск";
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
    summary.textContent="#"+item.id+" · "+(models[item.quality]||"Замена")+" · "+(statuses[item.status]||item.status)
      +(item.cost?" · "+item.cost+" кр.":"");
    if(item.error){
      const error=document.createElement("p");error.className="quiet";error.textContent=item.error;
      summary.append(error);
    }
    row.append(summary);
    if(item.status==="done"){
      const download=document.createElement("a");
      download.href=base+item.id+"/content";download.textContent="Скачать MP4";
      row.append(download);
    }
    return row;
  });
  if(!rows.length){
    const empty=document.createElement("p");empty.textContent="Готовые и выполняемые замены появятся здесь.";rows.push(empty);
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
    if(!available&&!draft)message("Открой кабинет, привяжи Telegram и проверь доступность запуска.");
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
  if(!draft || !window.confirm("Удалить черновик замены?"))return;
  await call(draft.id+"/cancel",{method:"POST"});
  setDraft(null);$("replacement").reset();
});
$("consent").onchange=draw;
$("refresh").onclick=refresh;
$("save-description").onclick=()=>act(async()=>{
  const text=$("description").value.trim();
  if(text.length<2){message("Коротко опиши внешность и одежду героя.");return;}
  setDraft(await call(draft.id+"/photo-description",{method:"PATCH",json:{text}}));
});
for(const [field,endpoint] of [["clip","source"],["photo","photo"]]){
  $(field).onchange=()=>act(async()=>{
    const file=$(field).files[0];
    if(!file)return;
    $("consent").checked=false;
    try{
      message("Загружаю файл…");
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
    message("Проверяю цену у Revana…");
    let data;
    try {
      data=await call(draft.id+"/confirm",{method:"POST",
        json:{price:draft.cost,expected:draft.updated_at,consent:true,model:draft.quality}});
    } catch (error) {
      if(error.status===409){$("consent").checked=false;await refresh();}
      throw error;
    }
    setDraft(data.swap);message("Заказ принят. Видео будет в истории и в Telegram.");
    await refresh();
  });
};

(async()=>{
  call("options").then(option=>{
    const [min,max]=option.duration;
    $("requirements").textContent=(models[option.model] ? models[option.model]+". " : "")+
      "MP4 или MOV от "+min+" до "+max+" с, до "+option.video_max_mb+" МБ. "+
      (option.model==="nemesis"?"В первом кадре один человек. Добавь одно фото героя.":
        "Добавь фото нового героя. Если нужны другие ракурсы, форма подскажет.");
    $("tariff").textContent=option.available && option.prices["5"] ?
      "Резерв до "+option.prices["5"]+" кр. за 5 с · до "+option.prices["10"]+" кр. за 10 с." :
      "Стоимость появится в черновике перед запуском.";
  }).catch(()=>{});
  try {
    account=await call("/web-studio/account");
    $("balance-link").textContent=(account.total_credits ?? account.credits)+" кр. · Кабинет";
    let embedded=Boolean(window.Telegram?.WebApp?.initData || window.TelegramWebviewProxy ||
      typeof window.external?.notify==="function" || /(?:^|[#&?])tgWebApp(?:Data|Platform|Version)=/.test(location.hash+location.search));
    try {embedded ||= sessionStorage.getItem("reelseex-telegram-mini-app")==="1";} catch {}
    $("balance-topup").hidden=embedded;
    await refresh();
  }
  catch(error) {
    message(error.status===401?"Войди тем же Telegram, которым пользуешься в боте.":error.message);
    $("login").hidden=false;
  }
})();
