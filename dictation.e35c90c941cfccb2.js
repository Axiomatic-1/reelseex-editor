/* Voice is a way to edit a prompt, not to submit a job or supply a source track.
 * One interaction at a time; the browser never records or transmits on page load. */
(() => {
  "use strict";
  const selector = "[data-dictate],#prompt,#mini-studio-prompt,#anime-prompt,#description,#music-prompt,#music-style,#music-lyrics,#music-text";
  const sizeLimit = 2 * 1024 * 1024;
  const types = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
  const tr = (ru, en) => (window.ReelseexLocale?.lang === "en" ||
      (!window.ReelseexLocale && /^en(?:$|[-_])/i.test(window.Telegram?.WebApp?.initDataUnsafe?.user?.language_code || navigator.language || ""))) ? en : ru;
  const elem = (name, value) => {const e=document.createElement(name); if(value) e.textContent=value; return e;};

  window.mountReelseexDictation = ({identity, recognize}) => {
    let active, draft=null;
    const seen=new WeakSet(), controls=new WeakMap();
    // In-memory transcript only, scoped to this tab, account, field and mode. Never store audio.
    const scope=f=>[location.pathname,new URLSearchParams(location.search).get("screen")||"",
      f.dataset.dictateKey||f.id||f.getAttribute("aria-label")||f.placeholder||"",f.closest("form")?.id||"",
      ...[...(f.closest("form")?.querySelectorAll("select")||[])].slice(0,8).map(x=>x.value)].join("|");
    const dock=elem("aside"),headline=elem("strong"),clock=elem("span"),primary=elem("button"),dismiss=elem("button");
    dock.className="rx-voice-dock";dock.hidden=true;dock.setAttribute("aria-label",tr("Управление диктовкой","Dictation controls"));
    headline.setAttribute("role","status");clock.setAttribute("aria-hidden","true");primary.type=dismiss.type="button";
    primary.className="rx-voice-stop";dismiss.className="rx-voice-cancel";dismiss.textContent=tr("Отмена","Cancel");
    dock.append(headline,clock,primary,dismiss);document.body.append(dock);
    function showDock(title,label){
      dock.hidden=false;headline.textContent=title;clock.hidden=true;
      primary.hidden=!label;if(label)primary.textContent=label;
    }
    // Only Mini Studio needs to pause its quote until this input is resolved.
    // Notify synchronously, before permission/ASR or any subsequent click.
    function studioPending(field, pending) {
      if(field.id!=="mini-studio-prompt")return;
      field.toggleAttribute("data-dictation-pending",pending);
      field.dispatchEvent(new Event("dictationchange"));
    }
    function stopSession(message,save=false) {
      const s=active;if(!s)return;
      if(save&&s.phase==="review"&&s.identity===identity()&&s.ui.preview.value.trim()){
        draft={owner:s.identity,key:s.key,text:s.ui.preview.value.slice(0,16000)};
      }
      active=null;clearTimeout(s.timer);clearTimeout(s.networkTimer);clearInterval(s.tick);clearTimeout(s.permissionTimer);
      if(s.rec?.state==="recording"){try{s.rec.stop();}catch{}}
      s.stream?.getTracks().forEach(t=>t.stop());
      s.abort?.abort();s.blob=null;s.parts=[];dock.hidden=true;clock.textContent="";s.ui.reset(message);
      studioPending(s.field,false);
    }
    function review(s,text){
      s.phase="review";s.ui.preview.value=text;s.ui.preview.hidden=false;
      s.ui.cancel.hidden=s.ui.redo.hidden=false;s.ui.action.disabled=false;
      s.ui.action.textContent=tr("Добавить в поле","Insert into field");dock.hidden=true;
      s.ui.status.textContent=tr("Проверь текст. Заказ ещё не создан.","Review the text. No order has been created.");
      if(s.field.id==="mini-studio-prompt"){
        s.ui.cancel.textContent=tr("Не использовать","Discard transcript");
        s.ui.status.textContent=tr("Добавь текст в описание или выбери «Не использовать».","Insert the text or discard the transcript before calculating.");
      }
    }
    function restore(){
      if(draft&&draft.owner!==identity())draft=null;
      if(active||!draft||document.hidden)return;
      for(const field of document.querySelectorAll(selector)){
        const ui=controls.get(field);
        if(!ui||!field.getClientRects().length||field.matches(":disabled,[readonly]")||scope(field)!==draft.key)continue;
        const s={field,ui,key:draft.key,identity:draft.owner,parts:[],bytes:0};
        const text=draft.text;draft=null;active=s;studioPending(field,true);review(s,text);return;
      }
    }
    dismiss.onclick=()=>stopSession();
    primary.onclick=()=>{const s=active;if(!s||!valid(s))return; if(s.phase==="recording")endRecording(s,true);else if(s.phase==="recorded")void send(s);};
    // A collecting montage refreshes every 4s and replaces its textarea. Only the exact
    // same authenticated order may inherit an in-flight recorder or an editable preview.
    function rebind(s) {
      if(s.field.isConnected||!s.field.dataset.dictateKey||s.identity!==identity()||document.hidden)return;
      const next=[...document.querySelectorAll("[data-dictate-key]")].find(f=>scope(f)===s.key&&f.getClientRects().length&&!f.matches(":disabled,[readonly]"));
      if(!next)return;
      attach(next);const ui=controls.get(next);if(!ui)return;
      const previous=s.ui;
      for(const name of ["action","cancel","redo"]){
        ui[name].hidden=previous[name].hidden;ui[name].disabled=previous[name].disabled;ui[name].textContent=previous[name].textContent;
      }
      ui.status.textContent=previous.status.textContent;ui.preview.hidden=previous.preview.hidden;
      if(s.phase==="review"){
        ui.preview.value=previous.preview.value;ui.preview.setSelectionRange(previous.preview.selectionStart,previous.preview.selectionEnd);
        if(s.reviewFocus&&document.activeElement===document.body)ui.preview.focus({preventScroll:true});
      }
      studioPending(s.field,false);
      s.ui=ui;s.field=next;
      studioPending(next,true);
    }
    function valid(s) {
      if(active===s)rebind(s);
      return active===s && s.identity===identity() && !document.hidden &&
        s.field.isConnected && scope(s.field)===s.key && !s.field.matches(":disabled,[readonly]") && s.field.getClientRects().length>0;
    }
    async function send(s) {
      if (!valid(s) || !s.blob) return stopSession();
      const blob=s.blob; s.blob=null; s.phase="sending";
      showDock(tr("Распознаю запись…","Transcribing…"));s.ui.status.textContent=headline.textContent;
      s.ui.action.disabled=true;
      s.abort=new AbortController();
      s.networkTimer=setTimeout(()=>s.abort.abort(),110000);
      try {
        const {text} = await recognize(blob,s.abort.signal);
        if (!valid(s)) {if(active===s)stopSession();return;}
        if (typeof text!=="string" || !text.trim()) throw Error();
        review(s,text);s.ui.preview.focus();
      } catch(e) {
        if (active===s) stopSession(e?.status===429 ?
          tr("Распознавание занято или достигнут лимит. Напиши текст или попробуй позже.","Dictation is busy or its limit was reached. Type or retry later.") :
          tr("Не удалось распознать. Можно написать текст или попробовать ещё раз.","Could not transcribe. Type instead or try again."));
      } finally {clearTimeout(s.networkTimer);}
    }
    function endRecording(s,submit) {
      if (!s.rec || s.rec.state!=="recording")return;
      clearTimeout(s.timer);clearInterval(s.tick);showDock(tr("Завершаю запись…","Finishing recording…")); s.submit=submit; s.phase="stopping";
      s.ui.action.disabled=true;
      s.rec.stop();
      s.stream.getTracks().forEach(t=>t.stop());
    }
    async function begin(field,ui) {
      if(active)stopSession();
      if (!field.getClientRects().length || field.matches(":disabled,[readonly]")) return;
      if (document.querySelector("#music-record[data-capturing]")) {
        ui.reset(tr("Сначала закончи запись музыкального исходника.","Finish recording the music source first."));return;
      }
      const owner=identity();
      if(!owner){ui.reset(tr("Для диктовки войди в аккаунт. Текст можно ввести вручную.","Sign in to dictate, or type instead."));return;}
      const s={field,ui,key:scope(field),identity:owner,phase:"asking",parts:[],bytes:0};
      active=s; ui.cancel.hidden=false; ui.action.disabled=true;
      studioPending(field,true);
      showDock(tr("Ожидаю разрешения на микрофон. Нажми «Разрешить» в запросе браузера.","Waiting for microphone permission. Choose Allow in your browser."));
      ui.status.textContent=headline.textContent;
      s.permissionTimer=setTimeout(()=>{if(active===s){stopSession(tr("Браузер не ответил. Нажми значок настроек сайта у адреса, разреши микрофон и попробуй снова.","No response. Allow microphone access in browser site settings, then try again."));s.ui.status.focus();}},30000);
      try {
        const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
        clearTimeout(s.permissionTimer);if(!valid(s)){stream.getTracks().forEach(t=>t.stop());if(active===s)stopSession();return;}
        s.stream=stream;
        const mime=types.find(t=>MediaRecorder.isTypeSupported(t));
        const rec=new MediaRecorder(stream,{mimeType:mime,audioBitsPerSecond:64000});
        s.rec=rec;
        rec.ondataavailable=({data})=>{
          if(active!==s || !data.size)return;
          s.bytes+=data.size;
          if(s.bytes>sizeLimit){stopSession(tr("Запись больше 2 МБ. Используй более короткую фразу.","Recording exceeds 2 MiB. Try a shorter phrase."));return;}
          s.parts.push(data);
        };
        rec.onerror=()=>{if(active===s)stopSession(tr("Запись прервалась. Можно написать текст.","Recording stopped unexpectedly. You can type instead."));};
        rec.onstop=()=>{
          stream.getTracks().forEach(t=>t.stop());clearTimeout(s.timer);
          if(active!==s)return;
          if(!valid(s)||!s.bytes){stopSession(tr("Запись пуста или поле уже закрыто.","The recording is empty or the field is no longer open."));return;}
          s.blob=new Blob(s.parts,{type:rec.mimeType});s.parts=[];s.phase="recorded";s.ui.action.disabled=false;
          if(s.submit){void send(s);return;}
          s.ui.action.textContent=tr("Распознать запись","Transcribe recording");
          showDock(tr("Достигнут лимит записи","Recording limit reached"),s.ui.action.textContent);primary.focus({preventScroll:true});
          s.ui.status.textContent=tr("Запись остановлена. Отправить её на распознавание?","Recording stopped. Send it for transcription?");
        };
        rec.start(500);s.phase="recording";s.ui.action.disabled=false;
        s.ui.action.textContent=tr("Остановить и распознать","Stop and transcribe");
        showDock(tr("Идёт запись","Recording"),s.ui.action.textContent);clock.hidden=false;
        const start=performance.now(),tick=()=>{const sec=Math.min(44,Math.floor((performance.now()-start)/1000));clock.textContent="0:"+String(sec).padStart(2,"0")+" / 0:44";};
        tick();s.tick=setInterval(tick,1000);primary.focus({preventScroll:true});
        s.ui.status.textContent=tr("Идёт запись. Только «Распознать» отправит звук в ReelseeX.","Recording. Audio goes to ReelseeX only if you choose to transcribe.");
        // Leave headroom for Safari encoder padding before the 45s decoding limit.
        s.timer=setTimeout(()=>{if(active===s)endRecording(s,false);},44000);
      } catch(e) {
        if(active!==s)return;
        const mac=/Mac/.test(navigator.platform||"");
        const message=e?.name==="NotAllowedError" ? (mac ?
          tr("Доступ к микрофону запрещён. Разреши микрофон для сайта в браузере и для браузера в Системных настройках Mac → Конфиденциальность и безопасность → Микрофон.","Microphone denied. Allow it in your browser’s site settings and in Mac System Settings → Privacy & Security → Microphone.") :
          tr("Доступ к микрофону запрещён. Разреши его для сайта в настройках браузера, затем нажми «Надиктовать».","Microphone denied. Allow it in browser site settings, then choose Dictate.")) :
          e?.name==="NotFoundError" ? tr("Микрофон не найден. Подключи его и повтори или введи текст.","No microphone found. Connect one and retry, or type instead.") :
          tr("Не удалось открыть микрофон. Проверь выбранный вход и разрешение браузера или введи текст.","Cannot open the microphone. Check your selected input and browser permission, or type instead.");
        stopSession(message);s.ui.status.focus();
      }
    }
    function attach(field){
      if(seen.has(field) || !field.matches("textarea,input[type=text]"))return;
      seen.add(field);
      const group=elem("div"),status=elem("small"),action=elem("button"),cancel=elem("button"),redo=elem("button"),preview=elem("textarea");
      group.className="dictation-tools"; status.tabIndex=-1;status.setAttribute("role","status");status.setAttribute("aria-live","polite");
      const canRecord=window.isSecureContext && navigator.mediaDevices?.getUserMedia && window.MediaRecorder?.isTypeSupported && types.some(t=>MediaRecorder.isTypeSupported(t));
      const hint=canRecord ? tr("Напиши текст или надиктуй до 45 секунд.","Type or dictate for up to 45 seconds.") :
        tr("Напиши текст. В этом браузере диктовка недоступна.","Type your prompt. Dictation is unavailable in this browser.");
      const record=tr("Надиктовать","Dictate");
      group.append(status); (field.parentElement?.matches("label") ? field.parentElement : field).after(group);
      if(!canRecord){status.textContent=hint;return;}
      action.type=redo.type=cancel.type="button";action.className=redo.className=cancel.className="act outline";
      cancel.textContent=tr("Отмена","Cancel");
      preview.setAttribute("aria-label",tr("Распознанный текст для проверки","Transcript for review"));preview.rows=2;
      redo.textContent=tr("Записать заново","Record again");group.append(preview,action,redo,cancel);
      const ui={action,cancel,redo,status,preview,reset(msg) {
        if(field.id==="mini-studio-prompt")cancel.textContent=tr("Отмена","Cancel");
        action.textContent=record;action.disabled=false;redo.hidden=cancel.hidden=preview.hidden=true;preview.value="";status.textContent=msg || hint;
      }};
      ui.reset();controls.set(field,ui);preview.onfocus=()=>{if(active?.field===field)active.reviewFocus=true;};
      preview.onblur=()=>{if(active?.field===field&&field.isConnected)active.reviewFocus=false;};cancel.onclick=()=>{stopSession();action.focus();};
      redo.onclick=()=>{if(active?.field===field)void begin(field,ui);};
      action.onclick=()=>{
        if(field.matches(":disabled,[readonly]"))return;
        if(!active || active.field!==field){void begin(field,ui);return;}
        const s=active;
        if(!valid(s)){stopSession();return;}
        if(s.phase==="recording"){endRecording(s,true);return;}
        if(s.phase==="recorded"){void send(s);return;}
        if(s.phase!=="review")return;
        const addition=preview.value.trim();
        if(!addition)return;
        const next=field.value ? field.value.trimEnd()+" "+addition : addition;
        if(field.maxLength>=0 && next.length>field.maxLength){
          status.textContent=tr("Сократи текст перед вставкой. Лимит поля: ","Shorten the transcript. Field limit: ")+field.maxLength;return;
        }
        stopSession(); field.value=next;field.dispatchEvent(new Event("input",{bubbles:true}));field.focus();
      };
    }
    function scan(node){if(node.nodeType!==1)return;if(node.matches(selector))attach(node);node.querySelectorAll(selector).forEach(attach);}
    scan(document.body);
    new MutationObserver(records=>{
      for(const row of records)for(const node of row.addedNodes)scan(node);
      if(active&&!valid(active))stopSession(undefined,true);restore();
    }).observe(document.body,{childList:true,subtree:true});
    document.addEventListener("visibilitychange",()=>{if(document.hidden)stopSession(undefined,true);else restore();});
    window.addEventListener("pagehide",()=>{draft=null;stopSession();});
    window.addEventListener("hashchange",()=>{stopSession(undefined,true);setTimeout(restore,0);});
    // These controls edit the same prompt. The studio handles a mode request
    // before changing its key. Never carry voice to another field or account.
    function sameStudio(target) {
      const s=active;
      return s?.field.id==="mini-studio-prompt" &&
        s.field.closest(".mini-studio-form")?.contains(target) && valid(s);
    }
    document.addEventListener("change",e=>{
      if(!active||!e.target.matches("select,input[type=radio]"))return;
      if(e.target.matches("#mini-studio-duration,#mini-studio-resolution,#mini-studio-ratio,#mini-studio-mode")&&sameStudio(e.target))return;
      stopSession(undefined,true);
    },true);
    document.addEventListener("click",e=>{
      // A click on the disabled button or its children must never dismiss review
      // in the capture phase and thereby unlock the same click.
      if(active?.field.id==="mini-studio-prompt"&&e.target.closest(".ms-calculate"))return;
      if(e.target.closest(".ms-modes button,.ms-mode-choice button,.ms-file button")&&sameStudio(e.target))return;
      if(active && e.target.closest("button,a") && !dock.contains(e.target)&&!active.ui.action.parentElement.contains(e.target))stopSession(undefined,true);
    },true);
    document.addEventListener("submit",()=>{if(active)stopSession();},true);
  };
})();
