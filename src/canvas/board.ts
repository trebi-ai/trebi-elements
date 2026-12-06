// The module board.js. The daemon adds it to each board page of a canvas, so that Escape in a
// board closes it in the host.
import { forwardEscape } from "./escape";

forwardEscape(window);
