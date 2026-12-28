/* Authenticated, optional chat-first Studio. Server quotes are authoritative.
 * No prompts, approval tokens or files are persisted in browser storage. */
(() => {
  "use strict";
  const UUID4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const TURN=/^[0-9a-f]{32}$/;
  const ACTIONS=new Set(["library","music","montage","swap","status","studio"]);
  const OFFERED=new Set(["offered"]);
  const CANCELLABLE=new Set(["dispatch","screening","awaiting_dot"]);
  const ACTIVE=new Set(["thinking","prepared","dispatch","screening","awaiting_dot","charging","uncertain"]);
  const activeTurn=t=>ACTIVE.has(t.state)||(t.state==="placed"&&["queued","running"].includes(t.order_status));
  const LIMIT=1200;
  const TRUSTED_CABINET="https://reelseex.pro/web-studio/#profile";
  function trustedCabinet(value){
    // A standalone account destination only: no payment URL, query token,
    // arbitrary path, credentials or provider redirect accepted from a reply.
    if(typeof value!=="string"||value!==TRUSTED_CABINET)return null;
    try{const u=new URL(value);return u.href===TRUSTED_CABINET?u.href:null;}catch{return null;}
  }
  function checkedPayment(raw){
    if(!raw||typeof raw.show!=="boolean"||typeof raw.needs_requote!=="boolean"||
      !["insufficient","empty","none","verified_trial_success"].includes(raw.reason)||
      !Number.isSafeInteger(raw.available)||raw.available<0)return null;
    const validTurn=typeof raw.quote_id==="string"&&TURN.test(raw.quote_id);
    const token=typeof raw.requote_token==="string"&&/^[a-f0-9]{64}$/.test(raw.requote_token)?raw.requote_token:null;
    return {reason:raw.reason,available:raw.available,required:Number.isSafeInteger(raw.required)&&raw.required>=0?raw.required:null,
      quoteId:validTurn?raw.quote_id:null,url:raw.show&&["insufficient","empty","verified_trial_success"].includes(raw.reason)?trustedCabinet(raw.url):null,
      needsRequote:raw.needs_requote&&validTurn,requoteToken:raw.needs_requote&&validTurn?token:null};
  }
  const str=(value,max=8000)=>typeof value==="string"?value.slice(0,max):"";
  const expires=value=>typeof value==="number"?(value<1e12?value*1000:value):Date.parse(value);
  function checked(turn){
    if (!turn || !TURN.test(turn.id) || !UUID4.test(turn.client_id) || typeof turn.state!=="string")
      throw Error("Invalid director turn");
    return turn;
  }
  window.createMiniDirector=({h,api,keepInput,initial,language,onNavigate,onPaid,onUnavailable})=>{
    const en=/^en(?:$|[-_])/i.test(initial?.language||language||"ru");
    const tr=(ru,english)=>en?english:ru;
    const profile=str(initial?.profile,80);
    const [gateway,planner]=profile.split(":");
    if(!["routerai","revana-project"].includes(gateway)||!["argon-routerai","revana-astra63-high-canary"].includes(planner))
      throw Error("Director profile unavailable");
    const gatewayName=gateway==="routerai"?"RouterAI":"Revana";
    const plannerName=planner==="argon-routerai"?"Gemini 4 Argon / Google Vertex":tr("Astra 6.3 high (Revana, пилотный маршрут)","Astra 6.3 high (Revana pilot route)");
    let turns=new Map(),pending=null,busy=false,poll=null,refreshing=false,lastRead=Date.now(),closed=false,pollIndex=0;
    let payment=null,paymentOpened=false,showRefreshedWallet=false;
    const history=h("div",{class:"director-log",role:"log","aria-live":"polite","aria-label":tr("Диалог с режиссёром","Conversation with your director"),tabindex:"0"});
    const composer=h("textarea",{id:"director-prompt","data-dictate":"1","aria-label":tr("Сообщение режиссёру","Message your director"),
      placeholder:tr("Что хочешь создать?","What would you like to create?"),rows:3,maxlength:String(LIMIT)});
    keepInput?.(composer);
    const status=h("p",{class:"director-status",role:"status","aria-live":"polite"});
    const pendingBox=h("div",{class:"director-pending"});
    const paymentBox=h("div",{class:"director-payment","aria-live":"polite"});
    const send=h("button",{type:"submit",class:"director-send"},[tr("Отправить","Send")]);
    const button=(label,fn,klass="director-action")=>h("button",{type:"button",class:klass,onclick:fn},[label]);
    const actions=h("div",{class:"director-tools"},[
      button(tr("Файлы и инструменты","Files and tools"),()=>onNavigate("files")),
      button(tr("Мои заказы","My orders"),()=>onNavigate("status"))
    ]);
    const form=h("form",{class:"director-composer",onsubmit:event=>{event.preventDefault();void startMessage();}},[
      composer,h("div",{class:"director-compose-actions"},[actions,send])
    ]);
    const panel=h("section",{class:"studio-home mini-director","aria-label":tr("Личный режиссёр","Personal director")},[
      h("div",{class:"studio-kicker"},["ReelseeX"]),
      h("h1",null,[tr("Я твой личный режиссёр","I'm your personal director")]),
      h("p",{class:"director-intro"},[tr("Расскажи, что хочешь сделать. Помогу подобрать модель и инструменты, объясню стоимость. Генерация начинается только после твоего подтверждения.",
        "Tell me what you want to make. I'll help choose the right model and tools and explain the cost. Generation starts only after your approval.")]),
      h("p",{class:"director-privacy"},[tr(`Отправляя сообщение, ты разрешаешь обработку текста брифа GLM 5.3 Flash через проектный ${gatewayName}; для плана видео — ${plannerName}. Не указывай контакты, пароли, ключи и личные данные. Для материалов используются только безопасные обозначения.`,
        `By sending a message you allow brief text processing by GLM 5.3 Flash via project ${gatewayName}, and video planning via ${plannerName}. Do not include contact details, passwords, keys, or private data. Media uses safe aliases only.`)]),
      history,paymentBox,pendingBox,status,form,
      h("small",{class:"director-file-hint"},[tr("Чтобы загрузить исходники, открой «Файлы и инструменты». В чате можно написать или надиктовать запрос.","To upload source media, open Files and tools. You can type or dictate a chat request.")])
    ]);
    function announce(text){status.textContent=text;}
    function alive(){return !closed&&panel.isConnected&&!document.hidden;}
    function add(turn,authoritative=false){
      turn=checked(turn);turns.set(turn.id,turn);
      const next=checkedPayment(turn.payment);
      // A status response for an older turn cannot replace a current offer's
      // global payment card. POST on the current turn and root snapshots can.
      if(next&&(authoritative||next.quoteId===turn.id||payment?.quoteId===turn.id||!payment?.quoteId))
        payment=next;
      return turn;
    }
    function replace(data){
      if(data?.enabled!==true || data.profile!==profile || !Array.isArray(data.turns))throw Error("Director profile changed");
      const next=new Map();
      for(const row of data.turns){const t=checked(row);if(next.has(t.id))throw Error("Duplicate director turn");next.set(t.id,t);}
      turns=next;payment=checkedPayment(data.payment);lastRead=Date.now();
    }
    function paymentBlocks(turn){
      return payment?.quoteId===turn.id&&(payment.needsRequote||
        ["insufficient","empty"].includes(payment.reason));
    }
    function quoteValid(turn){
      const q=turn.quote;
      return OFFERED.has(turn.state)&&q&&Number.isSafeInteger(q.price)&&q.price>0&&typeof q.model==="string"&&
        typeof q.approval_token==="string"&&/^[a-f0-9]{64}$/.test(q.approval_token)&&
        Number.isFinite(expires(q.expires_at))&&expires(q.expires_at)>Date.now();
    }
    function stateLabel(value){
      return ({
        offered:tr("Расчёт готов","Quote ready"),thinking:tr("Готовлю ответ","Preparing a reply"),
        prepared:tr("Готовлю ответ","Preparing a reply"),dispatch:tr("Заявка подтверждена","Request approved"),
        screening:tr("Проверяем заявку","Validating request"),awaiting_dot:tr("Ждёт запуска","Awaiting execution"),
        charging:tr("Проверяем оформление заказа","Checking order creation"),placed:tr("Заказ оформлен","Order placed"),
        uncertain:tr("Требуется сверка. Не запускай повторно.","Reconciliation required. Do not retry."),
        guard_declined:tr("Заявка отклонена","Request declined"),
        cancelled:tr("Отменён","Cancelled"),canceled:tr("Отменён","Cancelled"),expired:tr("Расчёт истёк","Quote expired"),
        error:tr("Ошибка","Error"),failed:tr("Не удалось выполнить","Failed"),done:tr("Готово","Ready"),
        completed:tr("Готово","Ready"),answered:tr("Ответ","Reply"),refunded:tr("Возврат","Refunded")
      })[value]||tr("Статус","Status");
    }
    function setControls(){
      composer.disabled=busy||!!pending;send.disabled=composer.disabled||!composer.value.trim();
      // Secondary routes remain available when a request's outcome is unknown.
      for(const el of history.querySelectorAll("button[data-director-mutation]"))el.disabled=busy||!!pending||el.dataset.unavailable==="1";
    }
    function prefill(text){
      if(busy||pending)return;
      composer.value=text.slice(0,LIMIT);setControls();composer.focus();
      announce(tr("Проверь сообщение и отправь, когда готов.","Review the message, then send it when ready."));
    }
    function changeOffer(turn,model){
      const message=model?tr("Предложи новый расчёт для предыдущей задачи с моделью ","Prepare a new quote for the previous request using ") + model :
        tr("Предложи более дешёвый вариант для предыдущей задачи.","Suggest a cheaper option for the previous request.");
      // A new valid prompt supersedes the older unapproved quote on the server.
      // Drafting the next message never approves or submits a generation.
      prefill(message);
    }
    function renderQuote(turn){
      const q=turn.quote;if(!q||!Number.isSafeInteger(q.price)||q.price<0)return null;
      const title=h("strong",null,[tr("Расчёт","Quote")]);
      const fields=[title,h("div",{class:"director-quote-price"},[q.price+" "+tr("кр.","credits")]),
        h("p",null,[str(q.description)||str(q.model,120)]),
        q.prompt?h("details",{class:"director-prompt-detail"},[h("summary",null,[tr("Описание задания","Proposed prompt")]),h("p",null,[str(q.prompt)])]):null];
      if(q.model)fields.push(h("small",null,[tr("Модель: ","Model: ")+str(q.model,120)]));
      if(OFFERED.has(turn.state)){
        if(paymentBlocks(turn)){
          fields.push(h("small",null,[tr("Проверь баланс и обнови расчёт в карточке ниже. Старый расчёт не будет запущен.","Check the balance and refresh the quote in the card below. The old quote will not be launched.")]));
        }else if(quoteValid(turn)){
          const approve=button(tr("Подтвердить · ","Approve · ")+q.price+" "+tr("кр.","credits"),()=>void startOperation(turn,"approve"),"director-action director-approve");
          approve.setAttribute("data-director-mutation","1");
          fields.push(approve);
        }else fields.push(h("small",{class:"director-expired"},[tr("Расчёт недействителен или истёк. Запроси новый.","Quote has expired or is unavailable. Request a new quote.")]));
        const choices=h("div",{class:"director-quote-actions"});
        const cancel=button(tr("Отменить","Cancel"),()=>void startOperation(turn,"cancel"));
        cancel.setAttribute("data-director-mutation","1");cancel.dataset.unavailable=typeof q.approval_token!=="string"||!q.approval_token?"1":"0";
        choices.append(cancel,button(tr("Дешевле","Cheaper"),()=>changeOffer(turn,null)));
        if(Array.isArray(q.alternatives))for(const alt of q.alternatives.slice(0,5)){
          if(typeof alt?.model!=="string" || !Number.isSafeInteger(alt.price)||alt.price<0)continue;
          choices.append(button(str(alt.label||alt.model,100)+" · "+alt.price+" "+tr("кр.","credits"),()=>changeOffer(turn,alt.model_id||alt.model)));
        }
        choices.append(button(tr("Другая модель","Another model"),()=>prefill(tr("Предложи другую модель для предыдущей задачи.","Suggest another model for the previous request."))));
        fields.push(choices,h("small",null,[tr("Новый запрос отменяет старый неподтверждённый расчёт. Списание только после отдельного подтверждения.",
          "Sending a new request replaces the old unapproved quote. A separate approval is required before charging.")]));
      }
      return h("div",{class:"director-quote"},fields);
    }
    function render(){
      const near=history.scrollHeight-history.scrollTop-history.clientHeight<100;
      history.replaceChildren();
      for(const turn of turns.values()){
        if(turn.text)history.append(h("div",{class:"director-msg director-user"},[str(turn.text)]));
        const body=h("div",{class:"director-msg director-assistant"},[
          h("small",{class:"director-state"},[stateLabel(turn.state)]),
          turn.reply?h("p",null,[str(turn.reply)]):null,
          renderQuote(turn)
        ]);
        if(turn.order_id!==null&&turn.order_id!==undefined){
          body.append(h("small",null,[tr("Заказ №","Order #")+str(String(turn.order_id),60)]));
          const label=({queued:tr("В очереди","Queued"),running:tr("В работе","Working"),
            done:tr("Результат готов","Result is ready"),error:tr("Ошибка заказа","Order failed")})[turn.order_status];
          if(label)body.append(h("small",null,[label]));
          if(turn.order_status==="done"&&turn.delivery==="document")body.append(h("small",null,[tr("Оригинал отправлен в Telegram","Original delivered to Telegram")]));
          else if(turn.order_status==="done")body.append(h("small",null,[tr("Проверь оригинал в истории заказов","Check the original in order history")]));
        }
        if(Array.isArray(turn.materials)&&turn.materials.length){
          body.append(h("div",{class:"director-materials"},[h("small",null,[tr("Твои материалы","Your media")]),
            ...turn.materials.slice(0,8).filter(x=>x&&["video","image","audio"].includes(x.kind)&&typeof x.title==="string")
              .map(x=>h("p",null,[str(x.title,140)]))]));
        }
        if(Array.isArray(turn.actions))for(const action of turn.actions.slice(0,8)){
          if(!ACTIONS.has(action?.kind))continue;
          body.append(button(str(action.label,140)||tr("Открыть","Open"),()=>onNavigate(action.kind)));
        }
        // Only approved, not already queued/executing orders can be asked to cancel.
        if(CANCELLABLE.has(turn.state)&&!turn.order_id){
          const c=button(tr("Отменить до запуска","Cancel before start"),()=>void startOperation(turn,"cancel"));
          c.setAttribute("data-director-mutation","1");body.append(c);
        }
        if(activeTurn(turn))body.append(button(tr("Проверить статус","Check status"),()=>void checkTurn(turn.id)));
        if(turn.order_id)body.append(button(tr("Открыть мои заказы","Open my orders"),()=>onNavigate("status")));
        history.append(body);
      }
      if(pending?.kind==="message"&&!Array.from(turns.values()).some(t=>t.client_id===pending.body.client_id)){
        history.append(h("div",{class:"director-msg director-user"},[str(pending.body.text)]));
      }
      if(near||busy)history.scrollTop=history.scrollHeight;
      renderPayment();renderPending();setControls();
    }
    function renderPayment(){
      paymentBox.replaceChildren();
      const p=payment;
      if(!p||(!p.url&&!p.needsRequote&&!showRefreshedWallet))return;
      const funded=p.required!==null&&p.available>=p.required;
      const title=p.reason==="verified_trial_success"?tr("Пробный результат подтверждён","Trial result verified"):
        p.needsRequote&&funded?tr("Обновить расчёт","Refresh the quote"):tr("Баланс для генерации","Generation balance");
      paymentBox.append(h("strong",null,[title]),
        h("p",null,[tr("Доступно: ","Available: ")+p.available+" "+tr("кр.","credits")+
          (p.required!==null?" · "+tr("Стоимость: ","Required: ")+p.required+" "+tr("кр.","credits"):"")]));
      if(p.url){
        const link=h("a",{class:"director-send director-topup",href:p.url,target:"_blank",rel:"noopener noreferrer",
          onclick:event=>{
            if(busy||pending){event.preventDefault();return;}
            paymentOpened=true;showRefreshedWallet=true;
            announce(tr("После возвращения проверь баланс. Заказ не запускается автоматически.","After returning, check your balance. No order starts automatically."));
          }},[tr("Пополнить и продолжить","Top up and continue")]);
        if(busy||pending){link.setAttribute("aria-disabled","true");link.removeAttribute("href");}
        paymentBox.append(link,h("small",null,[tr("Откроется личный кабинет. Войди при необходимости. Списание только на сайте после твоего решения.",
          "Opens your account. Sign in if needed. Payment is only on the website after your decision.")]));
      }
      if(p.needsRequote&&funded){
        const rq=button(tr("Обновить расчёт","Refresh quote"),()=>void startRequote(),"director-action director-approve");
        rq.disabled=busy||!!pending||!p.requoteToken;
        paymentBox.append(rq,h("small",null,[tr("Проверим актуальную стоимость того же задания. Затем потребуется отдельное подтверждение.","We'll check the current price for the same request. Separate approval is required afterward.")]));
      }
      const check=button(tr("Проверить баланс","Check balance"),()=>void refreshPayment());
      check.disabled=busy||!!pending;paymentBox.append(check);
    }
    function renderPending(){
      pendingBox.replaceChildren();
      if(!pending)return;
      pendingBox.append(h("p",null,[busy?tr("Отправляю…","Sending…"):
        tr("Ответ не получен. Не создавай повторный заказ: сначала проверь состояние.","No response received. Don't create a duplicate order: check its status first.")]));
      if(!busy){
        pendingBox.append(button(tr("Проверить состояние","Check state"),()=>void resolvePending()));
        if(pending.checked)pendingBox.append(button(pending.kind==="approve"?tr("Повторить то же подтверждение","Retry the same approval"):
          pending.kind==="cancel"?tr("Повторить отмену","Retry cancellation"):pending.kind==="requote"?tr("Повторить обновление расчёта","Retry quote refresh"):tr("Повторить то же сообщение","Retry the same message"),()=>void submitPending()));
      }
    }
    function knownMessage(client){return Array.from(turns.values()).find(t=>t.client_id===client);}
    function settleMessage(turn,p,authoritative=false){
      if(turn.client_id!==p.body.client_id)throw Error("Mismatched director client id");
      // The server serializes prompts and expires all previous unapproved offers.
      // Prevent stale approval buttons until the authoritative next snapshot.
      if(!authoritative)for(const [id,old] of turns)if(id!==turn.id&&OFFERED.has(old.state))
        turns.set(id,{...old,state:"expired",quote:old.quote?{...old.quote,approval_token:null}:null});
      if(authoritative)turns.set(turn.id,checked(turn));else add(turn,true);
      pending=null;composer.value="";
    }
    async function startMessage(){
      if(busy||pending)return;
      const text=composer.value.trim();
      if(!text||text.length>LIMIT)return;
      let id;
      try{id=crypto.randomUUID();if(!UUID4.test(id))throw Error();}catch{announce(tr("Безопасный идентификатор недоступен. Открой приложение заново.","A secure request ID is unavailable. Reopen the app."));return;}
      pending={kind:"message",body:{client_id:id,text,profile},checked:false};await submitPending();
    }
    async function startOperation(turn,kind){
      if(pending||busy)return;
      const current=turns.get(turn.id);
      if(!current)return;
      if(kind==="approve"&&paymentBlocks(current)){announce(tr("Сначала проверь баланс и обнови расчёт.","Check the balance and refresh the quote first."));render();return;}
      if(kind==="approve"&&!quoteValid(current)){announce(tr("Расчёт истёк. Запроси новый.","This quote expired. Request a new one."));render();return;}
      if(kind==="cancel"&&!OFFERED.has(current.state)&&!(CANCELLABLE.has(current.state)&&!current.order_id))return;
      const token=OFFERED.has(current.state)?current.quote?.approval_token:undefined;
      if(OFFERED.has(current.state)&&!token)return;
      pending={kind,id:current.id,body:token?{approval_token:token}:{},checked:false};await submitPending();
    }
    async function startRequote(){
      if(busy||pending||closed||!payment?.needsRequote||!payment.requoteToken||payment.required===null||payment.available<payment.required)return;
      const current=turns.get(payment.quoteId);
      if(!current)return;
      pending={kind:"requote",id:current.id,body:{requote_token:payment.requoteToken,profile},
        oldApproval:current.quote?.approval_token||null,checked:false};
      await submitPending();
    }
    async function submitPending(){
      if(!pending||busy||closed)return;
      const p=pending;
      if(p.kind==="approve"&&(!quoteValid(turns.get(p.id)||{})||paymentBlocks(turns.get(p.id)||{}))){
        pending=null;announce(tr("Расчёт истёк. Запроси новый.","This quote expired. Request a new one."));render();return;
      }
      busy=true;p.checked=false;announce("");render();
      try{
        const route=p.kind==="message"?"/mini-studio/director/messages":"/mini-studio/director/turns/"+p.id+"/"+p.kind;
        const turn=checked(await api(route,{method:"POST",body:p.body,timeout:90000}));
        if(closed)return;
        if(p.kind==="message")settleMessage(turn,p);
        else{
          if(turn.id!==p.id)throw Error("Mismatched director turn");
          add(turn,true);pending=null;
          if(p.kind==="approve")void onPaid?.();
          if(p.kind==="requote")announce(tr("Расчёт обновлён. Проверь сумму и подтверди отдельно.","Quote refreshed. Review the price and approve separately."));
        }
      }catch(e){
        // A 4xx other than timeout is definitive, but still read the exact state
        // after any approval/cancellation error. Never auto-replay a mutation.
        if(p.kind==="message"&&e?.status>=400&&e.status<500&&e.status!==408&&e.status!==409){
          pending=null;announce(str(e.message,300)||tr("Сообщение не принято.","The message was not accepted."));
        }else announce(e?.status>=400&&e.status<500?str(e.message,300)||tr("Действие не принято. Проверяю состояние.","Action not accepted. Checking state."):
          tr("Связь прервалась. Проверяю состояние без повторного запуска…","Connection interrupted. Checking state without resubmitting…"));
      }finally{busy=false;render();}
      if(!closed&&pending===p)await resolvePending();else schedule();
    }
    async function resolvePending(){
      if(!pending||busy||refreshing)return;
      const p=pending;refreshing=true;busy=true;render();
      try{
        if(p.kind==="message"){
          const data=await api("/mini-studio/director",{timeout:6000});replace(data);
          const turn=knownMessage(p.body.client_id);
          if(turn){settleMessage(turn,p,true);announce(tr("Состояние восстановлено.","State recovered."));}
          else p.checked=true;
        }else{
          const turn=checked(await api("/mini-studio/director/turns/"+p.id,{timeout:6000}));
          if(turn.id!==p.id)throw Error("Mismatched director turn");add(turn);
          const same=OFFERED.has(turn.state)&&turn.quote?.approval_token===p.body.approval_token;
          if(p.kind==="requote"){
            if(OFFERED.has(turn.state)&&quoteValid(turn)&&turn.quote.approval_token!==p.oldApproval&&!paymentBlocks(turn)){
              pending=null;announce(tr("Расчёт обновлён. Подтверди отдельно.","Quote refreshed. Approve separately."));
            }else if(payment?.quoteId===p.id&&payment.needsRequote&&payment.requoteToken===p.body.requote_token)p.checked=true;
            else if(!OFFERED.has(turn.state)&&turn.state!=="expired")pending=null;
          }else if(p.kind==="approve"&&same&&paymentBlocks(turn))pending=null;
          else if(p.kind==="approve"&&same&&quoteValid(turn))p.checked=true;
          else if(p.kind==="cancel"&&(same||CANCELLABLE.has(turn.state)&&!turn.order_id))p.checked=true;
          else {pending=null;if(p.kind==="approve")void onPaid?.();}
        }
      }catch{announce(tr("Не удалось проверить. Повтори проверку позже; запуск не повторялся.","Could not check yet. Try checking again later; no launch was repeated."));}
      finally{refreshing=false;busy=false;render();schedule();}
    }
    async function checkTurn(id){
      if(!TURN.test(id)||refreshing||busy)return;
      refreshing=true;
      try{
        const turn=checked(await api("/mini-studio/director/turns/"+id,{timeout:6000}));
        if(turn.id!==id)throw Error("Mismatched director turn");
        const old=turns.get(id);add(turn);render();
        if(turn.order_id&&turn.order_id!==old?.order_id)void onPaid?.();
      }catch{announce(tr("Статус временно недоступен. Проверь позже.","Status is temporarily unavailable. Check again later."));}
      finally{refreshing=false;schedule();}
    }
    function schedule(){
      clearTimeout(poll);
      if(!alive()||pending||busy)return;
      const active=Array.from(turns.values()).filter(activeTurn);
      if(active.length)poll=setTimeout(()=>{if(alive())void checkTurn(active[pollIndex++%active.length].id);},active.every(t=>t.state==="uncertain")?20000:5000);
    }
    async function refresh(force=false){
      if(refreshing||busy||pending||closed)return schedule();
      if(!force&&Date.now()-lastRead<15000)return schedule();
      refreshing=true;
      try{
        const data=await api("/mini-studio/director",{timeout:6000});
        if(data?.enabled!==true||data.profile!==profile){closed=true;clearTimeout(poll);onUnavailable?.();return;}
        replace(data);render();
        if(force){paymentOpened=false;showRefreshedWallet=true;renderPayment();void onPaid?.();}
      }catch{announce(tr("История временно недоступна. Последние ответы сохранены на экране.","History is temporarily unavailable. Last replies remain on screen."));}
      finally{refreshing=false;schedule();}
    }
    function refreshPayment(){showRefreshedWallet=true;return refresh(true);}
    function paymentReturn(){if(paymentOpened&&alive())void refreshPayment();}
    window.addEventListener("focus",paymentReturn);
    document.addEventListener("visibilitychange",paymentReturn);
    composer.addEventListener("input",setControls);
    replace(initial);render();
    return {panel,resume(){if(paymentOpened)void refreshPayment();else void refresh();schedule();},
      close(){closed=true;clearTimeout(poll);window.removeEventListener("focus",paymentReturn);
        document.removeEventListener("visibilitychange",paymentReturn);}};
  };
})();
