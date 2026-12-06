// The module board.js. The daemon adds it to each board page of a canvas. It forwards Escape,
// the left and right arrows and the board links to the parent, and posts page.ready at load.
import { forwardKeys, forwardLinks, postEvent } from "./escape";

forwardKeys(window);
forwardLinks(window);
if (document.readyState === "complete") postEvent(window, "page.ready");
else window.addEventListener("load", () => postEvent(window, "page.ready"), { once: true });
