/* Authenticated, optional chat-first Studio. Server quotes are authoritative.
 * No prompts, approval tokens or files are persisted in browser storage. */
(() => {
  "use strict";
  const UUID4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const TURN=/^[0-9a-f]{32}$/;
  const ACTIONS=new Set(["library","music","montage","swap","status","studio"]);
  // Source editing has its own files, price and approvals. An explicit swap
  // command is navigation, never an Astra text-to-video prompt.
  function asksForSwap(text) {
    const request=text.toLowerCase().replace(/^(?:(?:привет|пожалуйста|хочу|можно|нужно|сделай|помоги|please|can you|i want to)[\s,!]+)+/,"");
    if (/^(?:\/swap|фейссвап|face ?swap|(?:шаблон[\s«"]+)?портрет в зале|event portrait)(?=$|[\s,.!?»"])/.test(request))return true;
    const command=/^(?:замен(?:а|ить|и(?:те)?|у)|поменя(?:й(?:те)?|ть)|подстав(?:ь(?:те)?|ить)|встав(?:ь(?:те)?|ить)|replace|swap|put)\s+(?:(?:главн[а-яё]+|основн[а-яё]+|мо[еёю]|the|main)\s+){0,2}/.exec(request);
    if (!command)return false;
    return /^(?:геро[а-яё]+|человек[а-яё]*|персонаж[а-яё]*|девушк[а-яё]+|мужчин[а-яё]*|женщин[а-яё]*|парн[а-яё]+|меня|лиц[оа]|акт[её]р[а-яё]*|hero|actor|subject|character|person|face|me)(?=$|[\s,.!?»"])/.test(request.slice(command[0].length));
  }
  const OFFERED=new Set(["offered"]);
  const CANCELLABLE=new Set(["dispatch","screening","awaiting_dot"]);
  const ACTIVE=new Set(["thinking","prepared","dispatch","screening","awaiting_dot","charging","uncertain"]);
  const activeTurn=t=>ACTIVE.has(t.state)||(t.state==="placed"&&(["queued","running"].includes(t.order_status)||t.order_status==="done"&&t.delivery==="sending"));
  const LIMIT=1200;
  const CONSENT="project-brief-privacy-v2";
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
  window.createMiniDirector=({h,api,keepInput,initial,language,onNavigate,onPaid,profilePaid,onUnavailable})=>{
    const en=/^en(?:$|[-_])/i.test(language||initial?.language||"ru");
    const tr=(ru,english)=>en?english:ru;
    const checkingTitle=tr("Проверяем запуск","Checking submission");
    const checkingHint=tr("Подтверждения запуска пока нет. Обнови статус через 15–20 минут. Не запускай заказ повторно.",
      "No confirmation yet. Refresh in 15–20 minutes. Don’t start another order.");
    const profile=str(initial?.profile,80);
    const [gateway,planner]=profile.split(":");
    if(initial?.consent_revision!==CONSENT||!["routerai","revana-project"].includes(gateway)||!["argon-routerai","revana-astra63-high-canary","revana-astra63-high-public"].includes(planner))
      throw Error("Director profile unavailable");
    const policyBase="https://reelseex.pro/web-studio/privacy?lang=";
    const policyAnchor="#director-"+(planner==="argon-routerai"?"argon":"astra")+(gateway==="routerai"?"-routerai":"-revana");
    const policyURL=policyBase+(en?"en":"ru")+policyAnchor;
    function checkedConsent(raw){
      if(raw===null||raw===undefined)return null;
      if(raw.state!=="consent_required"||raw.profile!==profile||raw.revision!==CONSENT||!UUID4.test(raw.client_id)||
        typeof raw.token!=="string"||!TURN.test(raw.token)||!Number.isSafeInteger(raw.expires)||
        typeof raw.text!=="string"||!raw.text||raw.text.length>LIMIT||
        ![policyBase+"ru"+policyAnchor,policyBase+"en"+policyAnchor].includes(raw.privacy_url))throw Error("Invalid consent record");
      return raw.expires*1000>Date.now()?raw:null;
    }
    let turns=new Map(),direct=null,pending=null,consent=null,busy=false,poll=null,refreshing=false,lastRead=Date.now(),closed=false,pollIndex=0;
    let payment=null,paymentOpened=false,showRefreshedWallet=false;
    let readVersion=0,checkingWallet=false,walletStale=false;
    let paused=false,returnRead=false;
    // Read the current owner's paid balance at use time. A profile GET may
    // complete before this panel exists, or while a director GET is in flight.
    const conflict=()=>!!payment&&!!profilePaid&&profilePaid()!==payment.available;
    const unverified=()=>paused||returnRead||checkingWallet||walletStale||conflict();
    const staleMessage=tr("Статус мог устареть. Проверь ещё раз.","Status may be out of date. Check again.");
    const history=h("div",{class:"director-log",role:"log","aria-live":"off","aria-label":tr("Диалог с режиссёром","Conversation with your director"),tabindex:"0"});
    const composer=h("textarea",{id:"director-prompt","data-dictate":"1","aria-label":tr("Сообщение режиссёру","Message your director"),
      placeholder:tr("Что хочешь создать?","What would you like to create?"),rows:3,maxlength:String(LIMIT)});
    keepInput?.(composer);
    const status=h("p",{class:"director-status",role:"status","aria-live":"polite"});
    const pendingBox=h("div",{class:"director-pending"});
    const paymentBox=h("div",{class:"director-payment","aria-live":"polite"});
    const send=h("button",{type:"submit",class:"director-send"},[tr("Отправить","Send")]);
    const button=(label,fn,klass="director-action")=>h("button",{type:"button",class:klass,onclick:fn},[label]);
    const swapAction=button(tr("Замена героя","Character swap"),()=>onNavigate("swap"));
    const actions=h("div",{class:"director-tools"},[
      button(tr("Файлы и инструменты","Files and tools"),()=>onNavigate("files")),
      swapAction,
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
      h("p",{class:"director-privacy"},[h("a",{href:policyURL,target:"_blank",rel:"noopener noreferrer"},[tr("Как обрабатываются данные","How data is processed")])]),
      history,paymentBox,pendingBox,status,form,
      h("small",{class:"director-file-hint"},[tr("Чтобы загрузить исходники, открой «Файлы и инструменты». В чате можно написать или надиктовать запрос.","To upload source media, open Files and tools. You can type or dictate a chat request.")])
    ]);
    function announce(text){status.textContent=text;}
    function alive(){return !closed&&!paused&&panel.isConnected&&!document.hidden;}
    function add(turn,authoritative=false){
      turn=checked(turn);turns.set(turn.id,turn);
      const next=checkedPayment(turn.payment);
      // A status response for an older turn cannot replace a current offer's
      // global payment card. POST on the current turn and root snapshots can.
      if(next&&(authoritative||next.quoteId===turn.id||payment?.quoteId===turn.id||!payment?.quoteId)){
        payment=next;
        if(authoritative)walletStale=false;
        if(busy&&conflict())returnRead=true;
      }
      return turn;
    }
    function replace(data){
      if(data?.enabled!==true || data.profile!==profile || !Array.isArray(data.turns))throw Error("Director profile changed");
      const next=new Map();
      for(const row of data.turns){const t=checked(row);if(next.has(t.id))throw Error("Duplicate director turn");next.set(t.id,t);}
      if(data.consent_revision!==CONSENT)throw Error("Consent changed");
      const order=data.direct_order;
      if(order!=null&&(!Number.isSafeInteger(order.order_id)||order.order_id<=0||
        !["queued","running"].includes(order.order_status)||typeof order.checking_start!=="boolean"))
        throw Error("Invalid active order");
      direct=order??null;
      turns=next;consent=checkedConsent(data.pending_consent);payment=checkedPayment(data.payment);lastRead=Date.now();
      walletStale=!!payment&&Number.isSafeInteger(data.wallet?.paid_credits)&&data.wallet.paid_credits!==payment.available;
      // Initial and recovered snapshots also pass the same gate as re-entry.
      // Never schedule another read from inside the bounded verification.
      if((!refreshing||busy)&&(walletStale||conflict()))returnRead=true;
    }
    function giftQuote(turn){
      const q=turn?.quote;
      return turn?.kind==="gift_quote"&&q?.gift===true&&q.price===0&&["Muse 2","Suno V6.1"].includes(q.model)&&
        q.storyboard_digest===undefined&&q.billing==null&&[q.prompt,tr(q.description,q.description_en),tr(q.consent,q.consent_en)].every(v=>typeof v==="string"&&v.trim());
    }
    function paymentBlocks(turn){
      if(giftQuote(turn))return false;
      return payment?.quoteId===turn.id&&(payment.needsRequote||
        ["insufficient","empty"].includes(payment.reason));
    }
    function checkedStoryboard(q){
      if(!q||typeof q.storyboard_digest!=="string"||!/^[a-f0-9]{64}$/.test(q.storyboard_digest))return null;
      const b=q.storyboard,shots=en?b?.en:b?.ru;
      if(!b||typeof b.brief!=="string"||!b.brief||b.brief.length>1200||!Number.isSafeInteger(b.duration_ms)||b.duration_ms<=0||
        !Array.isArray(shots)||shots.length<1||shots.length>8)return null;
      let end=0;
      for(const [i,row] of shots.entries()){
        if(!row||row.number!==i+1||row.start_ms!==end||!Number.isSafeInteger(row.end_ms)||row.end_ms<=end||
          ![row.timing,row.role,row.subject,row.camera,row.transition].every(x=>typeof x==="string"&&x.length>0&&x.length<=160)||
          ((row.framing!==undefined||row.angle!==undefined)&&![row.framing,row.angle].every(x=>typeof x==="string"&&x.length>0&&x.length<=80)))return null;
        end=row.end_ms;
      }
      if(end!==b.duration_ms)return null;
      const billing=q.billing;
      if(billing!==null&&billing!==undefined){
        if(!Number.isSafeInteger(billing.generation)||billing.generation<=0||billing.storyboard!==1||billing.included_revisions!==2||
          billing.generation+billing.storyboard!==q.price||!Number.isSafeInteger(q.revisions_left)||q.revisions_left<0||q.revisions_left>2)return null;
      }
      return {brief:b.brief,shots,billing,remaining:q.revisions_left};
    }
    function quoteValid(turn){
      const q=turn.quote;
      return OFFERED.has(turn.state)&&q&&Number.isSafeInteger(q.price)&&typeof q.model==="string"&&
        (giftQuote(turn)||(turn.kind==="studio"&&q.price>0&&q.gift!==true))&&
        ((q.storyboard_digest===undefined&&q.billing==null)||!!checkedStoryboard(q))&&
        typeof q.approval_token==="string"&&/^[a-f0-9]{64}$/.test(q.approval_token)&&
        Number.isFinite(expires(q.expires_at))&&expires(q.expires_at)>Date.now();
    }
    function stateLabel(value){
      return ({
        offered:tr("Расчёт готов","Quote ready"),thinking:tr("Готовлю ответ","Preparing a reply"),
        prepared:tr("Готовлю ответ","Preparing a reply"),dispatch:tr("Заявка подтверждена","Request approved"),
        screening:tr("Проверяем заявку","Validating request"),awaiting_dot:tr("Ждёт запуска","Awaiting execution"),
        charging:tr("Проверяем оформление заказа","Checking order creation"),placed:tr("Заказ оформлен","Order placed"),
        uncertain:tr("Нужно проверить состояние. Не запускай повторно.","The state needs checking. Do not retry."),
        guard_declined:tr("Заявка отклонена","Request declined"),
        cancelled:tr("Отменён","Cancelled"),canceled:tr("Отменён","Cancelled"),expired:tr("Расчёт истёк","Quote expired"),
        error:tr("Ошибка","Error"),failed:tr("Не удалось выполнить","Failed"),done:tr("Готово","Ready"),
        completed:tr("Готово","Ready"),answered:tr("Ответ","Reply"),refunded:tr("Возврат","Refunded")
      })[value]||tr("Статус","Status");
    }
    function setControls(){
      composer.disabled=busy||!!pending||!!consent;send.disabled=composer.disabled||!composer.value.trim();
      // Secondary routes remain available when a request's outcome is unknown.
      for(const el of history.querySelectorAll("button[data-director-mutation]"))el.disabled=busy||!!pending||!!consent||
        el.dataset.unavailable==="1"||(unverified()&&el.classList.contains("director-approve"));
    }
    function prefill(text){
      if(busy||pending||consent)return;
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
      const gift=giftQuote(turn);
      if(!gift&&(q.price<=0||q.gift===true||turn.kind==="gift_quote"))return null;
      const board=checkedStoryboard(q);
      const title=h("strong",null,[gift?tr("🎁 Твой подарок","🎁 Your gift"):board?tr("Раскадровка","Storyboard"):tr("Расчёт","Quote")]);
      const fields=[title,h("div",{class:"director-quote-price"},[q.price+" "+tr("кр.","credits")]),
        h("p",null,[[str(q.title,120)||str(q.model,120),str(gift?tr(q.description,q.description_en):q.description)].filter(Boolean).join(" · ")])];
      if(gift)fields.push(h("p",null,[str(q.prompt)]),h("p",{class:"director-privacy"},[str(tr(q.consent,q.consent_en))]));
      if(board){
        fields.push(h("p",null,[tr("Идея: ","Idea: ")+board.brief]),
          h("ol",{class:"director-storyboard"},board.shots.map(row=>h("li",null,[
            h("strong",null,[[row.timing,row.role,row.framing,row.angle].filter(Boolean).join(" · ")]),
            h("p",null,[row.subject]), h("small",null,[tr("Камера: ","Camera: ")+row.camera+" · "+tr("Переход: ","Transition: ")+row.transition])]))));
        if(board.billing)fields.push(h("p",{class:"director-billing"},[
          tr("AI-режиссёр (до 2 правок): ","AI director (up to 2 revisions): ")+board.billing.storyboard+" "+tr("кр.","credit"),h("br",null,[]),
          tr("Генерация: ","Generation: ")+board.billing.generation+" "+tr("кр.","credits"),h("br",null,[]),
          tr("Всего: ","Total: ")+q.price+" "+tr("кр.","credits"),h("br",null,[]),
          tr("Осталось правок: ","Revisions left: ")+board.remaining]));
      }
      if(!gift&&q.prompt)fields.push(h("details",{class:"director-prompt-detail"},[h("summary",null,[tr("Точное описание задания","Exact prompt")]),h("p",null,[str(q.prompt)])]));
      if(OFFERED.has(turn.state)){
        if(paymentBlocks(turn)){
          fields.push(h("small",null,[tr("Проверь баланс и обнови расчёт в карточке ниже. Старый расчёт не будет запущен.","Check the balance and refresh the quote in the card below. The old quote will not be launched.")]));
        }else if(quoteValid(turn)){
          const approve=button(gift?tr("Создать подарок · 0 кр.","Generate gift · 0 credits"):
            (board?tr("Утвердить раскадровку и создать за ","Approve storyboard and create for "):tr("Подтвердить · ","Approve · "))+q.price+" "+tr("кр.","credits"),()=>void startOperation(turn,"approve"),"director-action director-approve");
          approve.setAttribute("data-director-mutation","1");
          fields.push(approve);
        }else fields.push(h("small",{class:"director-expired"},[tr("Расчёт недействителен или истёк. Запроси новый.","Quote has expired or is unavailable. Request a new quote.")]));
        const choices=h("div",{class:"director-quote-actions"});
        const cancel=button(tr("Отменить","Cancel"),()=>void startOperation(turn,"cancel"));
        cancel.setAttribute("data-director-mutation","1");cancel.dataset.unavailable=typeof q.approval_token!=="string"||!q.approval_token?"1":"0";
        choices.append(cancel);
        if(!gift&&(!board||board.remaining===null||board.remaining===undefined||board.remaining>0)){
          if(board)choices.append(button(tr("Изменить раскадровку","Revise storyboard"),()=>prefill(tr("Измени раскадровку: ","Revise the storyboard: "))));
          choices.append(button(tr("Дешевле","Cheaper"),()=>changeOffer(turn,null)));
          if(Array.isArray(q.alternatives))for(const alt of q.alternatives.slice(0,5)){
            if(typeof alt?.model!=="string" || !Number.isSafeInteger(alt.price)||alt.price<0)continue;
            choices.append(button(str(alt.label||alt.model,100)+" · "+alt.price+" "+tr("кр.","credits"),()=>changeOffer(turn,alt.model_id||alt.model)));
          }
          choices.append(button(tr("Другая модель","Another model"),()=>prefill(tr("Предложи другую модель для предыдущей задачи.","Suggest another model for the previous request."))));
        }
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
        const checking=turn.checking_start===true;
        const body=h("div",{class:"director-msg director-assistant"},[
          h("small",{class:"director-state"},[checking?checkingTitle:stateLabel(turn.state)]),
          !checking&&turn.reply?h("p",null,[str(turn.reply)]):null,
          checking?h("p",null,[checkingHint]):renderQuote(turn)
        ]);
        if(turn.order_id!==null&&turn.order_id!==undefined){
          body.append(h("small",null,[tr("Заказ №","Order #")+str(String(turn.order_id),60)]));
          const label=({queued:tr("В очереди","Queued"),running:tr("В работе","Working"),
            done:turn.delivery==="sending"?tr("Ролик готов, отправляю оригинал","Result ready; sending original"):tr("Результат готов","Result is ready"),error:tr("Ошибка заказа","Order failed")})[turn.order_status];
          if(!checking&&label)body.append(h("small",null,[label]));
          if(turn.order_status==="done"&&["document","audio"].includes(turn.delivery))body.append(h("small",null,[tr("Оригинал отправлен в Telegram","Original delivered to Telegram")]));
          else if(turn.order_status==="done"&&turn.delivery!=="sending")body.append(h("small",null,[tr("Проверь оригинал в истории заказов","Check the original in order history")]));
        }
        if(confirmedRefund(turn))body.append(h("small",null,[tr("Кредиты возвращены","Credits refunded")+
          " · "+turn.returned_credits+tr(" кр."," credits")]));
        if(Array.isArray(turn.materials)&&turn.materials.length){
          body.append(h("div",{class:"director-materials"},[h("small",null,[tr("Твои материалы","Your media")]),
            ...turn.materials.slice(0,8).filter(x=>x&&["video","image","audio"].includes(x.kind)&&typeof x.title==="string")
              .map(x=>h("p",null,[str(x.title,140)]))]));
        }
        if(!checking&&Array.isArray(turn.actions))for(const action of turn.actions.slice(0,8)){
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
      if(direct){
        // There is no director turn to replay or approve. Read the owner's
        // current snapshot again without posting a message or starting a job.
        const check=button(tr("Проверить статус","Check status"),()=>void refresh(true,false));
        check.disabled=busy||!!pending;
        const label=direct.order_status==="queued"?tr("В очереди","Queued"):tr("В работе","Working");
        history.append(h("div",{class:"director-msg director-assistant"},[
          h("small",{class:"director-state"},[direct.checking_start?checkingTitle:label]),
          h("small",null,[tr("Заказ №","Order #")+direct.order_id]),
          direct.checking_start?h("p",null,[checkingHint]):null,check
        ]));
      }
      if(consent&&!Array.from(turns.values()).some(t=>t.client_id===consent.client_id))
        history.append(h("div",{class:"director-msg director-user"},[str(consent.text)]));
      if(pending?.kind==="message"&&!consent&&!Array.from(turns.values()).some(t=>t.client_id===pending.body.client_id)){
        history.append(h("div",{class:"director-msg director-user"},[str(pending.body.text)]));
      }
      if(near||busy)history.scrollTop=history.scrollHeight;
      renderPayment();renderPending();setControls();
    }
    function confirmedRefund(turn){
      return ["error","done"].includes(turn.order_status)&&turn.refunded===true&&turn.credits===0&&
        Number.isSafeInteger(turn.returned_credits)&&turn.returned_credits>0;
    }
    function renderPayment(){
      paymentBox.replaceChildren();
      const p=payment;
      if(consent||paused||returnRead||checkingWallet)return;
      if(walletStale||conflict()){
        if(!direct)paymentBox.append(button(tr("Проверить статус","Check status"),()=>void refresh(true,false)));
        return;
      }
      if(!p||(!p.url&&!p.needsRequote&&!showRefreshedWallet))return;
      const active=direct||Array.from(turns.values()).some(t=>t.checking_start===true||
        (t.order_id&&["queued","running"].includes(t.order_status)));
      const offer=turns.get(p.quoteId);
      const separate=offer&&!offer.order_id&&p.required>0&&
        ((p.reason==="insufficient"&&OFFERED.has(offer.state))||p.needsRequote);
      if(active&&!separate)return;
      const funded=p.required!==null&&p.available>=p.required;
      const title=p.reason==="verified_trial_success"?tr("Пробный результат подтверждён","Trial result verified"):
        p.needsRequote&&funded?tr("Обновить расчёт","Refresh the quote"):tr("Баланс для генерации","Generation balance");
      paymentBox.append(h("strong",null,[title]),
        h("p",null,[tr("Доступно: ","Available: ")+p.available+" "+tr("кр.","credits")+
          (p.required!==null?" · "+tr("Стоимость: ","Required: ")+p.required+" "+tr("кр.","credits"):"")]));
      if(p.url){
        const link=h("a",{class:"director-send director-topup",href:p.url,target:"_blank",rel:"noopener noreferrer",
          onclick:event=>{
            if(busy||pending||p!==payment||unverified()){event.preventDefault();return;}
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
      if(!pending&&consent){
        if(consent.expires*1000<=Date.now()){consent=null;announce(tr("Срок заявки истёк. Можно отправить новую.","The request expired. You can send a new one."));return;}
        pendingBox.append(h("strong",null,[tr("Перед первой задачей","Before your first request")]),
          h("p",null,[tr("Чтобы подготовить заказ, передадим текст и расшифровку голосового внешним AI-сервисам. Пока твоя идея сохранена здесь. Не отправляй пароли и чувствительные данные.","To prepare your request, we send text and voice transcripts to external AI services. Your idea is stored here for now. Leave out passwords and sensitive data.")]),
          h("p",null,[h("a",{href:policyURL,target:"_blank",rel:"noopener noreferrer"},[tr("Как обрабатываются данные","How data is processed")])]),
          button(tr("Согласен, продолжить","Agree and continue"),()=>void startConsent("accept"),"director-action director-approve"),
          button(tr("Отмена","Cancel"),()=>void startConsent("reject")));
        return;
      }
      if(!pending)return;
      pendingBox.append(h("p",null,[busy?(pending.kind==="consent-accept"?tr("Проверяю согласие и готовлю ответ…","Checking consent and preparing a reply…"):tr("Отправляю…","Sending…")):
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
      if(busy||pending||consent)return;
      const text=composer.value.trim();
      if(!text||text.length>LIMIT)return;
      if(asksForSwap(text)){
        announce(tr("Открой «Замена героя». Там можно добавить своё видео и фото или выбрать шаблон и загрузить только фото. Для редактирования используется Seedance 2.6 Flash. Стоимость увидишь до запуска.",
          "Open Character swap. Add your video and photo or pick a template and upload just your photo. Seedance 2.6 Flash edits the video. Review the price before starting."));
        swapAction.focus();
        return;
      }
      let id;
      try{id=crypto.randomUUID();if(!UUID4.test(id))throw Error();}catch{announce(tr("Безопасный идентификатор недоступен. Открой приложение заново.","A secure request ID is unavailable. Reopen the app."));return;}
      pending={kind:"message",body:{client_id:id,text,profile,consent_revision:CONSENT},checked:false};await submitPending();
    }
    async function startConsent(action){
      if(!consent||busy||pending||!['accept','reject'].includes(action))return;
      if(consent.expires*1000<=Date.now()){consent=null;render();return;}
      pending={kind:"consent-"+action,body:{client_id:consent.client_id,profile,consent_revision:CONSENT,token:consent.token},checked:false};
      await submitPending();
    }
    async function startOperation(turn,kind){
      if(pending||busy||consent)return;
      const current=turns.get(turn.id);
      if(!current)return;
      if(kind==="approve"&&unverified()){announce(staleMessage);return;}
      if(kind==="approve"&&paymentBlocks(current)){announce(tr("Сначала проверь баланс и обнови расчёт.","Check the balance and refresh the quote first."));render();return;}
      if(kind==="approve"&&!quoteValid(current)){announce(tr("Расчёт истёк. Запроси новый.","This quote expired. Request a new one."));render();return;}
      if(kind==="cancel"&&!OFFERED.has(current.state)&&!(CANCELLABLE.has(current.state)&&!current.order_id))return;
      const token=OFFERED.has(current.state)?current.quote?.approval_token:undefined;
      if(OFFERED.has(current.state)&&!token)return;
      const body=token?{approval_token:token}:{};
      if(kind==="approve"&&current.quote?.storyboard_digest){
        if(!checkedStoryboard(current.quote))return;
        body.storyboard_digest=current.quote.storyboard_digest;
      }
      pending={kind,id:current.id,body,checked:false};await submitPending();
    }
    async function startRequote(){
      if(busy||pending||consent||closed||unverified()||!payment?.needsRequote||!payment.requoteToken||payment.required===null||payment.available<payment.required)return;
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
      // A response issued before this explicit user action can no longer replace its result.
      ++readVersion;refreshing=false;checkingWallet=false;
      busy=true;p.checked=false;announce("");render();
      try{
        const isConsent=p.kind.startsWith("consent-");
        const route=p.kind==="message"?"/mini-studio/director/messages":isConsent?"/mini-studio/director/consent/"+p.kind.slice(8):"/mini-studio/director/turns/"+p.id+"/"+p.kind;
        const raw=await api(route,{method:"POST",body:p.body,timeout:90000});
        if(closed)return;
        if(p.kind==="message"&&raw?.state==="consent_required"){
          const c=checkedConsent(raw);if(!c||c.client_id!==p.body.client_id)throw Error("Mismatched pending request");
          consent=c;pending=null;composer.value="";
          queueMicrotask(()=>{if(!closed&&consent===c)pendingBox.querySelector(".director-approve")?.focus({preventScroll:false});});
        }else if(p.kind==="consent-reject"&&raw?.state==="consent_cancelled"&&raw.client_id===p.body.client_id){
          pending=null;consent=null;composer.value="";announce(tr("Отменено. Ничего не отправлял.","Cancelled. Nothing was sent."));
        }else if(p.kind==="message"||p.kind==="consent-accept"){
          const turn=checked(raw);consent=null;settleMessage(turn,p);
        }else{
          const turn=checked(raw);
          if(turn.id!==p.id)throw Error("Mismatched director turn");
          add(turn,true);pending=null;
          if(p.kind==="approve")void onPaid?.();
          if(p.kind==="requote")announce(tr("Расчёт обновлён. Проверь сумму и подтверди отдельно.","Quote refreshed. Review the price and approve separately."));
        }
      }catch(e){
        // A 4xx other than timeout is definitive, but still read the exact state
        // after any approval/cancellation error. Never auto-replay a mutation.
        if(p.kind.startsWith("consent-")&&e?.status===410){
          consent=null;pending=null;announce(tr("Срок заявки истёк. Можно отправить новую.","The request expired. You can send a new one."));
        }else if(p.kind==="message"&&e?.status>=400&&e.status<500&&e.status!==408&&e.status!==409){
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
        if(p.kind==="message"||p.kind.startsWith("consent-")){
          const data=await api("/mini-studio/director",{timeout:6000});replace(data);
          const turn=knownMessage(p.body.client_id);
          if(turn){consent=null;settleMessage(turn,p,true);announce(tr("Состояние восстановлено.","State recovered."));}
          else if(consent?.client_id===p.body.client_id){
            // Return to the affirmative UI. Never automatically repeat a click.
            pending=null;composer.value="";
          }else if(p.kind==="consent-reject"){pending=null;composer.value="";announce(tr("Заявка больше не ожидает согласия.","The request is no longer awaiting consent."));}
          else if(p.kind==="consent-accept"){pending=null;announce(tr("Не удалось подтвердить состояние заявки. Проверь историю; повторного запуска не было.","Could not confirm the request state. Check history; no automatic retry."));}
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
          else if(p.kind==="cancel"&&turn.state==="cancelled"&&turn.order_id===null&&turn.order_status===null&&turn.checking_start!==true){pending=null;announce(tr("Отмена подтверждена.","Cancellation confirmed."));}
          else if(p.kind==="cancel"&&(same||CANCELLABLE.has(turn.state)&&!turn.order_id))p.checked=true;
          else {pending=null;if(p.kind==="approve")void onPaid?.();}
        }
      }catch{announce(tr("Не удалось проверить. Повтори проверку позже; запуск не повторялся.","Could not check yet. Try checking again later; no launch was repeated."));}
      finally{refreshing=false;busy=false;render();schedule();}
    }
    function clearStale(){
      if(status.textContent.endsWith(staleMessage))
        announce(status.textContent.slice(0,-staleMessage.length).trimEnd());
    }
    async function readSnapshot(current){
      const data=await api("/mini-studio/director",{timeout:6000});
      if(!current())return;
      if(data?.enabled!==true||data.profile!==profile){closed=true;clearTimeout(poll);onUnavailable?.();return;}
      replace(data);render();
    }
    async function verifyWallet(current){
      // A valid snapshot can precede a refund. Compare paid credits with a later
      // owner-bound profile read, then allow at most one additional director GET.
      const paid=await onPaid?.();
      if(!current())return;
      if(!Number.isSafeInteger(paid)||paid<0)throw Error("Balance unavailable");
      if(walletStale||conflict()||paid!==payment?.available){
        await readSnapshot(current);
        if(!current())return;
        if(walletStale||conflict()||paid!==payment?.available)throw Error("Balance changed");
      }
    }
    async function checkTurn(id){
      if(!TURN.test(id)||refreshing||busy||pending||closed||paused)return;
      const version=++readVersion,current=()=>!closed&&version===readVersion;
      refreshing=true;
      try{
        const turn=checked(await api("/mini-studio/director/turns/"+id,{timeout:6000}));
        if(!current())return;
        if(turn.id!==id)throw Error("Mismatched director turn");
        const old=turns.get(id);
        add(turn);
        // A terminal turn may expose a payment prompt just like a full snapshot.
        checkingWallet=walletStale||conflict()||!!payment?.url||!!payment?.needsRequote||
          !!turn.order_id&&["done","error"].includes(turn.order_status);
        render();
        if(old&&(old.state!==turn.state||old.order_status!==turn.order_status||old.checking_start!==turn.checking_start||
                 old.delivery!==turn.delivery||old.refunded!==turn.refunded)){
          const actual=turn.checking_start===true?checkingTitle+". "+checkingHint:
            confirmedRefund(turn)?tr("Кредиты возвращены","Credits refunded"):
            turn.order_status==="error"?tr("Ошибка заказа","Order failed"):
            turn.order_status==="done"&&["document","audio"].includes(turn.delivery)?tr("Оригинал отправлен в Telegram","Original delivered to Telegram"):
            turn.order_status==="done"&&turn.delivery==="sending"?tr("Ролик готов, отправляю оригинал","Result ready; sending original"):
            turn.order_status==="queued"?tr("Заказ в очереди","Order queued"):
            turn.order_status==="running"?tr("Взял в работу","Working"):stateLabel(turn.state);
          announce(actual);
        }
        if(checkingWallet)await verifyWallet(current);
        else if(turn.order_id&&(turn.order_id!==old?.order_id||old?.order_status!==turn.order_status||
          old?.checking_start!==turn.checking_start||old?.refunded!==turn.refunded))void onPaid?.();
        if(current()){
          if(conflict())throw Error("Balance changed");
          clearStale();
        }
      }catch{
        if(!current())return;
        walletStale=true;
        announce(staleMessage);
      }finally{
        if(current()){refreshing=false;checkingWallet=false;renderPayment();setControls();schedule();}
      }
    }
    function schedule(){
      clearTimeout(poll);
      if(!alive()||pending||busy||refreshing)return;
      if(returnRead){
        // Consume the return once. Refreshing the web account calls resume again.
        returnRead=false;walletStale=true;
        void refresh(true,false);return;
      }
      const active=Array.from(turns.values()).filter(activeTurn);
      if(consent){poll=setTimeout(()=>{if(alive())void refresh(true,false);},Math.max(500,Math.min(15000,consent.expires*1000-Date.now()+200)));return;}
      if(active.length)poll=setTimeout(()=>{if(alive())void checkTurn(active[pollIndex++%active.length].id);},active.every(t=>t.state==="uncertain")?20000:5000);
    }
    function directStatus(previous){
      if(!previous)return "";
      if(previous.order_id!==direct?.order_id)
        return tr("Заказ №","Order #")+previous.order_id+". "+
          tr("Проверь результат в разделе «Мои заказы».","Check the result in My orders.");
      return direct.checking_start?checkingTitle:
        direct.order_status==="queued"?tr("Заказ в очереди","Order queued"):tr("В работе","Working");
    }
    async function refresh(force=false,paymentRefresh=force){
      if(paused||busy||pending||closed||refreshing&&!(force&&direct&&!paymentRefresh))return schedule();
      if(!force&&Date.now()-lastRead<15000)return schedule();
      const previous=direct,version=++readVersion;
      const current=()=>!closed&&version===readVersion;
      refreshing=true;
      checkingWallet=!!previous||paymentRefresh||walletStale;
      if(checkingWallet){renderPayment();setControls();}
      try{
        await readSnapshot(current);
        if(!current())return;
        if(checkingWallet||walletStale||conflict()){
          checkingWallet=true;renderPayment();setControls();
          await verifyWallet(current);
        }
        if(!current())return;
        if(conflict())throw Error("Balance changed");
        if(previous&&!paymentRefresh)announce(directStatus(previous));
        else clearStale();
        if(paymentRefresh){paymentOpened=false;showRefreshedWallet=true;}
      }catch{
        if(!current())return;
        walletStale=true;
        const hint=previous&&previous.order_id!==direct?.order_id?directStatus(previous)+" ":"";
        announce(hint+staleMessage);
      }finally{
        if(current()){refreshing=false;checkingWallet=false;renderPayment();setControls();schedule();}
      }
    }
    function pause(){
      if(closed||paused)return;
      // Keep drafts and any in-flight mutation, but retire reads and cached offers
      // before the same panel can become visible again in either shell.
      paused=true;returnRead=true;
      clearTimeout(poll);
      if(!busy){++readVersion;refreshing=false;checkingWallet=false;}
      renderPayment();setControls();
    }
    function balanceChanged(paid){
      if(closed||paused||!payment)return;
      if(!Number.isSafeInteger(paid)||paid<0){
        walletStale=true;
        announce(staleMessage);
      }else if(paid===payment.available)return;
      else if(!refreshing||busy)returnRead=true;
      // In-flight reads recheck the live getter before enabling any action.
      renderPayment();setControls();
      if(returnRead)schedule();
    }
    function resume(){
      if(closed)return;
      paused=false;
      if(returnRead){schedule();return;}
      if(paymentOpened)void refreshPayment();else void refresh();
      schedule();
    }
    function refreshPayment(){showRefreshedWallet=true;return refresh(true);}
    function paymentReturn(){if(paymentOpened&&alive())void refreshPayment();}
    window.addEventListener("focus",paymentReturn);
    document.addEventListener("visibilitychange",paymentReturn);
    composer.addEventListener("input",setControls);
    replace(initial);render();
    return {panel,pause,resume,balanceChanged,
      close(){closed=true;clearTimeout(poll);window.removeEventListener("focus",paymentReturn);
        document.removeEventListener("visibilitychange",paymentReturn);}};
  };
})();
