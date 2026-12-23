const narutoCopyText = value => globalThis.ReelseexLocale?.t(value) ?? value;
const feedback = document.getElementById("feedback");
const scenes = [...document.querySelectorAll(".scene")];
let timer;

function reveal() {
  const target = scenes.find(item => "#" + item.id === location.hash);
  if (!target) return;
  target.open = true;
  target.scrollIntoView();
}
window.addEventListener("hashchange", reveal);
reveal();

for (const button of document.querySelectorAll("[data-copy]")) {
  button.hidden = false;
  button.addEventListener("click", async () => {
    const all = button.dataset.copy === "all";
    const text = all ? scenes.map(scene =>
      scene.querySelector("summary span").innerText + "\n\n" + scene.querySelector("pre").textContent
    ).join("\n\n") : document.getElementById(button.dataset.copy).textContent;
    try {
      await navigator.clipboard.writeText(text);
      feedback.textContent = all ? narutoCopyText("Все 9 промптов скопированы") : narutoCopyText("Промпт скопирован");
      clearTimeout(timer);
      timer = setTimeout(() => { feedback.textContent = ""; }, 2400);
    } catch {
      const field = document.querySelector("dialog textarea");
      field.value = text;
      field.closest("dialog").showModal();
      field.focus();
      field.select();
    }
  });
}
