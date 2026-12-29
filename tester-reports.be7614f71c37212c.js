/* Private Mini App tester panel. No external uploads, tracker auth, payment, or HTML interpolation. */
(function(){
  "use strict";
  window.openTesterReports=function ({h,api,section,local}) {
    const root=h("div",{class:"tester-panel"});
    const t=(ru,en)=>local(ru,en);
    const statusNames={
      accepted:t("Принято • ждёт проверки","Accepted · waiting for review"),
      working:t("В работе","In progress"),
      checking:t("На проверке","Under verification"),
      deployed:t("Готово • выпущено","Done · deployed"),
      blocked:t("Остановлено","Blocked")
    };
    const title=h("input",{maxlength:100,placeholder:t("Например, не открывается профиль","For example, profile won't open"),autocomplete:"off"});
    const seen=h("textarea",{maxlength:2000,rows:4,placeholder:t("Что ты сделал и что произошло?","What did you do, and what happened?")});
    const expected=h("textarea",{maxlength:2000,rows:3,placeholder:t("Как должно работать?","What should happen?")});
    const input=h("input",{type:"file",accept:"image/jpeg,image/png",multiple:true});
    const fileNote=h("small",{class:"hint"});
    const notify=h("input",{type:"checkbox"});
    const privacy=h("input",{type:"checkbox"});
    const submit=h("button",{class:"act simple-primary",type:"button"},t("Отправить обращение","Submit report"));
    const err=h("p",{class:"warn","aria-live":"polite",role:"status"});
    const list=h("div",{"aria-live":"polite"});
    const detail=h("div");
    const formTab=h("button",{type:"button","aria-selected":"true"},t("Новое обращение","New report"));
    const listTab=h("button",{type:"button","aria-selected":"false"},t("Мои обращения","My reports"));
    let formPanel,listPanel;
    function open(which) {
      const my=which==="list";
      formPanel.hidden=my;listPanel.hidden=!my;
      formTab.setAttribute("aria-selected",String(!my));listTab.setAttribute("aria-selected",String(my));
      if(my)void refresh();
    }
    formTab.addEventListener("click",()=>open("form"));
    listTab.addEventListener("click",()=>open("list"));

    let pending=null,busy=false,loading=false;
    const label=(title,el)=>h("label",{class:"tester-label"},[h("span",null,title),el]);
    const MAX=2*1024*1024;
    function setDisabled(x){[title,seen,expected,input,notify,privacy].forEach(el=>{el.disabled=x;});}
    function uuid(){
      if(typeof crypto.randomUUID==="function")return crypto.randomUUID();
      const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
      const s=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
      return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join("-");
    }
    function fileError(files) {
      return files.length>3||files.some(file=>!["image/jpeg","image/png"].includes(file.type)||file.size<=0||file.size>MAX);
    }
    input.addEventListener("change",()=>{
      const files=Array.from(input.files||[]);
      fileNote.textContent=fileError(files)?t("До 3 PNG/JPEG, каждый до 2 МБ.","Up to 3 PNG/JPEG screenshots, 2 MB each."):
        t("Выбрано: ","Selected: ")+files.length;
    });
    function base64File(file) {
      return new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onerror=()=>reject(new Error("file"));
        reader.onabort=()=>reject(new Error("file"));
        reader.onload=()=>resolve(String(reader.result||"").split(",",2)[1]||"");
        reader.readAsDataURL(file);
      });
    }
    const message=e=>typeof e?.message==="string"?e.message.slice(0,180):t("Не удалось выполнить запрос. Повтори.","Couldn't complete this request. Try again.");
    const shortId=r=>r.linear_key||("#"+String(r.id||"").slice(0,8));
    function status(r){return statusNames[r.status]||t("Проверяется","Pending");}
    function cardRow(r){
      return h("button",{class:"simple-route tester-row",type:"button",onclick:()=>show(r.id)},[
        h("strong",null,[shortId(r)+"  ",String(r.title||"")]),
        h("small",null,status(r))
      ]);
    }
    async function refresh(){
      if(loading)return;loading=true;
      list.textContent=t("Загружаю обращения…","Loading reports…");
      try{
        const data=await api("/tester-reports",{preferConfigured:true});
        if(!Array.isArray(data.reports))throw new Error("status");
        list.replaceChildren(...(data.reports.length?data.reports.map(cardRow):[h("p",{class:"hint"},t("У тебя пока нет обращений.","You don't have reports yet."))]));
      }catch(e){list.textContent=message(e);}
      finally{loading=false;}
    }
    async function show(id){
      detail.textContent=t("Загрузка…","Loading…");
      try{
        const r=await api("/tester-reports/"+encodeURIComponent(id),{preferConfigured:true});
        if(r.id!==id)throw new Error("status");
        const box=section(shortId(r),[
          h("h3",null,String(r.title||"")),h("p",{class:"tester-status"},status(r)),
          r.blocked_reason?h("p",{class:"hint"},String(r.blocked_reason)):null,
          h("strong",null,t("Что произошло","What happened")),h("p",{class:"tester-body"},String(r.observed||"")),
          h("strong",null,t("Как должно быть","Expected behaviour")),h("p",{class:"tester-body"},String(r.expected||"")),
          h("small",{class:"hint"},t("Приватных скриншотов: ","Private screenshots: ")+r.attachment_count),
          r.status==="deployed"&&r.public_resolution_summary?h("p",{class:"tester-body"},String(r.public_resolution_summary)):null,
          r.status==="deployed"&&r.release?h("small",{class:"hint"},t("Рабочая версия: ","Production release: ")+String(r.release).slice(0,8)):null,
          h("button",{class:"simple-route",type:"button",onclick:()=>{detail.replaceChildren();}},t("Закрыть","Close"))
        ]);
        detail.replaceChildren(box);
      }catch(e){detail.textContent=message(e);}
    }
    async function send(){
      if(busy)return;busy=true;submit.disabled=true;err.className="warn";err.textContent="";
      setDisabled(true);
      try{
        if(!pending){
          const files=Array.from(input.files||[]);
          if(!title.value.trim()||!seen.value.trim()||!expected.value.trim()||!privacy.checked||fileError(files)){
            err.textContent=t("Проверь поля, скриншоты и подтверждение.","Check the fields, screenshots and acknowledgement.");
            setDisabled(false);return;
          }
          pending={request_id:uuid(),title:title.value.trim(),observed:seen.value.trim(),expected:expected.value.trim(),
            screenshots:await Promise.all(files.map(base64File)),notify:notify.checked,privacy_ack:true};
        }
        // No automatic retries. Same click after uncertain transport preserves exact request UUID and payload.
        const result=await api("/tester-reports",{method:"POST",body:pending,timeout:175000});
        if(!result||!result.id)throw new Error("receipt");
        err.className="tester-success";err.textContent=t("Обращение принято: ","Report accepted: ")+shortId(result);
        pending=null;title.value=seen.value=expected.value=input.value="";privacy.checked=notify.checked=false;
        fileNote.textContent="";setDisabled(false);submit.textContent=t("Отправить обращение","Submit report");
        open("list");await show(result.id);
      }catch(e){
        err.textContent=message(e);
        // Unknown POST outcome must retry the exact UUID, not silently create a second ticket.
        if(pending&&(!e?.status||e.status>=500)){
          setDisabled(true);
          submit.textContent=t("Проверить отправку / повторить","Check submission / retry");
          err.textContent=t("Ответ не подтверждён. Повтори ту же отправку, новый тикет не создастся.",
            "Submission not confirmed. Retry the same request; a new ticket won't be created.");
        }else{pending=null;setDisabled(false);submit.textContent=t("Отправить обращение","Submit report");}
      }finally{busy=false;submit.disabled=false;if(!pending)setDisabled(false);}
    }
    submit.addEventListener("click",send);
    formPanel=section(t("Сообщить об ошибке","Report a bug"),[
      h("p",{class:"hint"},t("Опиши, что пошло не так. Мы проверим и исправим баг; номер и состояние будут здесь.",
        "Describe the issue. We'll review it and fix the bug; its reference and status will appear here.")),
      label(t("Краткое название","Short title"),title),
      label(t("Что произошло","What happened"),seen),
      label(t("Как должно работать","Expected behaviour"),expected),
      label(t("Скриншоты (необязательно)","Screenshots (optional)"),input),
      h("small",{class:"hint"},t("До 3 PNG/JPEG • каждый до 2 МБ","Up to 3 PNG/JPEG · 2 MB each")),fileNote,
      h("label",{class:"tester-check"},[privacy,t("Я удалил пароли, ключи и личные данные. Разрешаю команде ReelseeX обработать обращение и его вложения. Скриншоты хранятся приватно, а в трекер отправляется только проверенная информация.",
        "I removed passwords, secrets and personal data. I allow the ReelseeX team to process this report and its attachments. Screenshots remain private; only reviewed information is sent to the tracker.")]),
      h("label",{class:"tester-check"},[notify,t("Сообщи мне в Telegram, когда исправление будет проверено в проде.",
        "Notify me on Telegram when the fix has been verified in production.")]),
      submit
    ]);
    listPanel=section(t("Мои обращения","My reports"),[
      h("button",{type:"button",class:"simple-route",onclick:refresh},t("Обновить статус","Refresh statuses")),list,detail
    ]);
    root.append(h("div",{class:"tester-tabs"},[formTab,listTab]),err,formPanel,listPanel);
    listPanel.hidden=true;
    return root;
  };
})();
