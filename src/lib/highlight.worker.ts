import { answer, type HighlightRequest } from "./highlightRequest";

addEventListener("message", (event: MessageEvent<HighlightRequest>) => {
  void answer(event.data).then((reply) => postMessage(reply));
});
