/* Fictional adult portrait. No uploads, free text, storage or implicit purchases. */
const ALIASES=["Люмен","Вега","Орион","Кварц"];
const STATES=new Set(["quoting","quoted","expired","cancelled","failed","queued","running","ready","saved"]);
const PENDING=new Set(["quoting","queued","running"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const APPROVAL=/^[0-9a-f]{64}$/;
export const portraitCapabilities=value=>!!(value?.enabled===true&&value.price===5&&value.model==="GPT Image 2"&&
  typeof value.illustrated==="boolean"&&(value.active===null||validStatus(value.active)));
// This negotiated Boolean controls only *new* portrait intake. The profile
// and accepted-result recovery capability is independent. A legacy or
// malformed value never unlocks a new quote/first checkout.
export const portraitAvailability=value=>value?.new_portrait_available===true?true:value?.new_portrait_available===false?false:null;
export const portraitAvailabilityCopy=(availability,t)=>availability===false?
  t("Создание новых портретов пока недоступно. Сохранённые образы и оплаченные заказы доступны.","New portraits are unavailable for now. Saved looks and paid orders remain available."):
  t("Доступность новых портретов пока не подтверждена. Сохранённые образы и оплаченные заказы доступны.","Availability of new portraits is not confirmed yet. Saved looks and paid orders remain available.");
export function validStatus(d){
  return !!(d&&typeof d.id==="string"&&UUID.test(d.id)&&STATES.has(d.state)&&d.price===5&&d.model==="GPT Image 2"&&
    d.resolution==="2K"&&d.aspect_ratio==="9:16"&&ALIASES.includes(d.name)&&
    Number.isSafeInteger(d.paid_available)&&d.paid_available>=0&&typeof d.can_approve==="boolean"&&
    Number.isSafeInteger(d.expires_at)&&d.expires_at>=0&&
    (d.can_approve?(d.state==="quoted"&&d.paid_available>=5&&typeof d.approval_token==="string"&&d.approval_token.length===64&&APPROVAL.test(d.approval_token)):
      d.approval_token===undefined));
}
function validImage(src){return typeof src==="string"&&src.length<=8*1024*1024&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(src);}

export function mountRealistic({panel,body,status,allowed,h,api,t,section,confirmDialog,requestId,
  profile,onProfile,onSaved,onIllustrated,openProfile}){
  let busy=false,closed=false,timer=null,polls=0,active=null;
  let availability=portraitAvailability(profile.realistic);
  const canNew=()=>availability===true;
  const unavailable=()=>portraitAvailabilityCopy(availability,t);
  let selection={name:ALIASES[0],presentation:"woman",hair:"dark",age:"30",style:"elegant"};
  const ready=()=>!closed&&allowed()&&panel.isConnected;
  const note=text=>h("p",{class:"hint"},text);
  function btn(text,click,primary=false){return h("button",{type:"button",class:"act"+(primary?" primary":""),onclick:click},text);}
  function clearTimer(){if(timer!==null){clearTimeout(timer);timer=null;}}
  function stop(){closed=true;clearTimer();}
  function exit(fn){if(!ready()||busy)return;stop();fn?.();}
  function controls(disabled){body.querySelectorAll("button,input,select").forEach(c=>c.disabled=disabled);}
  function setBusy(text){busy=true;clearTimer();controls(true);body.setAttribute("aria-busy","true");status.textContent=text;}
  function setIdle(){busy=false;body.removeAttribute("aria-busy");}
  function renderError(err,retry,reconcile){
    clearTimer();setIdle();
    if(!ready())return;
    if([401,403,404].includes(err?.status)){
      stop();body.replaceChildren();status.textContent=t("Профиль недоступен. Открой приложение из Telegram.","Profile unavailable. Open the app in Telegram.");return;
    }
    const intakeDenied=err?.status===503&&["actor_portrait_paused","actor_director_unavailable","actor_storage_unavailable"].includes(err?.error);
    if(intakeDenied)availability=false;
    let message;
    if(intakeDenied)message=unavailable();
    else if(err?.error==="actor_protocol")message=t("Ответ не прошёл проверку. Не запускаю повтор; проверь статус.","The response failed verification. No repeat is initiated; check the status.");
    else if(err?.status===402)message=t("Оплаченного баланса не хватает. Проверь расчёт и баланс.","There are not enough paid credits. Check the quote and balance.");
    else if(err?.status===409)message=t("Состояние изменилось. Обнови данные; новый заказ не нужен.","The state changed. Refresh instead of placing another order.");
    else if(err?.status===429)message=t("Пилот занят. Подожди немного и проверь статус.","The pilot is busy. Wait a little and check the status.");
    else if(err?.status===503)message=t("Портреты временно недоступны. Попробуй позже.","Portraits are temporarily unavailable. Try again later.");
    else if([400,422].includes(err?.status))message=t("Проверь выбранные параметры или обнови расчёт.","Check the selected options or refresh the quote.");
    else message=t("Ответ не получен. Не создавай второй заказ: сначала проверь состояние.","No response received. Check the state before placing another order.");
    status.textContent=message;
    // A definite intake denial is not a reason to resend a POST. Preserve
    // exact status reconciliation for any already accepted/uncertain order.
    const action=reconcile||(intakeDenied?null:retry);
    const actions=action?[btn(reconcile?t("Проверить статус","Check status"):t("Повторить запрос","Retry request"),action)]:[];
    if(active||![400,422].includes(err?.status))actions.push(btn(t("Проверить профиль актёра","Check actor profile"),()=>exit(()=>onProfile())));
    else actions.push(btn(t("Назад к образу","Back to look"),()=>showForm()));
    if(err?.status===402&&openProfile)actions.push(btn(t("Баланс в профиле","Balance in profile"),()=>exit(openProfile)));
    body.replaceChildren(section(null,[h("div",{class:"acts actor-portrait-actions"},actions)]));
  }
  async function perform(path,payload,success,{label,beforeRetry,read=false,preview=false}={}){
    if(!ready()||busy)return;
    setBusy(label||t("Проверяю…","Checking…"));
    const retry=()=>void perform(path,payload,success,{label,beforeRetry,read,preview});
    try{
      const opts=read?{preferConfigured:true,timeout:16000}:{method:"POST",body:payload,timeout:25000};
      const data=await api(path,opts);
      setIdle();if(!ready())return;
      status.textContent="";success(data);
    }catch(err){
      setIdle();if(!ready())return;
      renderError(err,retry,beforeRetry);
    }
  }
  function field(key,label,items){
    const select=h("select",{name:key,"aria-label":label,required:true},items.map(([v,text])=>h("option",{value:v},text)));
    select.value=selection[key];
    select.addEventListener("change",()=>{selection={...selection,[key]:select.value};});
    return h("label",{class:"actor-portrait-field"},[h("span",null,label),select]);
  }
  function showForm(){
    if(!ready()||busy)return;
    if(!canNew()){
      // Do not discard an active recovery route just because intake paused.
      if(active&&["quoting","quoted","queued","running","ready"].includes(active.state)){showStatus(active);return;}
      clearTimer();status.textContent="";
      const alternative=profile.realistic?.illustrated===true&&Array.isArray(profile.looks)&&profile.looks.length&&onIllustrated;
      body.replaceChildren(section(null,[h("h2",null,t("Новый портрет","New portrait")),note(unavailable()),
        btn(t("Проверить доступность","Check availability"),()=>exit(()=>onProfile())),
        profile.actor?btn(t("Вернуться к текущему актёру","Back to current actor"),()=>exit(onSaved)):null,
        alternative?btn(t("Попробовать бесплатный 2D-пилот","Try the free 2D pilot"),()=>exit(onIllustrated)):null]));return;
    }
    clearTimer();active=null;polls=0;status.textContent="";
    const consent=h("input",{type:"checkbox",required:true,name:"fictional"});
    const form=h("form",{class:"actor-portrait-form"});
    form.append(h("div",{class:"actor-portrait-fields"},[
      field("name",t("Псевдоним","Fictional alias"),ALIASES.map(a=>[a,a])),
      field("presentation",t("Образ","Presentation"),[["woman",t("Женский","Woman")],["man",t("Мужской","Man")],["androgynous",t("Андрогинный","Androgynous")]]),
      field("hair",t("Волосы","Hair"),[["dark",t("Тёмные","Dark")],["light",t("Светлые","Light")],["copper",t("Медные","Copper")],["gray",t("Седые","Gray")]]),
      field("age",t("Возраст","Age"),["30","40","50"].map(a=>[a,t(a+" лет",a+" years")])),
      field("style",t("Стиль","Style"),[["casual",t("Повседневный","Casual")],["elegant",t("Элегантный","Elegant")],["creative",t("Творческий","Creative")]])
    ]));
    form.append(h("label",{class:"actor-check"},[consent,t("Вымышленный взрослый образ, не копия реального человека. Разрешаю передать выбранные черты для расчёта и, после подтверждения, создания портрета.",
      "A fictional adult look, not a copy of a real person. I agree to send the selected features for a quote and, after approval, portrait creation.")]));
    form.append(h("button",{type:"submit",class:"act primary"},t("Получить бесплатный расчёт","Get a free quote")));
    form.addEventListener("submit",event=>{
      event.preventDefault();if(!ready()||busy||!canNew()||!form.reportValidity()||!consent.checked)return;
      const payload={request_id:requestId(),name:selection.name,presentation:selection.presentation,hair:selection.hair,age:selection.age,style:selection.style,fictional_adult:true,consent:true};
      // Same exact UUID/body is kept if the quote's response is lost.
      void perform("/actor/portrait/quote",payload,showStatus,{label:t("Готовлю расчёт…","Preparing quote…")});
    });
    const alternative=profile.realistic?.illustrated===true&&Array.isArray(profile.looks)&&profile.looks.length&&onIllustrated;
    body.replaceChildren(section(null,[h("div",{class:"actor-portrait-hero"},[
      h("span",{class:"actor-portrait-kicker"},t("ЛИЧНЫЙ ОБРАЗ","YOUR CHARACTER")),
      h("h2",null,t("Новый вымышленный образ","New fictional look")),
      note(t("GPT Image 2 создаст вымышленный взрослый портрет по выбранным чертам. Фото не нужны.","GPT Image 2 creates a fictional adult portrait from selected features. No photos needed.")),
      h("div",{class:"actor-portrait-price"},[h("strong",null,t("5 кр.","5 credits")),h("span",null,t("2K · 9:16 · только оплаченные кредиты","2K · 9:16 · paid credits only"))])
    ]),form,note(t("Расчёт и сохранение бесплатны. Портрет оплачивается после подтверждения; видео отдельно.","The quote and saving are free. The portrait is charged after approval; video is separate.")),
    profile.actor?btn(t("Вернуться к текущему актёру","Back to current actor"),()=>exit(onSaved)):null,
    alternative?btn(t("Попробовать бесплатный 2D-пилот","Try the free 2D pilot"),()=>exit(onIllustrated)):null]));
  }
  function refresh(id){
    if(!UUID.test(id))return;
    void perform("/actor/portrait/"+id,null,showStatus,{read:true,label:t("Проверяю статус…","Checking status…")});
  }
  function schedule(d){
    if(!ready()||!PENDING.has(d.state)||polls>=6)return;
    clearTimer();timer=setTimeout(()=>{timer=null;if(ready()&&!busy&&active?.id===d.id){polls++;refresh(d.id);}},10000);
  }
  function cancel(d){
    if(!ready()||busy||!["quoting","quoted"].includes(d.state))return;
    void perform("/actor/portrait/"+d.id+"/cancel",{confirm:true},showStatus,{label:t("Отменяю расчёт…","Cancelling quote…"),beforeRetry:()=>refresh(d.id)});
  }
  function approve(d){
    if(!ready()||busy||!canNew()||active!==d||d.state!=="quoted"||!validStatus(d)||!d.can_approve||d.paid_available<5||!APPROVAL.test(d.approval_token||"")||Date.now()>=d.expires_at*1000)return;
    // Only the explicit price-labelled click invokes approval. Lost reply => GET reconciliation.
    void perform("/actor/portrait/"+d.id+"/approve",{approval_token:d.approval_token,confirm:true},showStatus,{label:t("Подтверждаю создание…","Confirming creation…"),beforeRetry:()=>refresh(d.id)});
  }
  function save(d){
    if(!ready()||busy||active!==d||d.state!=="ready")return;
    void perform("/actor/portrait/"+d.id+"/save",{confirm:true},data=>{
      if(!data?.actor?.id||data.actor.look!=="gpt-image-2")throw {status:0,error:"actor_protocol"};
      stop();onProfile(data);
    },{label:t("Сохраняю образ…","Saving character…"),beforeRetry:()=>refresh(d.id)});
  }
  function preview(d,target){
    if(!ready()||busy||active!==d)return;
    // Preview is an authenticated GET; it can never save a profile or create media.
    void perform("/actor/portrait/"+d.id+"/preview",null,result=>{
      if(!ready()||active!==d)return;
      if(result?.id!==d.id||!validImage(result.portrait))throw {status:0,error:"actor_protocol"};
      const accepted=h("input",{type:"checkbox",name:"save_fictional"});
      const saveBtn=btn(profile.actor?t("Заменить актёра этим образом","Replace actor with this look"):t("Сохранить актёра","Save actor"),()=>{if(accepted.checked)save(d);},true);
      accepted.addEventListener("change",()=>{saveBtn.disabled=!accepted.checked;});
      target.replaceChildren(h("img",{class:"actor-portrait-result",src:result.portrait,alt:t("Новый вымышленный портрет","New fictional portrait"),draggable:"false"}),
        note(t("Проверь образ. Пока он не сохранён, предыдущий актёр остаётся без изменений.","Review the look. Your previous actor stays unchanged until you save this one.")),
        h("label",{class:"actor-check"},[accepted,t("Подтверждаю: это вымышленный взрослый, не копия реального человека.","I confirm this is a fictional adult, not a copy of a real person.")]),
        saveBtn,canNew()?btn(t("Выбрать другой образ · новый расчёт","Choose another look · new quote"),showForm):note(unavailable()),
        profile.actor?btn(t("Вернуться к текущему актёру","Back to current actor"),()=>exit(onSaved)):null);
      // The button is inaccessible until the user expressly accepts the viewed portrait.
      body.querySelectorAll("button").forEach(b=>b.disabled=false);saveBtn.disabled=true;
    },{read:true,label:t("Загружаю портрет…","Loading portrait…"),beforeRetry:()=>refresh(d.id)});
  }
  function showStatus(d){
    if(!ready())return;
    if(!validStatus(d))throw {status:0,error:"actor_protocol"};
    clearTimer();active=d;status.textContent="";
    const refreshBtn=()=>btn(t("Проверить статус","Check status"),()=>{polls=0;refresh(d.id);});
    const heading=text=>h("h2",null,text);
    if(d.state==="saved"){
      stop();onProfile();return;
    }
    if(d.state==="quoted"){
      const expired=Date.now()>=d.expires_at*1000;
      const can=canNew()&&d.can_approve&&d.paid_available>=5&&!expired&&APPROVAL.test(d.approval_token||"");
      const content=[heading(t("Твой портрет, точная цена","Your portrait, exact price")),
        h("div",{class:"actor-portrait-price"},[h("strong",null,t("5 кр.","5 credits")),h("span",null,t("GPT Image 2 · 2K · 9:16","GPT Image 2 · 2K · 9:16"))]),
        note(t("Оплаченный баланс: "+d.paid_available+" кр. Пробные и подарочные кредиты не используются.","Paid balance: "+d.paid_available+" credits. Trial and gift credits do not apply.")),
        note(t("Это цена одного портрета. До подтверждения ничего не списывается. Сохранение бесплатно.","This is the price for one portrait. Nothing is charged before approval. Saving is free.")),
        note(t("Расчёт до ","Quote valid until ")+new Date(d.expires_at*1000).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}))];
      if(expired)content.push(note(t("Смета устарела. Проверь статус или отмени расчёт.","The quote expired. Check its status or cancel it.")));
      else if(!canNew())content.push(note(unavailable()));
      else if(d.paid_available<5)content.push(h("p",{class:"actor-portrait-warn"},t("Для портрета нужно ещё "+(5-d.paid_available)+" оплач. кр.","You need "+(5-d.paid_available)+" more paid credits for this portrait.")),openProfile?btn(t("Баланс в профиле","Balance in profile"),()=>exit(openProfile)):null);
      else if(!can)content.push(note(t("Сейчас подтвердить расчёт нельзя. Обнови статус.","Approval is unavailable. Refresh the quote.")));
      if(can)content.push(btn(t("Создать портрет за 5 кр.","Create portrait for 5 credits"),()=>approve(d),true));
      content.push(h("div",{class:"acts actor-portrait-actions"},[refreshBtn(),btn(t("Отменить расчёт","Cancel quote"),()=>cancel(d))]));
      body.replaceChildren(section(null,content));return;
    }
    if(PENDING.has(d.state)){
      const quote=d.state==="quoting";
      body.replaceChildren(section(null,[h("div",{class:"actor-portrait-status"},[h("span",{class:"actor-portrait-dot","aria-hidden":"true"}),heading(quote?t("Готовлю расчёт","Preparing quote"):t("Создаю портрет","Creating portrait"))]),
        note(quote?t("Пока ничего не списано.","Nothing has been charged yet."):t("Заказ подтверждён. Можно закрыть приложение и вернуться позже — состояние сохранится.","The order is confirmed. You can close the app and return later; its state is saved.")),
        refreshBtn(),quote?btn(t("Отменить расчёт","Cancel quote"),()=>cancel(d)):null]));schedule(d);return;
    }
    if(d.state==="ready"){
      const target=h("div",{class:"actor-portrait-preview"});
      body.replaceChildren(section(null,[heading(t("Портрет готов","Your portrait is ready")),target,refreshBtn()]));
      preview(d,target);return;
    }
    const text={expired:t("Срок расчёта истёк","The quote expired"),cancelled:t("Расчёт отменён","Quote cancelled"),failed:t("Не удалось создать портрет","Could not create the portrait")}[d.state];
    body.replaceChildren(section(null,[heading(text),note(d.state==="failed"?t("Не запускаю повтор автоматически. Проверь баланс и статус заказа в профиле.","No automatic retry. Check the balance and order status in your profile."):canNew()?t("Можно запросить новый расчёт.","You can request a new quote."):unavailable()),
      canNew()?btn(t("Выбрать образ заново","Choose a look again"),showForm,true):btn(t("Проверить доступность","Check availability"),()=>exit(()=>onProfile())),profile.actor?btn(t("Вернуться к текущему актёру","Back to current actor"),()=>exit(onSaved)):null,
      d.state==="failed"&&openProfile?btn(t("Баланс в профиле","Balance in profile"),()=>exit(openProfile)):null]));
  }
  if(profile.realistic.active&&profile.realistic.active.state!=="saved")showStatus(profile.realistic.active);else showForm();
  return stop;
}
