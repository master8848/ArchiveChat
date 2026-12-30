import { createRoot } from "react-dom/client";
import StandaloneApp from "./StandaloneApp";
import "../../public/styles.css";
import "./standalone.css";

const root = document.getElementById("standalone-root");
if (root) {
  createRoot(root).render(<StandaloneApp />);
}
