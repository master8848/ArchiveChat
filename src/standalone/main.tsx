import { render } from "solid-js/web";
import StandaloneApp from "./StandaloneApp";
import "../../public/styles.css";
import "./standalone.css";

const root = document.getElementById("standalone-root");
if (root) {
  render(() => <StandaloneApp />, root);
}
