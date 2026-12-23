"use strict";

// This is a shortcut to existing Suno modes. Only the real model ID goes to checkout.
window.musicSongTool = data => data.available && data.audio_tools?.find(tool =>
  tool.id==="suno-v6.1" && tool.credits>0 && tool.modes.some(mode=>mode.id==="cover"));

window.mountMusicPanel = function (root, {api, signedIn, onSignIn, onPaid, trackURL, fetchTrack, balance, onBalance}) {
  root.innerHTML = `
      <h2 id="music-title">Музыка и речь</h2>
      <form id="music-form" hidden>
        <fieldset id="music-fields">
          <div>
            <label for="music-model">Инструмент</label>
            <select id="music-model" aria-describedby="music-current-tool"></select>
            <p id="music-current-tool" class="quiet"></p>
          </div>
          <div id="music-audio-row">
            <label id="music-source-label" for="music-audio">Исходный файл</label>
            <div class="music-actions">
              <button id="music-record" type="button" class="button outline" hidden>Записать</button>
              <button id="music-pick" type="button" class="button outline">Выбрать файл</button>
              <input id="music-audio" type="file" hidden>
            </div>
            <div id="music-preview" hidden>
              <div class="music-actions">
                <span id="music-filename"></span>
                <button id="music-clear" type="button" class="button outline">Убрать</button>
              </div>
              <audio id="music-play" controls preload="metadata" aria-label="Исходная запись"></audio>
            </div>
            <p class="quiet" id="music-audio-hint"></p>
            <p id="music-input-status" role="status"></p>
          </div>
          <div id="music-mode-row">
            <label for="music-mode">Режим</label><select id="music-mode"></select>
          </div>
          <div id="music-continue-row"><label for="music-continue">С какой секунды продолжить</label>
            <input id="music-continue" type="number" step="0.1" min="1" max="479.9"></div>
          <div id="music-prompt-row"><label for="music-prompt">Идея трека</label>
            <textarea id="music-prompt" maxlength="3000" rows="3"></textarea></div>
          <div id="music-style-row"><label for="music-style">Стиль</label>
            <div id="music-presets" class="music-actions" role="group" aria-label="Стиль"></div>
            <input id="music-style" type="text" maxlength="1000" placeholder="Инди-поп, тёплый вокал, гитара"></div>
          <details id="music-extras">
            <summary>Текст, название и длина</summary>
            <div id="music-lyrics-row"><label for="music-lyrics">Текст песни</label>
              <textarea id="music-lyrics" maxlength="5000" rows="4"></textarea></div>
            <div id="music-name-row"><label for="music-name">Название</label>
              <input id="music-name" type="text" maxlength="80"></div>
            <div id="music-duration-row"><label for="music-duration">Длина в секундах, 10–360</label>
              <input id="music-duration" type="number" step="1" min="10" max="360"></div>
          </details>
          <div id="music-text-row"><label for="music-text">Текст для озвучки</label>
            <textarea id="music-text" rows="5"></textarea></div>
          <div id="music-option-row"><label id="music-option-label" for="music-option">Голос</label>
            <select id="music-option"></select></div>
          <p id="music-consent" class="quiet" hidden>Используй запись, на которую у тебя есть права. Для расчёта отправим её в Revana.</p>
          <button id="music-quote" class="button primary" type="submit">Рассчитать стоимость</button>
        </fieldset>
        <div id="music-confirm" hidden></div>
      </form>
      <p id="music-feedback" class="quiet" role="status" aria-live="polite"></p>
      <details id="music-catalog-details" open>
        <summary>Инструменты и цены</summary>
        <div class="music-tools" id="music-tools" role="status">Загружаю инструменты…</div>
      </details>
      <div class="section-head music-history-head">
        <h3>История звука</h3>
        <button id="music-history-refresh" type="button" class="outline">Обновить</button>
      </div>
      <div id="music-history"></div>
  `;
  const $ = id => root.querySelector("#"+id);
  const node = (tag,text,cls) => {
    const element=document.createElement(tag);
    if(text!==undefined)element.textContent=text;
    if(cls)element.className=cls;
    return element;
  };
  const button = (text,action,cls="button outline") => {
    const element=node("button",text,cls);
    element.type="button";
    element.addEventListener("click",action);
    return element;
  };
  const setOptions = (id, values) => $(id).replaceChildren(...values.map(([value,label])=>new Option(label,value)));
  const money = n => new Intl.NumberFormat("ru").format(n)+" кр.";
  let historyEpoch=0;

  const music = {tools:[], uploadMb:15, draft:null, busy:false, timer:null, revision:0};
  const musicStates = {queued:"В очереди",running:"Обрабатывается",done:"Готово",error:"Ошибка"};
  const musicMessage = text => {$("music-feedback").textContent=text;};
  const isSong = mode => ["cover","extend"].includes(mode);
  const shortcut = () => $("music-model").value==="audio-song";
  const currentTool = () => shortcut() ? music.song : music.tools.find(t=>t.id===$("music-model").value);
  const sourceStatus = text => {$("music-input-status").textContent=text;};
  const player=$("music-play"), record=$("music-record"), picker=$("music-audio");
  const recordType = window.MediaRecorder && navigator.mediaDevices?.getUserMedia &&
    ["audio/webm;codecs=opus","audio/mp4","audio/ogg;codecs=opus"].find(type=>MediaRecorder.isTypeSupported?.(type));
  let capture=null, sourceFile=null;

  function invalidate() {
    music.revision+=1;
    music.draft=null;
    $("music-quote").hidden=false;
    $("music-confirm").hidden=true;
    $("music-confirm").replaceChildren();
    musicMessage("");
  }

  function setSource(file) {
    invalidate();
    player.pause();
    if(player.src)URL.revokeObjectURL(player.src);
    player.removeAttribute("src");
    player.load();
    picker.value="";
    sourceFile=null;
    $("music-preview").hidden=true;
    $("music-filename").textContent="";
    sourceStatus("");
    if(!file)return;
    if(!file.size)return sourceStatus("Файл пустой. Выбери другую запись.");
    if(file.size>music.uploadMb*1024*1024)return sourceStatus("Выбери файл до "+music.uploadMb+" МБ.");
    const dubbing=$("music-mode").value==="dubbing";
    if(!dubbing && !/\.(mp3|wav|m4a|flac|ogg|oga|opus|aac|mp4|webm)$/i.test(file.name) && !file.type.startsWith("audio/"))
      return sourceStatus("Нужен аудиофайл. Попробуй MP3, WAV, M4A или OGG.");
    sourceFile=file;
    $("music-filename").textContent=file.name;
    $("music-preview").hidden=false;
    player.hidden=dubbing;
    if(!dubbing)player.src=URL.createObjectURL(file);
  }

  function closeCapture() {
    const active=capture;
    capture=null;
    if(!active)return;
    clearInterval(active.timer);
    if(active.recorder?.state==="recording")active.recorder.stop();
    active.stream?.getTracks().forEach(track=>track.stop());
    record.textContent="Записать";
    record.setAttribute("aria-pressed","false");
    $("music-pick").disabled=false;
    $("music-quote").disabled=false;
    document.removeEventListener("visibilitychange",stopWhenHidden);
    window.removeEventListener("pagehide",closeCapture);
  }

  function stopWhenHidden() {
    if(!document.hidden)return;
    if(capture?.recorder?.state==="recording")capture.recorder.stop();
    else closeCapture();
  }

  async function recordSong() {
    if(capture){
      if(capture.recorder?.state==="recording")capture.recorder.stop();
      else closeCapture();
      return;
    }
    if(!signedIn()){onSignIn?.(true);return;}
    invalidate();
    sourceStatus("");
    player.pause();
    const active=capture={};
    record.textContent="Отменить";
    $("music-pick").disabled=true;
    $("music-quote").disabled=true;
    document.addEventListener("visibilitychange",stopWhenHidden);
    window.addEventListener("pagehide",closeCapture);
    const failed=()=>{
      if(active!==capture)return;
      closeCapture();
      sourceStatus("Микрофон недоступен. Разреши запись в браузере или выбери файл.");
    };
    try {
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});
      if(active!==capture || !root.isConnected){
        stream.getTracks().forEach(track=>track.stop());
        if(active===capture)closeCapture();
        return;
      }
      active.stream=stream;
      const recorder=active.recorder=new MediaRecorder(stream,{mimeType:recordType});
      const chunks=[];
      recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
      recorder.onerror=failed;
      recorder.onstop=()=>{
        if(active!==capture)return;
        closeCapture();
        const ext=recordType.includes("mp4")?"m4a":recordType.includes("ogg")?"ogg":"webm";
        setSource(new File(chunks,"Моя запись."+ext,{type:recordType}));
      };
      recorder.start(1000);
      const start=performance.now();
      const tick=()=>{
        const seconds=Math.floor((performance.now()-start)/1000);
        record.textContent="Стоп · "+Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0");
        if(seconds>=music.maxSeconds-1 && recorder.state==="recording")recorder.stop();
      };
      record.setAttribute("aria-pressed","true");
      tick();
      active.timer=setInterval(tick,250);
    } catch {failed();}
  }

  record.onclick=recordSong;
  $("music-pick").onclick=()=>signedIn()?picker.click():onSignIn?.(isSong($("music-mode").value));
  picker.onchange=()=>{if(picker.files.length)setSource(picker.files[0]);};
  $("music-clear").onclick=()=>setSource(null);
  player.onerror=()=>{if(player.hasAttribute("src"))sourceStatus("Браузер не может проиграть запись. Формат проверим при расчёте.");};

  function updatePresets() {
    const input=$("music-style"), value=input.value;
    const preset=Array.from($("music-presets").children).some(chip=>chip.dataset.style && chip.dataset.style===value);
    input.hidden=preset;
    for(const chip of $("music-presets").children){
      chip.setAttribute("aria-pressed",String(chip.dataset.style ? chip.dataset.style===value :
        Boolean(value) && !preset));
    }
  }

  function showPresets(tool) {
    const chips=$("music-presets");
    chips.replaceChildren();
    if(!tool?.audio_styles?.length){updatePresets();return;}
    for(const {label,style} of [...tool.audio_styles,{label:"Свой стиль",style:""}]){
      const chip=button(label,()=>{
        const input=$("music-style");
        input.value=style;
        input.dispatchEvent(new Event("input",{bubbles:true}));
        if(!style)input.focus();
      });
      chip.dataset.style=style;
      chips.append(chip);
    }
    updatePresets();
  }

  function changeMusicMode() {
    const mode=$("music-mode").value, tool=currentTool();
    const voice=["speech","dubbing"].includes(mode), song=isSong(mode), dubbing=mode==="dubbing";
    const upload=song||mode==="split"||dubbing;
    const show={
      prompt:["song","instrumental"].includes(mode), style:!voice&&mode!=="split",
      lyrics:mode==="lyrics"||song, duration:mode==="lyrics"||mode==="cover", name:mode==="lyrics"||song,
      continue:mode==="extend", audio:upload, text:mode==="speech", option:voice
    };
    for(const [field,visible] of Object.entries(show)) {
      $("music-"+field+"-row").hidden=!visible;
      $("music-"+field).disabled=!visible;
    }
    if(!song && isSong(music.lastMode) && $("music-style").hidden)$("music-style").value="";
    if(!song || !isSong(music.lastMode)){
      closeCapture();
      setSource(null);
      $("music-extras").open=mode==="lyrics";
    }
    music.lastMode=mode;
    $("music-extras").hidden=!show.lyrics;
    $("music-extras").querySelector("summary").textContent=mode==="extend"?"Текст и название":"Текст, название и длина";
    $("music-option-label").textContent=dubbing?"Язык перевода":"Голос";
    setOptions("music-option",Object.entries(tool?.options||{}));
    $("music-text").maxLength=tool?.max_chars||5000;
    $("music-text").required=mode==="speech";
    $("music-source-label").textContent=dubbing?"Видео с речью":song?"Твоя мелодия или голос":"Исходное аудио";
    picker.accept=dubbing?"video/mp4,video/quicktime,.mov,.mp4":"audio/*,.mp3,.wav,.m4a,.flac,.ogg,.oga,.opus,.aac,.mp4,.webm";
    record.hidden=!song||!recordType;
    $("music-audio-hint").textContent=dubbing
      ? `MP4 или MOV, ${tool.min_seconds}–${tool.max_seconds} с и до ${music.uploadMb} МБ. Речь на английском или китайском.`
      : `${tool?.min_seconds||2}–${music.maxSeconds} с · до ${music.uploadMb} МБ · MP3, WAV, M4A, OGG, Opus, FLAC, AAC, WebM`;
    $("music-consent").hidden=!upload;
    $("music-current-tool").textContent=song ?
      (mode==="cover"?"Напой мотив или загрузи запись. Получишь два варианта песни в выбранном стиле.":"Выбери секунду в записи. Suno предложит два продолжения и подберёт их длину.")+
      " Тембр голоса может измениться." : tool.description;
    $("music-title").textContent=song?"Песня из аудио":"Музыка и речь";
    $("music-lyrics").required=mode==="lyrics";
    $("music-style").required=song||["song","instrumental"].includes(mode);
    showPresets(song?tool:null);
    $("music-continue").required=mode==="extend";
    $("music-quote").textContent=song && tool.credits?"Проверить цену · "+money(tool.credits):"Рассчитать стоимость";
    invalidate();
  }

  function changeMusicModel() {
    const tool=currentTool();
    if(!tool)return;
    const modes=shortcut()?tool.modes.filter(mode=>isSong(mode.id)):tool.modes;
    setOptions("music-mode",modes.map(mode=>[mode.id,shortcut()?
      (mode.id==="cover"?"Кавер · новая аранжировка":"Продолжить запись"):mode.label]));
    $("music-mode-row").hidden=modes.length<2;
    $("music-prompt").placeholder=tool.example;
    changeMusicMode();
  }

  function startSong() {
    if(!music.song){musicMessage("Песня из аудио сейчас недоступна.");return;}
    if(!shortcut()){$("music-model").value="audio-song";changeMusicModel();}
  }

  function showMusicCatalog(data) {
    music.tools=[...data.tools,...(data.audio_tools||[])];
    music.song=window.musicSongTool(data);
    music.uploadMb=data.upload_mb;
    music.maxSeconds=data.max_seconds;
    const area=$("music-tools");
    area.replaceChildren();
    for(const tool of music.tools) {
      const card=node("div",undefined,"music-tool");
      card.append(node("h3",tool.name),node("p",tool.description,"quiet"),node("p",tool.example,"quiet"));
      if(tool.credits!==null)card.append(node("p",money(tool.credits),"music-price"));
      if(tool.price_unit)card.append(node("p",
        tool.price_unit==="characters"?"Цена по числу символов · некоторые эмодзи считаются за два":"Цена по длительности видео","music-price"));
      area.append(card);
    }
    $("music-form").hidden=!data.available;
    $("music-catalog-details").open=!data.available;
    const choices=music.tools.map(tool=>[tool.id,tool.name]);
    if(music.song)choices.splice(1,0,["audio-song","Песня из аудио · "+music.song.name]);
    setOptions("music-model",choices);
    changeMusicModel();
    if(!data.available)musicMessage("Запуск пока недоступен.");
  }

  // The Mini App uses an Authorization header. Fetch tracks on demand and
  // never place initData, the source or a provider URL in an audio link.
  const trackBlobs=new Set();
  function clearTracks() {
    for(const url of trackBlobs)URL.revokeObjectURL(url);
    trackBlobs.clear();
    $("music-history").replaceChildren();
  }

  function trackControls(item,track) {
    const path="music/"+encodeURIComponent(item.id)+"/tracks/"+encodeURIComponent(track.index);
    const group=node("div",undefined,"music-track");
    function mount(url) {
      const audio=node("audio");
      audio.controls=true;
      audio.preload="none";
      audio.src=url;
      audio.setAttribute("aria-label",track.label);
      const link=node("a","Скачать MP3","button outline");
      link.href=url;
      link.download="reelseex-"+track.index+".mp3";
      const head=node("div",undefined,"music-actions");
      head.append(node("strong",track.label),link);
      group.replaceChildren(head,audio);
    }
    if(trackURL)mount(trackURL(path));
    else {
      const load=button(track.label+" · Слушать и скачать",async()=>{
        load.disabled=true;
        load.textContent="Загружаю…";
        try {
          const blob=await fetchTrack(path);
          if(!group.isConnected)return;
          const url=URL.createObjectURL(blob);
          trackBlobs.add(url);
          mount(url);
        } catch {load.textContent=track.label+" · Попробовать ещё раз";load.disabled=false;}
      });
      group.append(load);
    }
    return group;
  }

  function drawMusicHistory(items) {
    const area=$("music-history");
    clearTracks();
    if(!items.length)area.append(node("p","Звуковых заказов пока нет.","quiet"));
    for(const item of items) {
      const row=node("div",undefined,"music-history-item");
      const tool=music.tools.find(tool=>tool.id===item.model);
      const label=tool?.modes.find(m=>m.id===item.mode)?.label;
      row.append(node("p",[tool?.name||item.model,label,musicStates[item.status],money(item.credits)].filter(Boolean).join(" · ")));
      if(item.error)row.append(node("p",item.error,"quiet"));
      if(item.track_expired)row.append(node("p","Срок хранения дорожек истёк.","quiet"));
      if(item.tracks.length) {
        const tracks=node("div",undefined,"music-tracks");
        for(const track of item.tracks)tracks.append(trackControls(item,track));
        const send=button("Получить в Telegram",async()=>{
          send.disabled=true;
          try {await api("music/"+encodeURIComponent(item.id)+"/deliver",{method:"POST"});send.textContent="Отправлено в чат";}
          catch(e){send.textContent=e.message||"Повторить отправку";}
          finally {send.disabled=false;}
        });
        row.append(tracks,send);
      }
      area.append(row);
    }
  }

  async function refreshMusicHistory() {
    clearTimeout(music.timer);
    const area=$("music-history");
    if(!signedIn()) {
      clearTracks();
      area.replaceChildren(button("Войти для просмотра истории",()=>onSignIn?.(isSong($("music-mode").value))));
      return;
    }
    if (!root.isConnected) return;
    const epoch=++historyEpoch;
    try {
      const {items}=await api("music/history");
      if (epoch!==historyEpoch || !signedIn() || !root.isConnected) return;
      const snapshot=JSON.stringify(items);
      if(music.snapshot!==snapshot){
        drawMusicHistory(items);
        music.snapshot=snapshot;
      }
      if(items.some(item=>item.status==="queued"||item.status==="running")){
        music.timer=setTimeout(refreshMusicHistory,12000);
      }
    } catch(e){
      if(epoch===historyEpoch){
        music.snapshot=null;
        clearTracks();
        area.append(node("p",e.message,"quiet"));
      }
    }
  }

  function cleanup() {
    historyEpoch+=1;
    clearTimeout(music.timer);
    music.snapshot=null;
    closeCapture();
    setSource(null);
    clearTracks();
  }

  function clearMusicAccount() {
    cleanup();
    $("music-form").reset();
    changeMusicModel();
    musicMessage(music.tools.some(tool=>tool.credits!==null)?"":"Запуск пока недоступен.");
    void refreshMusicHistory();
  }

  function busy(value) {
    music.busy=value;
    $("music-fields").disabled=value;
    $("music-confirm").querySelectorAll("button").forEach(control=>{control.disabled=value;});
  }

  async function confirmMusic() {
    if(!music.draft||music.busy)return;
    const draft=music.draft;
    busy(true);
    musicMessage("Отправляю заказ…");
    try {
      const result=await api("music/"+draft.id+"/confirm",{method:"POST"});
      if(draft!==music.draft)return;
      setSource(null);
      musicMessage(result.status==="error" ? result.error : "Заказ принят. Ход работы и все дорожки появятся в истории звука.");
      await refreshMusicHistory();
      await onPaid?.();
    } catch(e) {
      if(draft!==music.draft)return;
      if(e.status && e.status<500){
        if(e.status===409||e.status===404)invalidate();
        musicMessage(e.message);
      }
      else {
        // A lost reply may follow a committed charge. Reconcile the original ID first.
        const saved=await api("music/"+encodeURIComponent(draft.id)).catch(()=>null);
        if(draft!==music.draft)return;
        if(saved?.id===draft.id && ["queued","running","done","error"].includes(saved.status)){
          setSource(null);
          musicMessage(saved.status==="error" ? saved.error : "Заказ принят. Проверили в истории звука.");
          await refreshMusicHistory();
          await onPaid?.();
        } else {
          musicMessage("Связь прервалась. Проверь историю или повтори подтверждение того же заказа.");
          await refreshMusicHistory();
        }
      }
    } finally {busy(false);}
  }

  function showConfirmation(draft,spec) {
    const area=$("music-confirm"), tool=currentTool();
    const mode=tool.modes.find(mode=>mode.id===spec.mode);
    const style=tool.audio_styles?.find(item=>item.style===spec.style)?.label || spec.style;
    const description=[tool.name,mode?.label,style,spec.title && "«"+spec.title+"»",
      spec.duration && spec.duration+" с", spec.continue_at && "с "+spec.continue_at+" с"].filter(Boolean);
    const available=draft.paid_credits??balance?.();
    $("music-quote").hidden=true;
    area.replaceChildren(node("strong",(isSong(spec.mode)?"Два варианта · ":"Стоимость ")+money(draft.credits)),
      node("p",description.join(" · "),"quiet"));
    if(isSong(spec.mode) && sourceFile){
      const params=[sourceFile.name,spec.lyrics&&("Свой текст · "+spec.lyrics.length+" зн.")].filter(Boolean);
      area.append(node("p",params.join(" · "),"quiet"));
    }
    if(Number.isFinite(available) && available<draft.credits){
      area.append(node("p","Для генерации доступно "+money(available)+". Не хватает "+money(draft.credits-available)+"."));
      if(onBalance)area.append(button("Баланс",onBalance,"button primary"));
    } else {
      area.append(button("Подтвердить заказ",confirmMusic,"button primary"));
    }
    area.append(button("Отмена",invalidate));
    area.hidden=false;
    area.scrollIntoView({block:"nearest"});
  }

  async function quoteMusic(event) {
    event.preventDefault();
    if(music.busy||capture||music.draft)return;
    const spec={model:currentTool().id,mode:$("music-mode").value};
    if(!signedIn()){onSignIn?.(isSong(spec.mode));return;}
    for(const field of ["prompt","style","lyrics","name","duration","continue","text"]) {
      const input=$("music-"+field);
      if(input.disabled||!input.value.trim())continue;
      spec[({continue:"continue_at",name:"title"})[field]||field]=input.type==="number"?Number(input.value):input.value.trim();
    }
    if(isSong(spec.mode) && !spec.style){musicMessage("Выбери стиль или опиши свой.");return;}
    if(spec.mode==="speech")spec.voice=$("music-option").value;
    if(spec.mode==="dubbing")spec.language_code=$("music-option").value;
    const audio=picker.disabled?null:sourceFile;
    if(!picker.disabled&&!audio){
      sourceStatus("Сначала выбери файл или добавь запись.");
      $("music-pick").focus();
      return;
    }
    if(spec.mode==="extend" && Number.isFinite(player.duration) && spec.continue_at>=player.duration){
      sourceStatus("Выбери секунду до конца записи.");
      $("music-continue").focus();
      return;
    }
    const revision=music.revision;
    busy(true);
    musicMessage(audio?"Загружаю запись…":"Проверяю параметры и цену…");
    let source=null;
    try {
      if(audio){
        source=(await api("music/source",{method:"POST",body:audio,
          headers:{"Content-Type":"application/octet-stream"}})).source;
        if(revision!==music.revision)return;
        musicMessage("Проверяю запись и стоимость…");
      }
      const draft=await api("music/quote",{method:"POST",json:{spec,source}});
      source=null;
      if(revision!==music.revision)return;
      music.draft=draft;
      musicMessage("");
      showConfirmation(draft,spec);
    } catch(e){if(revision===music.revision)musicMessage(e.message||"Не удалось получить расчёт.");}
    finally{
      busy(false);
      if(source && signedIn())void api("music/source/"+encodeURIComponent(source),{method:"DELETE"}).catch(()=>{});
    }
  }

  $("music-extras").addEventListener("invalid",()=>{$("music-extras").open=true;},true);
  $("music-history-refresh").onclick=refreshMusicHistory;
  $("music-form").onsubmit=quoteMusic;
  $("music-model").onchange=changeMusicModel;
  $("music-mode").onchange=changeMusicMode;
  $("music-form").addEventListener("input",event=>{
    if(event.target.id==="music-model"||event.target.id==="music-mode")return;
    if(event.target.id==="music-style")updatePresets();
    if(event.target.id==="music-continue")sourceStatus("");
    invalidate();
  });
  return {reset:clearMusicAccount, catalog:showMusicCatalog, history:refreshMusicHistory, startSong, cleanup};
};
