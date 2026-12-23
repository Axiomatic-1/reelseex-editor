const rockLeeCopyText = value => globalThis.ReelseexLocale?.t(value) ?? value;
const feedback = document.getElementById("feedback");
let timer;
for (const button of document.querySelectorAll("[data-copy]")) {
  button.hidden = false;
  button.addEventListener("click", async () => {
    const all = button.dataset.copy === "all";
    const text = all ? Array.from(document.querySelectorAll(".scene"),
      scene => scene.querySelector("summary span").innerText + "\n\n" + scene.querySelector("pre").textContent
    ).join("\n\n") : document.getElementById(button.dataset.copy).textContent;
    try {
      await navigator.clipboard.writeText(text);
      feedback.textContent = all ? rockLeeCopyText("Все 6 промптов скопированы") : rockLeeCopyText("Промпт скопирован");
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
