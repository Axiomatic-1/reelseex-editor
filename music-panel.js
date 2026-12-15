"use strict";

window.mountMusicPanel = function (root, {api, signedIn, onSignIn, onPaid, trackURL}) {
  root.innerHTML = `
      <h2 id="music-title">Музыка и речь</h2>
      <form id="music-form" hidden>
        <fieldset id="music-fields">
          <label for="music-model">Инструмент</label>
          <select id="music-model" aria-describedby="music-current-tool"></select>
          <p id="music-current-tool" class="quiet"></p>
          <div id="music-mode-row"><label for="music-mode">Режим</label><select id="music-mode"></select></div>
          <div id="music-prompt-row"><label for="music-prompt">Идея трека</label>
            <textarea id="music-prompt" maxlength="3000" rows="3"></textarea></div>
          <div id="music-style-row"><label for="music-style">Стиль</label>
            <input id="music-style" type="text" maxlength="1000" placeholder="Инди-поп, тёплый вокал, гитара"></div>
          <div id="music-lyrics-row"><label for="music-lyrics">Текст песни</label>
            <textarea id="music-lyrics" maxlength="5000" rows="4"></textarea></div>
          <div id="music-duration-row"><label for="music-duration">Длина в секундах, 10–360</label>
            <input id="music-duration" type="number" step="1" min="10" max="360"></div>
          <div id="music-continue-row"><label for="music-continue">С какой секунды продолжить</label>
            <input id="music-continue" type="number" step="0.1" min="1" max="479.9"></div>
          <div id="music-text-row"><label for="music-text">Текст для озвучки</label>
            <textarea id="music-text" rows="5"></textarea></div>
          <div id="music-option-row"><label id="music-option-label" for="music-option">Голос</label>
            <select id="music-option"></select></div>
          <div id="music-audio-row"><label id="music-source-label" for="music-audio">Исходный файл</label>
            <input id="music-audio" type="file" accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg,.opus">
            <p class="quiet" id="music-audio-hint"></p></div>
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

  function clearMusicAccount() {
    historyEpoch+=1;
    $("music-form").reset();
    changeMusicModel();
    musicMessage(music.tools.some(tool=>tool.credits!==null)?"":"Запуск пока недоступен.");
    void refreshMusicHistory();
  }

  function changeMusicMode() {
    const mode=$("music-mode").value;
    const tool=music.tools.find(item=>item.id===$("music-model").value);
    const voice=["speech","dubbing"].includes(mode);
    const dubbing=mode==="dubbing";
    const upload=["cover","extend","split","dubbing"].includes(mode);
    const show={
      prompt:["song","instrumental"].includes(mode), style:!voice&&mode!=="split",
      lyrics:["lyrics","cover","extend"].includes(mode), duration:mode==="lyrics",
      continue:mode==="extend", audio:upload, text:mode==="speech", option:voice
    };
    for(const [field,visible] of Object.entries(show)) {
      $("music-"+field+"-row").hidden=!visible;
      $("music-"+field).disabled=!visible;
    }
    $("music-option-label").textContent=dubbing?"Язык перевода":"Голос";
    setOptions("music-option",Object.entries(tool?.options||{}));
    $("music-text").maxLength=tool?.max_chars||5000;
    $("music-text").required=mode==="speech";
    $("music-source-label").textContent=dubbing?"Видео с речью":"Исходное аудио";
    $("music-audio").accept=dubbing?"video/mp4,video/quicktime,.mov,.mp4":"audio/*,.mp3,.wav,.m4a,.flac,.ogg,.opus";
    $("music-audio").value="";
    $("music-audio-hint").textContent=dubbing
      ? `MP4 или MOV, ${tool.min_seconds}–${tool.max_seconds} с и до ${music.uploadMb} МБ. Речь на английском или китайском. Для расчёта отправим файл в Revana.`
      : `До ${music.uploadMb} МБ и ${music.maxSeconds/60} минут. Для расчёта отправим файл в Revana. Используй файл, на который у тебя есть права.`;
    $("music-lyrics").required=mode==="lyrics";
    $("music-style").required=["song","instrumental"].includes(mode);
    $("music-continue").required=mode==="extend";
    $("music-audio").required=upload;
    music.revision+=1;
    music.draft=null;
    $("music-confirm").hidden=true;
  }

  function changeMusicModel() {
    const tool=music.tools.find(item=>item.id===$("music-model").value);
    if(!tool)return;
    setOptions("music-mode",tool.modes.map(mode=>[mode.id,mode.label]));
    $("music-mode-row").hidden=tool.modes.length<2;
    $("music-prompt").placeholder=tool.example;
    $("music-current-tool").textContent=tool.description;
    changeMusicMode();
  }

  function showMusicCatalog(data) {
    music.tools=[...data.tools,...(data.audio_tools||[])];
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
    if(!data.available)musicMessage("Запуск пока недоступен.");
    setOptions("music-model",music.tools.map(tool=>[tool.id,tool.name]));
    changeMusicModel();
  }

  function drawMusicHistory(items) {
    const area=$("music-history");
    area.replaceChildren();
    if(!items.length)area.append(node("p","Звуковых заказов пока нет.","quiet"));
    for(const item of items) {
      const row=node("div",undefined,"music-history-item");
      const tool=music.tools.find(tool=>tool.id===item.model);
      row.append(node("p",(tool?.name||item.model)+" · "+musicStates[item.status]+" · "+money(item.credits)));
      if(item.error)row.append(node("p",item.error,"quiet"));
      if(item.track_expired)row.append(node("p","Срок хранения дорожек истёк.","quiet"));
      if(item.tracks.length) {
        const tracks=node("div",undefined,"music-tracks");
        if (trackURL) {
          for(const track of item.tracks) {
            const link=node("a","Скачать: "+track.label,"button outline");
            link.href=trackURL("music/"+encodeURIComponent(item.id)+"/tracks/"+encodeURIComponent(track.index));
            link.download="";
            tracks.append(link);
          }
        } else {
          const send=button("Получить в Telegram",async()=>{
            send.disabled=true;
            try {await api("music/"+encodeURIComponent(item.id)+"/deliver",{method:"POST"});musicMessage("Отправлено в чат с ботом.");}
            catch(e){musicMessage(e.message);}
            finally {send.disabled=false;}
          });
          tracks.append(send);
        }
        row.append(tracks);
      }
      area.append(row);
    }
  }

  async function refreshMusicHistory() {
    clearTimeout(music.timer);
    const area=$("music-history");
    if(!signedIn()) {
      area.replaceChildren(button("Войти для просмотра истории",onSignIn));
      return;
    }
    if (!root.isConnected) return;
    const epoch=++historyEpoch;
    try {
      const {items}=await api("music/history");
      if (epoch!==historyEpoch || !signedIn()) return;
      drawMusicHistory(items);
      if(items.some(item=>item.status==="queued"||item.status==="running")){
        music.timer=setTimeout(refreshMusicHistory,12000);
      }
    } catch(e){if(epoch===historyEpoch)area.replaceChildren(node("p",e.message,"quiet"));}
  }

  async function confirmMusic() {
    if(!music.draft||music.busy)return;
    music.busy=true;
    const draft=music.draft;
    $("music-confirm").querySelectorAll("button").forEach(control=>{control.disabled=true;});
    try {
      const result=await api("music/"+draft.id+"/confirm",{method:"POST"});
      music.draft=null;
      $("music-confirm").hidden=true;
      musicMessage(result.status==="error" ? result.error : "Заказ принят. Ход работы и все дорожки появятся в истории звука.");
      await refreshMusicHistory();
      await onPaid?.();
    } catch(e) {
      musicMessage(e.message);
      $("music-confirm").querySelectorAll("button").forEach(control=>{control.disabled=false;});
    } finally {music.busy=false;}
  }

  async function quoteMusic(event) {
    event.preventDefault();
    if(music.busy)return;
    if(!signedIn()){onSignIn();return;}
    const spec={model:$("music-model").value,mode:$("music-mode").value};
    for(const field of ["prompt","style","lyrics","duration","continue","text"]) {
      const input=$("music-"+field);
      if(input.disabled||!input.value.trim())continue;
      spec[field==="continue"?"continue_at":field]=input.type==="number"?Number(input.value):input.value.trim();
    }
    if(spec.mode==="speech")spec.voice=$("music-option").value;
    if(spec.mode==="dubbing")spec.language_code=$("music-option").value;
    const audio=$("music-audio").disabled?null:$("music-audio").files[0];
    if(audio && audio.size>music.uploadMb*1024*1024){musicMessage("Файл превышает лимит.");return;}
    const revision=music.revision;
    music.busy=true;
    $("music-quote").disabled=true;
    $("music-confirm").hidden=true;
    music.draft=null;
    musicMessage("Проверяю параметры и цену…");
    try {
      const source=audio ? (await api("music/source",{method:"POST",body:audio,
                                                     headers:{"Content-Type":"application/octet-stream"}})).source : null;
      const draft=await api("music/quote",{method:"POST",json:{spec,source}});
      if(revision!==music.revision){musicMessage("Параметры изменились. Рассчитай цену ещё раз.");return;}
      music.draft=draft;
      const area=$("music-confirm");
      area.replaceChildren(node("strong","Стоимость "+money(draft.credits)),
        button("Подтвердить заказ",confirmMusic,"button primary"),
        button("Отмена",()=>{music.draft=null;area.hidden=true;}));
      area.hidden=false;
      musicMessage("");
    } catch(e){musicMessage(e.message);}
    finally{music.busy=false;$("music-quote").disabled=false;}
  }

  $("music-history-refresh").onclick=refreshMusicHistory;
  $("music-form").onsubmit=quoteMusic;
  $("music-model").onchange=changeMusicModel;
  $("music-mode").onchange=changeMusicMode;
  $("music-form").addEventListener("input",event=>{
    if(event.target.id==="music-model"||event.target.id==="music-mode")return;
    music.revision+=1;
    music.draft=null;
    $("music-confirm").hidden=true;
  });
  return {reset:clearMusicAccount, catalog:showMusicCatalog, history:refreshMusicHistory};
};
