// The iris-react frame runtime as text (React, react-dom and the kit as one
// classic script) and the kit's stylesheet. The parent inlines both into each
// app's srcdoc and never runs them; only the browser loads this chunk.
import runtime from "virtual:react-frame-runtime";
import { KIT_CSS } from "./react-frame/styles";

export { runtime, KIT_CSS as css };
