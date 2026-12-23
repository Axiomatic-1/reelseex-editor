/* Voice is a way to edit a prompt, not to submit a job or supply a source track.
 * One interaction at a time; the browser never records or transmits on page load. */
(() => {
  "use strict";
  const selector = "[data-dictate],#prompt,#mini-studio-prompt,#anime-prompt,#description,#music-prompt,#music-style,#music-lyrics,#music-text";
  const sizeLimit = 2 * 1024 * 1024;
  const types = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
  const tr = (ru, en) => window.ReelseexLocale?.lang === "en" ? en : ru;
  const elem = (name, value) => {const e=document.createElement(name); if(value) e.textContent=value; return e;};

  window.mountReelseexDictation = ({identity, recognize}) => {
    let active;
    const seen = new WeakSet();
    function stopSession(message) {
      const s=active;
      if (!s) return;
      active=null; clearTimeout(s.timer); clearTimeout(s.networkTimer);
      if (s.rec?.state === "recording") {try{s.rec.stop();}catch{}}
      s.stream?.getTracks().forEach(t=>t.stop());
      s.abort?.abort(); s.blob=null; s.parts=[]; s.ui.reset(message);
    }
    function valid(s) {
      return active===s && s.identity===identity() && !document.hidden &&
        s.field.isConnected && !s.field.matches(":disabled,[readonly]") && s.field.getClientRects().length>0;
    }
    async function send(s) {
      if (!valid(s) || !s.blob) return stopSession();
      const blob=s.blob; s.blob=null; s.phase="sending";
      s.ui.status.textContent=tr("Распознаю запись…","Transcribing…");
      s.ui.action.disabled=true;
      s.abort=new AbortController();
      s.networkTimer=setTimeout(()=>s.abort.abort(),110000);
      try {
        const {text} = await recognize(blob,s.abort.signal);
        if (!valid(s)) {if(active===s)stopSession();return;}
        if (typeof text!=="string" || !text.trim()) throw Error();
        s.phase="review"; s.ui.preview.value=text;
        s.ui.preview.hidden=false; s.ui.action.disabled=false;
        s.ui.action.textContent=tr("Добавить в поле","Insert into field");
        s.ui.status.textContent=tr("Проверь текст. Заказ ещё не создан.","Review the text. No order has been created.");
      } catch(e) {
        if (active===s) stopSession(e?.status===429 ?
          tr("Распознавание занято или достигнут лимит. Напиши текст или попробуй позже.","Dictation is busy or its limit was reached. Type or retry later.") :
          tr("Не удалось распознать. Можно написать текст или попробовать ещё раз.","Could not transcribe. Type instead or try again."));
      } finally {clearTimeout(s.networkTimer);}
    }
    function endRecording(s,submit) {
      if (!s.rec || s.rec.state!=="recording")return;
      clearTimeout(s.timer); s.submit=submit; s.phase="stopping";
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
      const s={field,ui,identity:owner,phase:"asking",parts:[],bytes:0};
      active=s; ui.cancel.hidden=false; ui.action.disabled=true;
      ui.status.textContent=tr("Разреши микрофон, чтобы начать запись.","Allow microphone access to start recording.");
      try {
        const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
        if(!valid(s)){stream.getTracks().forEach(t=>t.stop());if(active===s)stopSession();return;}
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
          s.blob=new Blob(s.parts,{type:rec.mimeType});s.parts=[];s.phase="recorded";ui.action.disabled=false;
          if(s.submit){void send(s);return;}
          ui.action.textContent=tr("Распознать запись","Transcribe recording");
          ui.status.textContent=tr("Запись остановлена. Отправить её на распознавание?","Recording stopped. Send it for transcription?");
        };
        rec.start(500);s.phase="recording";ui.action.disabled=false;
        ui.action.textContent=tr("Остановить и распознать","Stop and transcribe");
        ui.status.textContent=tr("Идёт запись. Только «Распознать» отправит звук в ReelseeX.","Recording. Audio goes to ReelseeX only if you choose to transcribe.");
        // Leave headroom for Safari encoder padding before the 45s decoding limit.
        s.timer=setTimeout(()=>{if(active===s)endRecording(s,false);},44000);
      } catch {
        if(active===s)stopSession(tr("Микрофон недоступен. Разреши его в приложении или напиши текст.","Microphone unavailable. Allow access in the app or type instead."));
      }
    }
    function attach(field){
      if(seen.has(field) || !field.matches("textarea,input[type=text]"))return;
      seen.add(field);
      const group=elem("div"),status=elem("small"),action=elem("button"),cancel=elem("button"),preview=elem("textarea");
      group.className="dictation-tools"; status.setAttribute("role","status");status.setAttribute("aria-live","polite");
      const canRecord=window.isSecureContext && navigator.mediaDevices?.getUserMedia && window.MediaRecorder?.isTypeSupported && types.some(t=>MediaRecorder.isTypeSupported(t));
      const hint=canRecord ? tr("Напиши текст или надиктуй до 45 секунд.","Type or dictate for up to 45 seconds.") :
        tr("Напиши текст. В этом браузере диктовка недоступна.","Type your prompt. Dictation is unavailable in this browser.");
      const record=tr("Надиктовать","Dictate");
      group.append(status); (field.parentElement?.matches("label") ? field.parentElement : field).after(group);
      if(!canRecord){status.textContent=hint;return;}
      action.type=cancel.type="button";action.className=cancel.className="act outline";
      cancel.textContent=tr("Отмена","Cancel");
      preview.setAttribute("aria-label",tr("Распознанный текст для проверки","Transcript for review"));preview.rows=2;
      group.append(action,cancel,preview);
      const ui={action,cancel,status,preview,reset(msg) {
        action.textContent=record;action.disabled=false;cancel.hidden=preview.hidden=true;preview.value="";status.textContent=msg || hint;
      }};
      ui.reset();cancel.onclick=()=>stopSession();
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
      if(active&&!valid(active))stopSession();
    }).observe(document.body,{childList:true,subtree:true});
    document.addEventListener("visibilitychange",()=>{if(document.hidden)stopSession();});
    window.addEventListener("pagehide",()=>stopSession());
    window.addEventListener("hashchange",()=>stopSession());
    document.addEventListener("change",e=>{if(active&&e.target.matches("select,input[type=radio]"))stopSession();},true);
    document.addEventListener("click",e=>{if(active && e.target.closest("button,a") && !active.ui.action.parentElement.contains(e.target))stopSession();},true);
    document.addEventListener("submit",()=>{if(active)stopSession();},true);
  };
})();
