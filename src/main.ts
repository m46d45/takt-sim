import "./styles.css";
import { mountApp } from "./ui/app";

mountApp(document.querySelector("#app"));

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => undefined);
  });
}
