/* Private Mini App profile. No local storage, public links or automatic launches. */
import {mountRealistic,portraitCapabilities,portraitAvailability,portraitAvailabilityCopy} from "./actor-realistic.b1ab88f1a149af78.js";
const FICTIONAL_ALIASES=["Люмен","Вега","Орион","Кварц"];
const labels={
  copper:"Copper waves · 32",slate:"Silver hair and beard · 42",indigo:"High bun · 36"
};
function requestId(){
  if(crypto.randomUUID)return crypto.randomUUID();
  const b=crypto.getRandomValues(new Uint8Array(16));
  b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
  const hex=Array.from(b,v=>v.toString(16).padStart(2,"0")).join("");
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
}

export function mountActor({panel,allowed,h,api,local:t,section,confirmDialog,keepInput,openProfile}){
  const body=h("div",{class:"actor-content"}),status=h("p",{role:"status","aria-live":"polite"});
  const title=h("h1",null,t("Мой AI-актёр · пилот","My AI actor · pilot"));
  panel.replaceChildren(title,body,status);
  const note=text=>h("p",{class:"hint"},text);
  const btn=(text,click,cls="act")=>h("button",{type:"button",class:cls,onclick:click},text);
  const ready=()=>allowed()&&panel.isConnected;
  let busy=false,stopRealistic=null,profile=null;
  function disposeRealistic(){if(stopRealistic){stopRealistic();stopRealistic=null;}}
  // Only a negotiated GET can assert current availability. Legacy or
  // malformed mutation data never inherits permission from an old snapshot.
  const withoutAvailability=data=>data?.realistic?{...data,realistic:{...data.realistic,new_portrait_available:undefined}}:data;
  function showRealistic(data,{fresh=false}={}){
    disposeRealistic();
    const view=fresh?{...data,realistic:{...data.realistic,active:null}}:data;
    stopRealistic=mountRealistic({panel,body,status,allowed:ready,h,api,t,section,confirmDialog,requestId,
      profile:view,openProfile,onProfile:result=>{
        if(result){const confirmed=withoutAvailability(result);applyProfile(confirmed);void load("/actor",null,confirmed);}
        else void load();
      },
      onSaved:data.actor?()=>saved(data.actor,data):null,
      onIllustrated:data.realistic.illustrated===true&&data.looks?.length?()=>edit(null,data.looks,()=>showRealistic(data,{fresh:true})):null});
  }
  function applyProfile(data){
    disposeRealistic();
    if(!data||!(data.actor===null||data.actor?.id&&Number.isSafeInteger(data.actor.version)))throw Error("profile");
    const realistic=portraitCapabilities(data.realistic);
    if(data.realistic?.enabled===true&&!realistic)throw Error("portrait capability");
    profile=data;
    title.textContent=realistic||data.actor?.look==="gpt-image-2"?t("Мой AI-актёр","My AI actor"):t("Мой AI-актёр · пилот","My AI actor · pilot");
    const active=realistic&&data.realistic.active;
    const resume=active&&!['saved','cancelled','expired','failed'].includes(active.state);
    if(realistic&&(resume||data.actor===null))showRealistic(data);
    else if(data.actor)saved(data.actor,data);
    else if(data.looks?.length)edit(null,data.looks);
    else throw Error("profile");
  }
  function image(src,alt,cls){
    if(typeof src!=="string"||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(src))throw Error("portrait");
    return h("img",{class:cls,src,alt,draggable:"false"});
  }
  const only=(obj,keys)=>obj!==null&&typeof obj==="object"&&!Array.isArray(obj)&&Object.keys(obj).every(k=>keys.includes(k));
  const slotId=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  function profileCapability(value){
    if(!only(value,["enabled","price","model","illustrated","active","new_portrait_available"])||!portraitCapabilities(value))return false;
    const d=value.active;
    if(d===null)return true;
    // GET metadata selects quotes or orders. A saved result belongs to the
    // save operation, never to an active quote on an empty slot.
    if(!only(d,["id","state","price","paid_available","can_approve","model","resolution","aspect_ratio",
      "expires_at","name","approval_token","order_id"])||typeof d.id!=="string")return false;
    const ordered=["queued","running","ready","failed"].includes(d.state);
    if(!ordered&&!["quoting","quoted","expired"].includes(d.state))return false;
    if(ordered?(!Number.isSafeInteger(d.order_id)||d.order_id<=0):d.order_id!==undefined)return false;
    // A sufficient balance is necessary, never sufficient for approval.
    // The server may pause intake, lose readiness or refuse storage.
    return d.can_approve?(d.state==="quoted"&&d.paid_available>=d.price&&typeof d.approval_token==="string"&&/^[0-9a-f]{64}$/.test(d.approval_token)):
      d.approval_token===undefined;
  }
  // Only the complete signed /actor contract may unlock a new draft.
  async function validateProfile(data,trace){
    if(!only(data,["actor","looks","realistic"])||!Array.isArray(data.looks))throw Error("profile");
    const {actor,looks,realistic}=data;
    if(realistic!==undefined&&!profileCapability(realistic))throw Error("capability");
    if(actor===null){
      if(realistic?.illustrated===false){
        if(looks.length!==0)throw Error("choices");
        return;
      }
      const keys=new Set(["copper","slate","indigo"]);
      let slot;
      if(looks.length!==3)throw Error("choices");
      for(const v of looks){
        if(!only(v,["key","title","portrait"])||typeof v.key!=="string"||typeof v.title!=="string"||!v.title.trim())throw Error("choice");
        const [look,id,...extra]=v.key.split(".");
        if(extra.length||!keys.delete(look)||!slotId.test(id)||(slot&&slot!==id))throw Error("choice");
        slot=id;
      }
    }else if(looks.length||!only(actor,["id","version","name","look","portrait"])||
        typeof actor.id!=="string"||!slotId.test(actor.id)||!Number.isSafeInteger(actor.version)||
        actor.version<=0||typeof actor.name!=="string"||!actor.name.trim()||
        !["gpt-image-2","copper","slate","indigo"].includes(actor.look))throw Error("actor");
    const sources=(actor?[actor]:looks).map(row=>row.portrait);
    if(sources.some(src=>typeof src!=="string"||!src.startsWith("data:image/jpeg;base64,/9j/")||
        !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(src)))throw Error("image");
    trace.stage="portrait";
    await Promise.all(sources.map(src=>{
      // Browsers may decode a partial JPEG even without its end marker.
      if((src.length-"data:image/jpeg;base64,".length)%4||!atob(src.slice(-8)).endsWith("\xff\xd9"))throw Error("portrait");
      const img=new Image();
      img.src=src;
      return img.decode();
    }));
  }
  function readFailure(trace,started){
    const {stage,issue,status:code}=trace;
    const elapsed=Math.max(0,Math.round(performance.now()-started));
    const denied=[401,403,404].includes(code);
    const message=denied?t("Профиль недоступен. Открой приложение из Telegram.","Profile unavailable. Open the app in Telegram."):
      code===429?t("Пилот занят или достиг лимита. Попробуй позже.","The pilot is busy or has reached a limit. Try again later."):
      code>=500?t("Профиль временно недоступен. Попробуй позже.","The profile is temporarily unavailable. Try again later."):
      t("Не удалось загрузить сохранённого актёра","Could not load your saved actor");
    status.textContent=message;
    const detail=h("small",{class:"hint","data-stage":stage,"data-issue":issue,"data-http":code??"unknown","data-elapsed-ms":elapsed},
      [stage+" / "+issue+" · HTTP "+(code??"—")+" · "+elapsed+t(" мс"," ms")]);
    body.replaceChildren(detail);
    if(!denied){
      const retry=btn(t("Повторить","Retry"),()=>{if(retry.isConnected&&!busy)void load();});
      body.append(retry);
    }
  }
  async function load(path="/actor",payload=null,confirmed=null){
    if(!ready()||busy)return;
    disposeRealistic();
    busy=true;
    const controls=[...body.querySelectorAll("input,button,select")];
    controls.forEach(c=>c.disabled=true);
    status.textContent=payload?t("Сохраняю…","Saving…"):t("Загружаю…","Loading…");
    const started=performance.now();
    const realRename=path==="/actor/rename"&&payload&&profile?.actor?.look==="gpt-image-2"?profile.actor:null;
    const trace=payload?null:{stage:"headers",issue:"connection",status:null};
    let refresh=null;
    try{
      const data=await api(path,payload?{method:"POST",body:payload,timeout:20000}:{preferConfigured:true,actorTrace:trace,validateProfile});
      if(!ready())return;
      if(realRename){
        // A replay can legitimately report a newer profile or a deletion.
        // Do not display a changed identity/portrait or claim this rename
        // succeeded until the exact response is verified; read-only refresh.
        try{
          const renamed=data?.actor;
          if(!renamed||renamed.id!==payload.id||renamed.version!==payload.version+1||
             renamed.name!==payload.name||renamed.look!==realRename.look||renamed.portrait!==realRename.portrait)throw Error("rename");
          await validateProfile(data,{stage:"portrait"});
        }catch{
          if(ready()){
            status.textContent=t("Не удалось подтвердить новое имя. Обнови профиль.","The new name could not be verified. Refresh the profile.");
            body.replaceChildren(btn(t("Обновить","Refresh"),()=>load()));
          }
          return;
        }
        if(!ready())return;
      }
      if(trace){trace.stage="render";trace.issue="failed";}
      status.textContent="";applyProfile(payload?withoutAvailability(data):data);
      // Legacy mutation responses deliberately omit the negotiated field.
      // Refresh only by authenticated GET; never repeat a paid/write action.
      if(payload)refresh=withoutAvailability(data);
    }catch(err){
      if(!ready())return;
      if(trace){
        if(confirmed&&![401,403,404].includes(trace.status)){
          // The mutation was already confirmed; an availability refresh
          // failure must not make it look like the prior write failed.
          applyProfile(withoutAvailability(confirmed));status.textContent=t("Не удалось обновить доступность нового портрета.","Could not refresh new portrait availability.");
          return;
        }
        readFailure(trace,started);return;
      }
      if([400,422].includes(err.status)&&payload){
        controls.forEach(c=>c.disabled=false);
        status.textContent=t("Проверь имя и выбранный образ.","Check the name and selected look.");
      }else if([401,403,404].includes(err.status)){
        body.replaceChildren();
        status.textContent=t("Профиль недоступен. Открой приложение из Telegram.","Profile unavailable. Open the app in Telegram.");
      }else{
        const stale=err.status===409;
        status.textContent=stale?t("Профиль изменился. Обнови данные.","The profile changed. Refresh it."):
          err.status===429?t("Пилот занят или достиг лимита. Попробуй позже.","The pilot is busy or has reached a limit. Try again later."):
          err.status===503?t("Профиль временно недоступен. Попробуй позже.","The profile is temporarily unavailable. Try again later."):
          t("Нет подтверждения от сервера.","No response from the server.");
        // A lost write may have succeeded. A manual retry sends its original UUID and exact body.
        body.replaceChildren(btn(stale?t("Обновить","Refresh"):t("Повторить","Retry"),
          ()=>stale?load():load(path,payload)));
      }
    }finally{busy=false;}
    if(refresh&&ready())void load("/actor",null,refresh);
  }
  function edit(actor,looks,back=null){
    const real=actor?.look==="gpt-image-2";
    const name=real?h("select",{required:true,"aria-label":t("Имя актёра","Actor name")},
      FICTIONAL_ALIASES.map(alias=>h("option",{value:alias},alias))):
      keepInput(h("input",{type:"text",required:true,maxlength:32,minlength:2,
        value:actor?.name||"",autocomplete:"off",placeholder:t("Например, Мира","For example, Mira")}));
    if(real)name.value=actor.name;
    const form=h("form");
    if(!actor){
      form.append(note(t("Три вымышленных иллюстрированных взрослых образа. Это 2D-портреты, не фотореалистичные аватары.",
        "Three fictional illustrated adult looks. These are 2D portraits, not photoreal avatars.")));
      form.append(h("fieldset",{class:"actor-choices"},[
        h("legend",null,t("Выбери 2D-образ","Choose an illustrated look")),
        looks.map(look=>h("label",null,[
          h("input",{type:"radio",name:"look",value:look.key,required:true}),
          image(look.portrait,""),h("span",null,t(look.title,labels[look.key.split(".")[0]]||look.title))
        ]))
      ]));
    }
    form.append(h("label",{class:"actor-field"},[t("Имя актёра","Actor name"),name]));
    if(actor)form.append(note(t("При смене имени нужно заново запросить смету.","Changing the name requires a new quote.")));
    else form.append(h("label",{class:"actor-check"},[h("input",{type:"checkbox",required:true,name:"fictional"}),
      t("Подтверждаю: это вымышленный взрослый персонаж, не копия реального человека. Разрешаю сохранить образ в профиле.",
        "I confirm this is a fictional adult, not a copy of a real person. I agree to save the look in my profile.")]));
    form.append(h("button",{type:"submit",class:"act primary"},actor?t("Сохранить имя","Save name"):t("Сохранить актёра","Save actor")));
    if(actor)form.append(btn(t("Отмена","Cancel"),()=>saved(actor,profile)));
    else if(back)form.append(btn(t("Вернуться к новому портрету","Back to new portrait"),back));
    form.addEventListener("submit",event=>{
      event.preventDefault();
      if(busy||!ready()||!form.reportValidity())return;
      const label=name.value.trim().normalize("NFC");
      if(label.length<2||!/^\p{L}+(?:[ -]\p{L}+)*$/u.test(label)||(real&&!FICTIONAL_ALIASES.includes(label))){
        status.textContent=real?t("Выбери вымышленный псевдоним из предложенных.","Choose a fictional alias from the list."):
          t("Введи от 2 до 32 букв. Можно добавить пробел или дефис.","Use 2–32 letters. Spaces and hyphens are allowed.");
        name.focus();return;
      }
      if(actor&&actor.name===label){saved(actor,profile);return;}
      const change={request_id:requestId(),name:label};
      if(actor)void load("/actor/rename",{...change,id:actor.id,version:actor.version});
      else void load("/actor",{...change,look:form.elements.look.value,fictional_adult:form.elements.fictional.checked});
    });
    status.textContent="";
    body.replaceChildren(section(actor?t("Новое имя","New name"):null,[
      form,!actor?note(t("Портрет хранится в твоём приватном профиле. Сохранение бесплатно, видео не запускается.",
        "The portrait stays in your private profile. Saving is free and does not start a video.")):null
    ]));
  }
  function saved(actor,data=profile){
    disposeRealistic();
    const real=actor.look==="gpt-image-2",hasRealistic=portraitCapabilities(data?.realistic),availability=portraitAvailability(data?.realistic),canCreate=hasRealistic&&availability===true;
    const recover=hasRealistic&&["quoting","quoted","queued","running","ready"].includes(data.realistic.active?.state);
    const remove=btn(t("Удалить","Delete"),async()=>{
      if(busy||!ready())return;
      const proceed=await confirmDialog(t("Удалить актёра «"+actor.name+"» и портрет? Восстановить их не получится. Оформленные заказы останутся.",
        "Delete "+actor.name+" and the portrait permanently? Existing orders will remain."));
      if(proceed&&remove.isConnected)void load("/actor/delete",{id:actor.id,version:actor.version,confirm:true,request_id:requestId()});
    },"act actor-delete");
    status.textContent="";
    body.replaceChildren(section(null,[
      h("div",{class:"actor-saved"},[
        image(actor.portrait,t("Сохранённый портрет","Saved portrait"),"actor-portrait"),
        h("div",null,[h("strong",null,actor.name),note(t("Приватный профиль","Private profile")),
          note(real?t("Astra использует этот вымышленный портрет как референс. Внешность в каждом видео может меняться.","Astra uses this fictional portrait as a reference. Appearance may vary in each video."):
            t("Astra использует этот 2D-портрет как образец. Внешность в каждом видео может меняться.","Astra uses this illustrated portrait as a reference. Appearance may vary in each video."))])
      ]),
      recover?btn(t("Продолжить работу с портретом","Continue portrait"),()=>showRealistic(data),"act"):null,
      canCreate&&!recover?btn(t("Новый образ · расчёт","New look · quote"),()=>showRealistic(data,{fresh:true}),"act primary"):
        availability!==true&&(hasRealistic||real)?h("div",null,[note(portraitAvailabilityCopy(availability,t)),btn(t("Проверить доступность","Check availability"),()=>load(),"act")]):null,
      h("div",{class:"acts"},[btn(t("Переименовать","Rename"),()=>edit(actor)),remove])
    ]),section(t("Как снять ролик","Make a video"),[
      h("p",null,t("Напиши или скажи в чате с ботом","Type or say this in the bot chat")),
      h("blockquote",null,t("«С этим актёром сделай видео на 5 секунд у моря на закате»",
        "“Make a 5-second video with this actor by the sea at sunset.”")),
      note(t("Проверь модель и цену каждого ролика. Только после отдельного подтверждения FrameHush получит портрет и описание сцены; сохранение профиля не разрешает запуск.",
        "Review the model and price for each video. Only after separate approval will FrameHush receive the portrait and scene; saving the profile does not authorize creation."))
    ]));
  }
  void load();
}
