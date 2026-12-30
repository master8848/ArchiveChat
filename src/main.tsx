import { render } from "solid-js/web";
import App from "./App";
import { initApp } from "./state/store";

const root = document.getElementById("app");
if (root) {
  render(() => <App />, root);
  void initApp();
}
